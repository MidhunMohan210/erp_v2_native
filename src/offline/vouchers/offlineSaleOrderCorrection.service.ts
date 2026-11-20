import * as Crypto from "expo-crypto";

import {
  activateCorrectedSaleOrderRevision,
  getFailedSaleOrderRevisionForCorrection,
  markFailedSaleOrderRevisionManualReview,
  markFailedSaleOrderRevisionSynced,
  type FailedSaleOrderRevision,
} from "@/offline/vouchers/offlineVoucherRepository";
import { prepareOfflineSaleOrderAttempt } from "@/offline/vouchers/offlineSaleOrderCreate.service";
import { getOfflineSaleOrderDetail } from "@/offline/vouchers/offlineSaleOrderRead.service";
import { saleOrderService, type CreateSaleOrderPayload, type VerifySaleOrderResponse } from "@/services/saleOrder.service";
import type { VoucherDraftState } from "@/store/voucherDraftSlice";
import { storedSaleOrderErrorMetadata } from "@/offline/vouchers/saleOrderSyncErrorClassification";

export type OfflineSaleOrderCorrectionResult =
  | { status: "corrected"; requestId: string; revisionNumber: number }
  | { status: "synced" }
  | { status: "manual_review"; reason: string };

export async function getFailedOfflineSaleOrderForCorrection(
  userId: string,
  companyId: string,
  localId: string,
) {
  // Both reads independently recheck online authorization and the active Failed revision.
  const [revision, detail] = await Promise.all([
    getFailedSaleOrderRevisionForCorrection(userId, companyId, localId),
    getOfflineSaleOrderDetail(userId, companyId, localId, true),
  ]);
  const failureCode = storedSaleOrderErrorMetadata(revision.errorDetails).code;
  return { saleOrder: detail.saleOrder, requestId: revision.requestId, failureCode };
}

type ConfirmedServerOrder = {
  id: string;
  voucherNumber: string;
  syncedAt: string;
};

function parseFrozenPayload(payloadJson: string): CreateSaleOrderPayload {
  try {
    const payload: unknown = JSON.parse(payloadJson);
    if (payload && typeof payload === "object" && !Array.isArray(payload)) {
      return payload as CreateSaleOrderPayload;
    }
  } catch {
    // The state is moved to Manual Review below because it cannot be reconciled safely.
  }
  throw new Error("The failed Sale Order payload cannot be reconciled safely.");
}

function getConfirmedServerOrder(
  response: VerifySaleOrderResponse,
  revision: FailedSaleOrderRevision,
  payload: CreateSaleOrderPayload,
): ConfirmedServerOrder | null {
  const details = response.data;
  const valid = response.success === true && details?.outcome === "matched" &&
    details.exists === true && details.transaction_type === "sale_order" &&
    typeof details.id === "string" && details.id.length > 0 &&
    typeof details.voucher_number === "string" && details.voucher_number.length > 0 &&
    details.request_id === revision.requestId && details.creation_source === "offline" &&
    details.offline_created_at && payload.offline_created_at &&
    Date.parse(details.offline_created_at) === Date.parse(payload.offline_created_at) &&
    typeof details.synced_at === "string" && !Number.isNaN(Date.parse(details.synced_at)) &&
    (!payload.offline_voucher_id || details.offline_voucher_id === payload.offline_voucher_id);
  if (!valid) return null;
  return {
    id: details.id ?? "",
    voucherNumber: details.voucher_number ?? "",
    syncedAt: details.synced_at ?? "",
  };
}

function manualReviewDetails(
  kind: "reconciliation" | "legacy_identity" | "invalid_payload",
  response?: VerifySaleOrderResponse,
): string {
  return JSON.stringify({ kind, response, checked_at: new Date().toISOString() });
}

function buildCorrectedDraft(draft: VoucherDraftState, requestId: string): VoucherDraftState {
  // Offline detail rows can have local IDs. Never freeze those as backend item IDs.
  return {
    ...draft,
    requestId,
    items: draft.items.map(({ _id, ...item }) => item),
    additionalCharges: draft.additionalCharges.map((charge) => ({
      ...charge,
      _id: charge.additionalChargeId ?? charge._id,
    })),
  };
}

/**
 * Reconcile the failed frozen body, then atomically replace it only after the
 * backend says it is not found. A `not_found` response is not treated as a
 * guarantee that an earlier request cannot still commit; the replacement is
 * protected by the stable offline_voucher_id and requires a fresh revision.
 */
export async function correctFailedOfflineSaleOrder(
  userId: string,
  companyId: string,
  localId: string,
  draft: VoucherDraftState,
): Promise<OfflineSaleOrderCorrectionResult> {
  const revision = await getFailedSaleOrderRevisionForCorrection(userId, companyId, localId);
  let originalPayload: CreateSaleOrderPayload;
  try {
    originalPayload = parseFrozenPayload(revision.payloadJson);
  } catch {
    await markFailedSaleOrderRevisionManualReview(
      revision, manualReviewDetails("invalid_payload"),
    );
    return { status: "manual_review", reason: "invalid_payload" };
  }

  let verification: { status: number; body: VerifySaleOrderResponse };
  try {
    verification = await saleOrderService.verifySaleOrderForSync(revision.requestId, originalPayload);
  } catch (error) {
    // Authentication and network errors leave the Failed revision unchanged.
    // The caller must retry reconciliation while online before allowing correction.
    throw error;
  }

  const confirmed = getConfirmedServerOrder(verification.body, revision, originalPayload);
  if (confirmed) {
    await markFailedSaleOrderRevisionSynced(
      revision, confirmed.id, confirmed.voucherNumber, confirmed.syncedAt,
    );
    return { status: "synced" };
  }

  const outcome = verification.status === 200 && verification.body.success === true
    ? verification.body.data?.outcome
    : undefined;
  if (outcome === "conflicting" || outcome === "unverifiable" || outcome === "matched") {
    await markFailedSaleOrderRevisionManualReview(
      revision, manualReviewDetails("reconciliation", verification.body),
    );
    return { status: "manual_review", reason: outcome };
  }
  if (outcome !== "not_found") {
    await markFailedSaleOrderRevisionManualReview(
      revision, manualReviewDetails("reconciliation", verification.body),
    );
    return { status: "manual_review", reason: "unverifiable" };
  }

  // A legacy attempted payload cannot use the company-scoped stable identity
  // to protect a late server commit, so it must be resolved by a person.
  if (originalPayload.offline_voucher_id !== revision.localId) {
    await markFailedSaleOrderRevisionManualReview(
      revision, manualReviewDetails("legacy_identity", verification.body),
    );
    return { status: "manual_review", reason: "legacy_identity" };
  }
  if (typeof originalPayload.offline_created_at !== "string" ||
      Number.isNaN(Date.parse(originalPayload.offline_created_at))) {
    await markFailedSaleOrderRevisionManualReview(
      revision, manualReviewDetails("invalid_payload", verification.body),
    );
    return { status: "manual_review", reason: "invalid_payload" };
  }

  const requestId = Crypto.randomUUID();
  const outboxId = Crypto.randomUUID();
  const attempt = prepareOfflineSaleOrderAttempt(
    userId,
    companyId,
    buildCorrectedDraft(draft, requestId),
    revision.localId,
    outboxId,
    originalPayload.offline_created_at,
  );
  const revisionNumber = await activateCorrectedSaleOrderRevision({
    failedRevision: revision,
    newOutboxId: outboxId,
    newRequestId: requestId,
    originalOfflineCreatedAt: originalPayload.offline_created_at,
    payloadJson: attempt.payloadJson,
    displaySnapshotJson: attempt.displaySnapshotJson,
    voucherDate: attempt.voucherDate,
    amount: attempt.amount,
  });
  return { status: "corrected", requestId, revisionNumber };
}
