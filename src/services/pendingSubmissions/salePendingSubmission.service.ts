import {
  pendingSubmissionStorageService,
  type PendingSubmissionStorage,
} from "./pendingSubmissionStorage.service";
import type {
  PendingSubmission,
  PendingSubmissionStatus,
} from "./pendingSubmission.types";

const SALE_PENDING_SUBMISSION_ID_PREFIX = "sale";
const VAN_SALE_PENDING_SUBMISSION_ID_PREFIX = "van-sale";

// Storage only needs the idempotency key. The full object is kept unchanged as
// `PendingSubmission.payload` and is typed as CreateSalePayload by the screen.
type SalePendingSubmissionPayload = {
  request_id: string;
  sale_type?: "sale" | "van_sale";
  godownId?: string;
};

type SaveSalePendingSubmissionInput = {
  userId: string;
  companyId: string;
  payload: SalePendingSubmissionPayload;
  status: PendingSubmissionStatus;
};

function getSalePendingSubmissionId(
  requestId: string,
  saleMode: "sale" | "van_sale" = "sale",
): string {
  const prefix =
    saleMode === "van_sale"
      ? VAN_SALE_PENDING_SUBMISSION_ID_PREFIX
      : SALE_PENDING_SUBMISSION_ID_PREFIX;
  return `${prefix}:${requestId}`;
}

function getSaleTransactionType(payload: SalePendingSubmissionPayload) {
  return payload.sale_type === "van_sale" ? "van_sale" : "sale";
}

export async function saveSalePendingSubmission(
  input: SaveSalePendingSubmissionInput,
  storage: PendingSubmissionStorage = pendingSubmissionStorageService,
  now: () => string = () => new Date().toISOString(),
): Promise<PendingSubmission> {
  const saleMode = input.payload.sale_type === "van_sale" ? "van_sale" : "sale";
  const id = getSalePendingSubmissionId(input.payload.request_id, saleMode);
  const existing = await storage.getById(input.userId, input.companyId, id);
  const timestamp = now();
  const frozenPayload = (existing?.payload ?? input.payload) as SalePendingSubmissionPayload;

  // Retrying must preserve the first exact POST body and its original time.
  const submission: PendingSubmission = {
    id,
    transactionType: getSaleTransactionType(frozenPayload),
    userId: input.userId,
    companyId: input.companyId,
    requestId: input.payload.request_id,
    payload: frozenPayload,
    status: input.status,
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
  };

  return storage.save(submission);
}

export async function updateSalePendingSubmissionStatus(
  userId: string,
  companyId: string,
  requestId: string,
  status: PendingSubmissionStatus,
  saleMode: "sale" | "van_sale" = "sale",
  storage: PendingSubmissionStorage = pendingSubmissionStorageService,
): Promise<PendingSubmission | null> {
  return storage.update(userId, companyId, getSalePendingSubmissionId(requestId, saleMode), {
    status,
  });
}

export async function removeSalePendingSubmission(
  userId: string,
  companyId: string,
  requestId: string,
  saleMode: "sale" | "van_sale" = "sale",
  storage: PendingSubmissionStorage = pendingSubmissionStorageService,
): Promise<void> {
  await storage.remove(userId, companyId, getSalePendingSubmissionId(requestId, saleMode));
}

export { getSalePendingSubmissionId };
