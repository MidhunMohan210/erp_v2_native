export type OfflineSaleOrderSyncState = {
  voucher_status: string;
  sync_status: string;
  server_id: string | null;
  server_voucher_number: string | null;
};

export type OfflineCreateJobState = {
  id: string;
  voucher_type: string;
  operation: string;
  status: string;
  attempt_count: number;
};

// A pending label alone is insufficient: a retried Create may be pending again.
export function canEditUnattemptedOfflineSaleOrder(
  voucher: OfflineSaleOrderSyncState | null,
  jobs: OfflineCreateJobState[],
): boolean {
  const job = jobs[0];
  return Boolean(
    voucher && voucher.voucher_status === "active" && voucher.sync_status === "pending" &&
    voucher.server_id === null && voucher.server_voucher_number === null &&
    jobs.length === 1 && job.voucher_type === "sale_order" &&
    job.operation === "create" && job.status === "pending" &&
    job.attempt_count === 0,
  );
}
