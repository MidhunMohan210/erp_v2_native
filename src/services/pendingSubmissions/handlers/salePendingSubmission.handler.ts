import type { PendingSubmission, ReconciliationResult } from "../pendingSubmission.types";
import { lookupPendingSubmission, type PendingSubmissionApiClient } from "./pendingSubmissionLookup.handler";

async function getDefaultApiClient(): Promise<PendingSubmissionApiClient> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const module = require("../../api") as { default: PendingSubmissionApiClient };
  return module.default;
}

export async function reconcileSalePendingSubmission(
  submission: PendingSubmission,
  apiClient?: PendingSubmissionApiClient,
): Promise<ReconciliationResult> {
  const transactionType =
    submission.transactionType === "van_sale" ? "van_sale" : "sale";
  return lookupPendingSubmission(
    apiClient ?? await getDefaultApiClient(),
    submission,
    transactionType,
    "/api/sales/by-request-id",
  );
}
