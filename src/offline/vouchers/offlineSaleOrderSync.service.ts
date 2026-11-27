import {
  assertOnlineSaleOrderSyncAccess,
  beginSaleOrderSyncAttempt,
  completeSaleOrderSync,
  getNextSaleOrderSyncJob,
  markSaleOrderManualReview,
  recordSaleOrderSyncEvent,
  recoverClaimedSaleOrderAfterAccessChange,
  setSaleOrderSyncOutcome,
  type SaleOrderSyncJob,
} from "@/offline/vouchers/offlineVoucherRepository";
import {
  classifySaleOrderCreateError,
  isProvenPreCreateAuthRejection,
  serializeSaleOrderSyncError,
} from "@/offline/vouchers/saleOrderSyncErrorClassification";
import {
  saleOrderService,
  type CreateSaleOrderPayload,
} from "@/services/saleOrder.service";
import {
  beginSaleOrderSyncCleanup,
  getCurrentAuthGeneration,
  isCurrentAuthGeneration,
} from "@/services/authSessionGeneration";
import { addBreadcrumb, reportError } from "@/services/errorReporting";

export type SaleOrderSyncResult = {
  status: "complete" | "stopped" | "busy";
  syncedCount: number;
  reason?:
    | "requires_recovery"
    | "access_changed"
    | "claim_failed"
    | "upload_uncertain"
    | "commit_uncertain"
    | "manual_review"
    | "production_disabled"
    | "fifo_pending";
  detail?: "invalid_payload" | "job_changed" | "local_database_error";
};

export type SaleOrderSyncEvent =
  | { type: "current"; localId: string; phase: "verifying" | "uploading" }
  | {
      type: "synced" | "failed" | "manual_review" | "uncertain";
      localId: string;
    };

let isSyncRunning = false;

function httpStatus(error: unknown): number | null {
  if (!error || typeof error !== "object" || !("response" in error))
    return null;
  const response = error.response;
  if (!response || typeof response !== "object" || !("status" in response))
    return null;
  return typeof response.status === "number" ? response.status : null;
}

function syncContext(
  operation: string,
  syncStatus: string,
  details: { httpStatus?: number; errorCode?: string } = {},
) {
  return {
    module: "offline_sale_order_sync",
    operation,
    sync_status: syncStatus,
    ...(details.httpStatus !== undefined ? { http_status: details.httpStatus } : {}),
    ...(details.errorCode ? { error_code: details.errorCode } : {}),
  };
}

function reportUnexpectedSyncError(
  error: unknown,
  operation: string,
  syncStatus: string,
  details: { httpStatus?: number; errorCode?: string } = {},
): void {
  reportError(error, syncContext(operation, syncStatus, details));
}

function claimFailureDetail(error: unknown): SaleOrderSyncResult["detail"] {
  if (
    !error ||
    typeof error !== "object" ||
    !("message" in error) ||
    typeof error.message !== "string"
  )
    return "local_database_error";
  if (
    error.message.includes("invalid sync identity or metadata") ||
    error.message.includes("must be a JSON object")
  )
    return "invalid_payload";
  if (
    error.message.includes("no longer eligible") ||
    error.message.includes("changed before upload")
  )
    return "job_changed";
  return "local_database_error";
}

function invalidFrozenPayloadReason(
  job: SaleOrderSyncJob,
  payload: CreateSaleOrderPayload,
): string | null {
  if (payload.request_id !== job.requestId) return "request_id_mismatch";
  if (
    payload.offline_voucher_id !== undefined &&
    payload.offline_voucher_id !== job.localId
  )
    return "offline_voucher_id_mismatch";
  if (
    payload.cmp_id !== job.companyId ||
    (payload.cmpId !== undefined && payload.cmpId !== job.companyId)
  )
    return "company_mismatch";
  if (payload.creation_source !== "offline") return "offline_source_missing";
  if (
    typeof payload.offline_created_at !== "string" ||
    Number.isNaN(Date.parse(payload.offline_created_at))
  )
    return "offline_date_invalid";
  return null;
}

function validServerDetails(
  details: {
    id?: string;
    voucher_number?: string;
    request_id?: string;
    offline_voucher_id?: string | null;
    creation_source?: string;
    offline_created_at?: string | null;
    synced_at?: string | null;
  },
  job: SaleOrderSyncJob,
  payload: CreateSaleOrderPayload,
): { id: string; voucherNumber: string; syncedAt: string } | null {
  const valid = Boolean(
    typeof details.id === "string" &&
    details.id.trim() &&
    typeof details.voucher_number === "string" &&
    details.voucher_number.trim() &&
    typeof details.synced_at === "string" &&
    details.synced_at.trim() &&
    details.request_id === job.requestId &&
    details.creation_source === "offline" &&
    (!payload.offline_voucher_id ||
      details.offline_voucher_id === payload.offline_voucher_id) &&
    details.offline_created_at &&
    Date.parse(details.offline_created_at) ===
      Date.parse(payload.offline_created_at || "") &&
    !Number.isNaN(Date.parse(details.synced_at)),
  );
  if (!valid) return null;
  return {
    id: details.id || "",
    voucherNumber: details.voucher_number || "",
    syncedAt: details.synced_at || "",
  };
}

/** Only manual calls enter this loop. A persisted uploading job is verified before reuse. */
export async function syncPendingSaleOrders(
  userId: string,
  companyId: string,
  onEvent?: (event: SaleOrderSyncEvent) => void,
  // Immediate correction passes one ID; Sync All leaves this undefined.
  onlyLocalId?: string,
): Promise<SaleOrderSyncResult> {
  // Only one worker may claim SQLite jobs at a time.
  if (isSyncRunning) return { status: "busy", syncedCount: 0 };
  isSyncRunning = true;
  // Remember this login session so a login or logout during sync can be detected.
  const finishCleanup = beginSaleOrderSyncCleanup();
  const sessionGeneration = getCurrentAuthGeneration();
  let syncedCount = 0;
  try {
    // Sync is allowed only for this user and company in Online mode.
    await assertOnlineSaleOrderSyncAccess(userId, companyId);
    addBreadcrumb(
      "Sale Order sync started",
      syncContext("sync", "started"),
    );
    while (true) {
      let job: SaleOrderSyncJob | null;
      try {
        // Read the oldest eligible Create job; no job means this run is complete.
        job = await getNextSaleOrderSyncJob(userId, companyId);
      } catch {
        return { status: "stopped", syncedCount, reason: "access_changed" };
      }
      if (!job) return { status: "complete", syncedCount };
      // An immediate correction must not skip an older job in the FIFO queue.
      if (onlyLocalId && job.localId !== onlyLocalId) {
        return { status: "complete", syncedCount, reason: "fifo_pending" };
      }
      // Progress reporting must never change the persisted sync outcome.
      const report = (event: SaleOrderSyncEvent) => {
        try {
          onEvent?.(event);
        } catch {
          /* UI listeners are optional. */
        }
      };

      // Progress is shown before any network request; uncertain jobs verify first.
      report({
        type: "current",
        localId: job.localId,
        phase: job.voucherSyncStatus === "pending" ? "uploading" : "verifying",
      });
      let payload: CreateSaleOrderPayload | null = null;
      let invalidReason: string | null = null;
      // Parse the frozen request and check its identity before any upload.
      try {
        payload = JSON.parse(job.payloadJson) as CreateSaleOrderPayload;
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
          invalidReason = "invalid_json";
        } else {
          invalidReason = invalidFrozenPayloadReason(job, payload);
        }
      } catch {
        invalidReason = "invalid_json";
      }
      if (invalidReason || !payload) {
        // An attempted request may exist on the server, so do not rewrite its state.
        if (
          job.voucherSyncStatus !== "pending" ||
          job.outboxStatus !== "pending" ||
          job.attemptCount !== 0
        ) {
          return {
            status: "stopped",
            syncedCount,
            reason: "manual_review",
            detail: "invalid_payload",
          };
        }
        // An unsent invalid request can be set aside so later jobs can proceed.
        try {
          await markSaleOrderManualReview(
            job,
            JSON.stringify({
              kind: "local_payload",
              issue: invalidReason,
              checked_at: new Date().toISOString(),
            }),
          );
        } catch {
          return { status: "stopped", syncedCount, reason: "commit_uncertain" };
        }
        report({ type: "manual_review", localId: job.localId });
        continue;
      }

      // A previous run may have reached the server before the app closed.
      const interrupted =
        job.voucherSyncStatus === "syncing" && job.outboxStatus === "syncing";
      if (interrupted) {
        try {
          // The server may have created this order, so mark it uncertain first.
          await setSaleOrderSyncOutcome(job, "uncertain");
          // The committed recovery changed both rows; use that state for reconciliation writes.
          job = {
            ...job,
            voucherSyncStatus: "uncertain",
            outboxStatus: "uncertain",
          };
        } catch {
          report({ type: "uncertain", localId: job.localId });
          return { status: "stopped", syncedCount, reason: "commit_uncertain" };
        }
      }
      const uncertain =
        interrupted ||
        (job.voucherSyncStatus === "uncertain" &&
          job.outboxStatus === "uncertain");
      if (uncertain) {
        let verification;
        addBreadcrumb(
          "Sale Order sync verification started",
          syncContext("verification", "uncertain"),
        );
        // Check access and ask whether this exact saved request already exists.
        // Verification does not create another order.
        try {
          await assertOnlineSaleOrderSyncAccess(userId, companyId);
          verification = await saleOrderService.verifySaleOrderForSync(
            job.requestId,
            payload,
          );
        } catch (error) {
          // Verification failed, so we still cannot tell whether Create succeeded.
          // Save an event, report uncertainty, and stop this run.
          const classification = classifySaleOrderCreateError(error);
          const isAccess = classification.action === "access_required";
          const isSystem = classification.action === "system_unavailable";
          if (
            classification.httpStatus !== null &&
            classification.httpStatus >= 500
          ) {
            reportUnexpectedSyncError(error, "verification", "uncertain", {
              httpStatus: classification.httpStatus,
              errorCode: classification.code ?? "VERIFICATION_HTTP_FAILURE",
            });
          }
          try {
            await recordSaleOrderSyncEvent(job, {
              eventType: isAccess
                ? "access_failure"
                : isSystem
                  ? "system_failure"
                  : "upload_uncertain",
              message:
                classification.message ??
                (isAccess
                  ? "Sign in and confirm company access before syncing this order."
                  : isSystem
                    ? "Offline Sale Order sync is unavailable. Try again later."
                    : "The server could not verify this order. Try Sync All again later."),
              errorCode: classification.code,
              category: classification.category,
              submissionOutcome: classification.submissionOutcome,
              attemptNumber: job.attemptCount,
            });
          } catch {
            return {
              status: "stopped",
              syncedCount,
              reason: "commit_uncertain",
            };
          }
          report({ type: "uncertain", localId: job.localId });
          return {
            status: "stopped",
            syncedCount,
            reason:
              httpStatus(error) === 401 || httpStatus(error) === 403
                ? "access_changed"
                : "upload_uncertain",
          };
        }
        // A changed login session makes this verification result unsafe to use.
        if (!isCurrentAuthGeneration(sessionGeneration)) {
          try {
            await recordSaleOrderSyncEvent(job, {
              eventType: "access_failure",
              message:
                "Sign in and confirm company access before syncing this order.",
              category: "access_required",
              attemptNumber: job.attemptCount,
            });
          } catch {
            return {
              status: "stopped",
              syncedCount,
              reason: "commit_uncertain",
            };
          }
          report({ type: "uncertain", localId: job.localId });
          return { status: "stopped", syncedCount, reason: "access_changed" };
        }
        const result = verification.body?.data;
        // An unexpected response cannot prove that it describes this Sale Order.
        if (
          verification.status !== 200 ||
          verification.body?.success !== true ||
          result?.transaction_type !== "sale_order"
        ) {
          reportUnexpectedSyncError(
            new Error("Sale Order sync verification returned an unexpected response."),
            "verification",
            "manual_review",
            {
              httpStatus: verification.status,
              errorCode: "VERIFICATION_RESPONSE_INVALID",
            },
          );
          try {
            await markSaleOrderManualReview(
              job,
              JSON.stringify({
                verified_at: new Date().toISOString(),
                response: verification.body,
              }),
            );
          } catch (error) {
            reportUnexpectedSyncError(error, "recovery", "commit_uncertain", {
              errorCode: "SQLITE_MANUAL_REVIEW_FAILED",
            });
            report({ type: "uncertain", localId: job.localId });
            return {
              status: "stopped",
              syncedCount,
              reason: "commit_uncertain",
            };
          }
          report({ type: "manual_review", localId: job.localId });
          return { status: "stopped", syncedCount, reason: "manual_review" };
        }
        const serverDetails =
          result.outcome === "matched" && result.exists === true
            ? validServerDetails(result, job, payload)
            : null;
        if (serverDetails) {
          // A matching server order is enough: save its identity as Synced.
          // Do not send a second Create; then continue with the next job.
          try {
            await completeSaleOrderSync(
              job,
              serverDetails.id,
              serverDetails.voucherNumber,
              serverDetails.syncedAt,
              true,
            );
          } catch (error) {
            reportUnexpectedSyncError(error, "recovery", "commit_uncertain", {
              errorCode: "SQLITE_RECOVERY_COMMIT_FAILED",
            });
            report({ type: "uncertain", localId: job.localId });
            return {
              status: "stopped",
              syncedCount,
              reason: "commit_uncertain",
            };
          }
          syncedCount += 1;
          addBreadcrumb(
            "Sale Order sync recovery completed",
            syncContext("recovery", "synced"),
          );
          report({ type: "synced", localId: job.localId });
          continue;
        }
        if (
          result.outcome === "conflicting" ||
          result.outcome === "unverifiable"
        ) {
          // A conflict or unprovable identity needs manual review, not an upload.
          try {
            await markSaleOrderManualReview(
              job,
              JSON.stringify({
                verified_at: new Date().toISOString(),
                response: verification.body,
              }),
            );
          } catch {
            report({ type: "uncertain", localId: job.localId });
            return {
              status: "stopped",
              syncedCount,
              reason: "commit_uncertain",
            };
          }
          report({ type: "manual_review", localId: job.localId });
          continue;
        }
        const canRetry = job.attemptCount === 1 || job.retryEligibility;
        // Only a confirmed absence with retry eligibility can reach Create again.
        // An unexpected result or exhausted retry needs manual review.
        if (
          result.outcome !== "not_found" ||
          result.exists !== false ||
          !canRetry
        ) {
          const retryExhausted =
            result.outcome === "not_found" &&
            result.exists === false &&
            !canRetry;
          if (!retryExhausted) {
            reportUnexpectedSyncError(
              new Error("Sale Order sync verification returned an unexpected outcome."),
              "verification",
              "manual_review",
              { errorCode: "VERIFICATION_OUTCOME_INVALID" },
            );
          }
          try {
            await markSaleOrderManualReview(
              job,
              JSON.stringify({
                verified_at: new Date().toISOString(),
                response: verification.body,
              }),
              retryExhausted ? "reconciliation_not_found" : undefined,
            );
          } catch {
            report({ type: "uncertain", localId: job.localId });
            return {
              status: "stopped",
              syncedCount,
              reason: "commit_uncertain",
            };
          }
          report({ type: "manual_review", localId: job.localId });
          return { status: "stopped", syncedCount, reason: "manual_review" };
        }
        // A permitted retry uses the same frozen request and keeps its attempt history.
        addBreadcrumb(
          "Sale Order sync recovery permits upload",
          syncContext("recovery", "retry_available"),
        );
        report({ type: "current", localId: job.localId, phase: "uploading" });
      } else if (
        job.voucherSyncStatus !== "pending" ||
        job.outboxStatus !== "pending" ||
        job.attemptCount !== 0
      ) {
        // A new job must have both rows Pending and no previous attempts.
        return { status: "stopped", syncedCount, reason: "manual_review" };
      }

      // Check access before claiming, so an expired session spends no attempt.
      try {
        // Check immediately before the claim so an already expired session
        // cannot spend an attempt. The later check closes the remaining race.
        await assertOnlineSaleOrderSyncAccess(userId, companyId);
      } catch {
        if (uncertain) report({ type: "uncertain", localId: job.localId });
        return { status: "stopped", syncedCount, reason: "access_changed" };
      }
      // Claim both SQLite rows and increase the attempt count before the network call.
      try {
        await beginSaleOrderSyncAttempt(job, uncertain);
      } catch (error) {
        const detail = claimFailureDetail(error);
        if (detail === "local_database_error") {
          reportUnexpectedSyncError(error, "claim", "claim_failed", {
            errorCode: "SQLITE_CLAIM_FAILED",
          });
        }
        if (uncertain) report({ type: "uncertain", localId: job.localId });
        return {
          status: "stopped",
          syncedCount,
          reason: "claim_failed",
          detail,
        };
      }
      // Access may change after the claim; recover the job before any upload.
      try {
        await assertOnlineSaleOrderSyncAccess(userId, companyId);
      } catch {
        try {
          await recoverClaimedSaleOrderAfterAccessChange(
            job,
            JSON.stringify({
              kind: "access_required",
              checked_at: new Date().toISOString(),
            }),
            !isCurrentAuthGeneration(sessionGeneration),
          );
        } catch {
          return { status: "stopped", syncedCount, reason: "commit_uncertain" };
        }
        report({ type: "uncertain", localId: job.localId });
        return { status: "stopped", syncedCount, reason: "access_changed" };
      }
      let response;
      try {
        // Send the exact frozen request only after its SQLite claim is committed.
        addBreadcrumb(
          "Sale Order sync upload started",
          syncContext("upload", "syncing"),
        );
        response = await saleOrderService.createSaleOrderForSync(payload);
      } catch (error) {
        // Classify the error and save Failed, Manual Review, or Uncertain.
        // A thrown request alone does not prove whether the server created the order.
        const classification = classifySaleOrderCreateError(error);
        const errorDetails = serializeSaleOrderSyncError(classification, error);
        const outcome =
          classification.action === "failed"
            ? "failed"
            : classification.action === "manual_review"
              ? "manual_review"
              : "uncertain";
        const eventType =
          classification.action === "access_required"
            ? "access_failure"
            : classification.action === "system_unavailable"
              ? "system_failure"
              : classification.action === "failed" ||
                  classification.action === "manual_review" ||
                  (classification.action === "reconcile" &&
                    classification.isStructured)
                ? "server_rejection"
                : "upload_uncertain";
        const accessRevoked = !isCurrentAuthGeneration(sessionGeneration);
        if (
          classification.httpStatus !== null &&
          classification.httpStatus >= 500
        ) {
          reportUnexpectedSyncError(error, "upload", "uncertain", {
            httpStatus: classification.httpStatus,
            errorCode: classification.code ?? "UPLOAD_HTTP_FAILURE",
          });
        }
        try {
          if (httpStatus(error) === 401 || accessRevoked) {
            // Logout has already revoked UI access. This scoped recovery write
            // can still use the frozen claimed job before SQLite closes.
            await recoverClaimedSaleOrderAfterAccessChange(
              job,
              httpStatus(error) === 401
                ? errorDetails
                : JSON.stringify({ kind: "access_required" }),
              isProvenPreCreateAuthRejection(error),
            );
          } else {
            await setSaleOrderSyncOutcome(
              job,
              outcome,
              errorDetails,
              eventType,
            );
          }
        } catch {
          report({ type: "uncertain", localId: job.localId });
          return { status: "stopped", syncedCount, reason: "commit_uncertain" };
        }
        if (accessRevoked) {
          report({ type: "uncertain", localId: job.localId });
          return { status: "stopped", syncedCount, reason: "access_changed" };
        }
        if (classification.action === "failed") {
          // A definite rejection can move aside while later jobs continue.
          // This is a separate current-master check, never another server-rejection event.
          // Its failure cannot change the committed sync outcome or FIFO handling.
          try {
            const [
              { getOfflineSaleOrderDetail },
              { verifySavedCorrectionIssues },
            ] = await Promise.all([
              import("@/offline/vouchers/offlineSaleOrderRead.service"),
              import("@/offline/vouchers/saleOrderCorrectionIssues.service"),
            ]);
            const detail = await getOfflineSaleOrderDetail(
              userId,
              companyId,
              job.localId,
              true,
            );
            if (detail.canCorrect) {
              await verifySavedCorrectionIssues(
                userId,
                companyId,
                job.localId,
                detail.requestId,
                detail.saleOrder,
              );
            }
          } catch {
            // Details can retry later; a last verified snapshot remains intact.
            try {
              const { markCorrectionIssueSnapshotStale } =
                await import("@/offline/vouchers/saleOrderCorrectionIssues.service");
              await markCorrectionIssueSnapshotStale(
                userId,
                companyId,
                job.localId,
                job.requestId,
              );
            } catch {
              /* Optional issue storage must not alter sync. */
            }
          }
          report({ type: "failed", localId: job.localId });
          continue;
        }
        if (classification.action === "manual_review") {
          // Keep the rejected request for review and continue with later jobs.
          report({ type: "manual_review", localId: job.localId });
          continue;
        }
        report({ type: "uncertain", localId: job.localId });
        // Conflicts and legacy 404/409 responses must be reconciled before a final status.
        if (classification.action === "reconcile") continue;
        if (classification.action === "access_required") {
          return { status: "stopped", syncedCount, reason: "access_changed" };
        }
        if (classification.action === "system_unavailable") {
          return {
            status: "stopped",
            syncedCount,
            reason: "production_disabled",
          };
        }
        return { status: "stopped", syncedCount, reason: "upload_uncertain" };
      }
      // Do not trust a response received after the login session changed.
      if (!isCurrentAuthGeneration(sessionGeneration)) {
        try {
          await recoverClaimedSaleOrderAfterAccessChange(
            job,
            JSON.stringify({ kind: "access_required" }),
          );
        } catch {
          return { status: "stopped", syncedCount, reason: "commit_uncertain" };
        }
        report({ type: "uncertain", localId: job.localId });
        return { status: "stopped", syncedCount, reason: "access_changed" };
      }
      const saved = response.body?.data?.saleOrder;
      const details = saved ? { ...saved, id: saved._id } : null;
      const serverDetails = details
        ? validServerDetails(details, job, payload)
        : null;
      // Accept a new Create or an identical replay only when identity matches.
      // Check the response status, company, server ID, number, and sync time.
      const confirmed =
        (response.status === 201 &&
          response.body?.idempotent_replay === false) ||
        (response.status === 200 && response.body?.idempotent_replay === true);
      if (
        !confirmed ||
        response.body?.success !== true ||
        !saved ||
        saved.cmp_id !== companyId ||
        !serverDetails
      ) {
        reportUnexpectedSyncError(
          new Error("Sale Order sync upload returned an unconfirmed response."),
          "upload",
          "uncertain",
          {
            httpStatus: response.status,
            errorCode: "UPLOAD_RESPONSE_INVALID",
          },
        );
        // Keep an unconfirmed response recoverable for a later verification.
        try {
          await setSaleOrderSyncOutcome(job, "uncertain");
        } catch {
          report({ type: "uncertain", localId: job.localId });
          return { status: "stopped", syncedCount, reason: "commit_uncertain" };
        }
        report({ type: "uncertain", localId: job.localId });
        return { status: "stopped", syncedCount, reason: "requires_recovery" };
      }
      // Persist both Synced states and server identity before reporting success.
      try {
        await completeSaleOrderSync(
          job,
          serverDetails.id,
          serverDetails.voucherNumber,
          serverDetails.syncedAt,
        );
      } catch (error) {
        reportUnexpectedSyncError(error, "commit", "commit_uncertain", {
          errorCode: "SQLITE_SYNC_COMMIT_FAILED",
        });
        report({ type: "uncertain", localId: job.localId });
        return { status: "stopped", syncedCount, reason: "commit_uncertain" };
      }
      // Count success only after SQLite commits, then read the next job.
      syncedCount += 1;
      addBreadcrumb(
        "Sale Order sync upload completed",
        syncContext("upload", "synced"),
      );
      report({ type: "synced", localId: job.localId });
    }
  } catch {
    return { status: "stopped", syncedCount, reason: "access_changed" };
  } finally {
    // Release the worker lock and cleanup registration on every exit path.
    finishCleanup();
    isSyncRunning = false;
  }
}
