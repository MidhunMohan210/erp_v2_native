import {
  assertOnlineSaleOrderSyncAccess, beginSaleOrderSyncAttempt, completeSaleOrderSync,
  getNextSaleOrderSyncJob, markSaleOrderManualReview, setSaleOrderSyncOutcome,
  type SaleOrderSyncJob,
} from "@/offline/vouchers/offlineVoucherRepository";
import { saleOrderService, type CreateSaleOrderPayload } from "@/services/saleOrder.service";

export type SaleOrderSyncResult = {
  status: "complete" | "stopped" | "busy";
  syncedCount: number;
  reason?: "requires_recovery" | "access_changed" | "claim_failed" |
    "upload_uncertain" | "commit_uncertain" | "manual_review" | "production_disabled" | "fifo_pending";
  detail?: "invalid_payload" | "job_changed" | "local_database_error";
};

export type SaleOrderSyncEvent =
  | { type: "current"; localId: string; phase: "verifying" | "uploading" }
  | { type: "synced" | "failed" | "manual_review" | "uncertain"; localId: string };

let isSyncRunning = false;

function httpStatus(error: unknown): number | null {
  if (!error || typeof error !== "object" || !("response" in error)) return null;
  const response = error.response;
  if (!response || typeof response !== "object" || !("status" in response)) return null;
  return typeof response.status === "number" ? response.status : null;
}

function claimFailureDetail(error: unknown): SaleOrderSyncResult["detail"] {
  if (!error || typeof error !== "object" || !("message" in error) ||
      typeof error.message !== "string") return "local_database_error";
  if (error.message.includes("invalid sync identity or metadata") ||
      error.message.includes("must be a JSON object")) return "invalid_payload";
  if (error.message.includes("no longer eligible") ||
      error.message.includes("changed before upload")) return "job_changed";
  return "local_database_error";
}

function invalidFrozenPayloadReason(job: SaleOrderSyncJob, payload: CreateSaleOrderPayload): string | null {
  if (payload.request_id !== job.requestId) return "request_id_mismatch";
  if (payload.offline_voucher_id !== undefined && payload.offline_voucher_id !== job.localId) return "offline_voucher_id_mismatch";
  if (payload.cmp_id !== job.companyId ||
      (payload.cmpId !== undefined && payload.cmpId !== job.companyId)) return "company_mismatch";
  if (payload.creation_source !== "offline") return "offline_source_missing";
  if (typeof payload.offline_created_at !== "string" ||
      Number.isNaN(Date.parse(payload.offline_created_at))) return "offline_date_invalid";
  return null;
}

function validServerDetails(
  details: { id?: string; voucher_number?: string; request_id?: string; offline_voucher_id?: string | null;
    creation_source?: string; offline_created_at?: string | null; synced_at?: string | null },
  job: SaleOrderSyncJob,
  payload: CreateSaleOrderPayload,
): { id: string; voucherNumber: string; syncedAt: string } | null {
  const valid = Boolean(details.id && details.voucher_number && details.synced_at &&
    details.request_id === job.requestId && details.creation_source === "offline" &&
    (!payload.offline_voucher_id || details.offline_voucher_id === payload.offline_voucher_id) &&
    details.offline_created_at &&
    Date.parse(details.offline_created_at) === Date.parse(payload.offline_created_at || "") &&
    !Number.isNaN(Date.parse(details.synced_at)));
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
  onlyLocalId?: string,
): Promise<SaleOrderSyncResult> {
  if (isSyncRunning) return { status: "busy", syncedCount: 0 };
  isSyncRunning = true;
  let syncedCount = 0;
  try {
    await assertOnlineSaleOrderSyncAccess(userId, companyId);
    while (true) {
      let job: SaleOrderSyncJob | null;
      try {
        job = await getNextSaleOrderSyncJob(userId, companyId);
      } catch {
        return { status: "stopped", syncedCount, reason: "access_changed" };
      }
      if (!job) return { status: "complete", syncedCount };
      // Immediate correction must not upload an older unrelated voucher.
      if (onlyLocalId && job.localId !== onlyLocalId) {
        return { status: "complete", syncedCount, reason: "fifo_pending" };
      }
      // Progress reporting must never change the persisted sync outcome.
      const report = (event: SaleOrderSyncEvent) => {
        try { onEvent?.(event); } catch { /* UI listeners are optional. */ }
      };
      report({ type: "current", localId: job.localId,
        phase: job.voucherSyncStatus === "pending" ? "uploading" : "verifying" });
      let payload: CreateSaleOrderPayload | null = null;
      let invalidReason: string | null = null;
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
        // An unsent, incompatible snapshot must not keep blocking later orders.
        if (job.voucherSyncStatus !== "pending" || job.outboxStatus !== "pending" ||
            job.attemptCount !== 0) {
          return { status: "stopped", syncedCount, reason: "manual_review",
            detail: "invalid_payload" };
        }
        try {
          await markSaleOrderManualReview(job, JSON.stringify({
            kind: "local_payload", issue: invalidReason, checked_at: new Date().toISOString(),
          }));
        } catch {
          return { status: "stopped", syncedCount, reason: "commit_uncertain" };
        }
        report({ type: "manual_review", localId: job.localId });
        continue;
      }

      const interrupted = job.voucherSyncStatus === "syncing" && job.outboxStatus === "syncing";
      if (interrupted) {
        try {
          await setSaleOrderSyncOutcome(job, "uncertain");
        } catch {
          report({ type: "uncertain", localId: job.localId });
          return { status: "stopped", syncedCount, reason: "commit_uncertain" };
        }
      }
      const uncertain = interrupted ||
        (job.voucherSyncStatus === "uncertain" && job.outboxStatus === "uncertain");
      if (uncertain) {
        let verification;
        try {
          await assertOnlineSaleOrderSyncAccess(userId, companyId);
          verification = await saleOrderService.verifySaleOrderForSync(job.requestId, payload);
        } catch (error) {
          report({ type: "uncertain", localId: job.localId });
          return { status: "stopped", syncedCount,
            reason: httpStatus(error) === 401 || httpStatus(error) === 403
              ? "access_changed" : "upload_uncertain" };
        }
        const result = verification.body?.data;
        if (verification.status !== 200 || verification.body?.success !== true ||
            result?.transaction_type !== "sale_order") {
          report({ type: "uncertain", localId: job.localId });
          return { status: "stopped", syncedCount, reason: "manual_review" };
        }
        const serverDetails = result.outcome === "matched" && result.exists === true
          ? validServerDetails(result, job, payload) : null;
        if (serverDetails) {
          try {
            await completeSaleOrderSync(job, serverDetails.id,
              serverDetails.voucherNumber, serverDetails.syncedAt);
          } catch {
            report({ type: "uncertain", localId: job.localId });
            return { status: "stopped", syncedCount, reason: "commit_uncertain" };
          }
          syncedCount += 1;
          report({ type: "synced", localId: job.localId });
          continue;
        }
        if (result.outcome === "conflicting" || result.outcome === "unverifiable") {
          try {
            await markSaleOrderManualReview(job, JSON.stringify({
              verified_at: new Date().toISOString(), response: verification.body,
            }));
          } catch {
            report({ type: "uncertain", localId: job.localId });
            return { status: "stopped", syncedCount, reason: "commit_uncertain" };
          }
          report({ type: "manual_review", localId: job.localId });
          continue;
        }
        if (result.outcome !== "not_found" || result.exists !== false || job.attemptCount !== 1) {
          report({ type: "uncertain", localId: job.localId });
          return { status: "stopped", syncedCount, reason: "manual_review" };
        }
        // One verified not_found permits one identical retry; the cap prevents loops.
        report({ type: "current", localId: job.localId, phase: "uploading" });
      } else if (job.voucherSyncStatus !== "pending" || job.outboxStatus !== "pending" ||
                 job.attemptCount !== 0) {
        return { status: "stopped", syncedCount, reason: "manual_review" };
      }

      try {
        await beginSaleOrderSyncAttempt(job, uncertain);
      } catch (error) {
        if (uncertain) report({ type: "uncertain", localId: job.localId });
        return { status: "stopped", syncedCount, reason: "claim_failed",
          detail: claimFailureDetail(error) };
      }
      try {
        await assertOnlineSaleOrderSyncAccess(userId, companyId);
      } catch {
        report({ type: "uncertain", localId: job.localId });
        return { status: "stopped", syncedCount, reason: "access_changed" };
      }
      let response;
      try {
        // The committed claim precedes this exact frozen request body.
        response = await saleOrderService.createSaleOrderForSync(payload);
      } catch (error) {
        const status = httpStatus(error);
        if (status === 409 && error && typeof error === "object" && "response" in error) {
          const response = error.response;
          const body = response && typeof response === "object" && "data" in response ? response.data : null;
          if (body && typeof body === "object" && "code" in body &&
              body.code === "SALE_ORDER_OFFLINE_VOUCHER_CONFLICT") {
            try {
              await setSaleOrderSyncOutcome(job, "uncertain");
              await markSaleOrderManualReview({ ...job, voucherSyncStatus: "uncertain",
                outboxStatus: "uncertain", attemptCount: job.attemptCount + 1 },
              JSON.stringify({ kind: "offline_voucher_conflict", response: body,
                checked_at: new Date().toISOString() }));
            } catch {
              report({ type: "uncertain", localId: job.localId });
              return { status: "stopped", syncedCount, reason: "commit_uncertain" };
            }
            report({ type: "manual_review", localId: job.localId });
            continue;
          }
        }
        if (status === 400 || status === 422) {
          try {
            const body = error && typeof error === "object" && "response" in error &&
              error.response && typeof error.response === "object" && "data" in error.response
              ? error.response.data : null;
            await setSaleOrderSyncOutcome(job, "failed", JSON.stringify({
              kind: "server_rejection", response: body, checked_at: new Date().toISOString(),
            }));
          } catch {
            report({ type: "uncertain", localId: job.localId });
            return { status: "stopped", syncedCount, reason: "commit_uncertain" };
          }
          report({ type: "failed", localId: job.localId });
          continue;
        }
        if (status !== 401 && status !== 403) {
          try { await setSaleOrderSyncOutcome(job, "uncertain"); } catch {
            report({ type: "uncertain", localId: job.localId });
            return { status: "stopped", syncedCount, reason: "commit_uncertain" };
          }
          report({ type: "uncertain", localId: job.localId });
        } else {
          // The committed uploading flag is recovered as Uncertain on the next manual run.
          report({ type: "uncertain", localId: job.localId });
        }
        return { status: "stopped", syncedCount,
          reason: status === 401 || status === 403 ? "access_changed" : "upload_uncertain" };
      }
      const saved = response.body?.data?.saleOrder;
      const details = saved ? { ...saved, id: saved._id } : null;
      const serverDetails = details ? validServerDetails(details, job, payload) : null;
      const confirmed = (response.status === 201 && response.body?.idempotent_replay === false) ||
        (response.status === 200 && response.body?.idempotent_replay === true);
      if (!confirmed || response.body?.success !== true || !saved ||
          saved.cmp_id !== companyId || !serverDetails) {
        try { await setSaleOrderSyncOutcome(job, "uncertain"); } catch {
          report({ type: "uncertain", localId: job.localId });
          return { status: "stopped", syncedCount, reason: "commit_uncertain" };
        }
        report({ type: "uncertain", localId: job.localId });
        return { status: "stopped", syncedCount, reason: "requires_recovery" };
      }
      try {
        await completeSaleOrderSync(job, serverDetails.id,
          serverDetails.voucherNumber, serverDetails.syncedAt);
      } catch {
        report({ type: "uncertain", localId: job.localId });
        return { status: "stopped", syncedCount, reason: "commit_uncertain" };
      }
      syncedCount += 1;
      report({ type: "synced", localId: job.localId });
    }
  } catch {
    return { status: "stopped", syncedCount, reason: "access_changed" };
  } finally {
    isSyncRunning = false;
  }
}
