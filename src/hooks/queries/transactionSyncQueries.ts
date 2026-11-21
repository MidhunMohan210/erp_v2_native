import { useQuery } from "@tanstack/react-query";

import {
  assertOnlineSaleOrderSyncAccess,
  getTransactionSyncSummary,
  listSaleOrderSyncRows,
} from "@/offline/vouchers/offlineVoucherRepository";
import { readCorrectionIssueSnapshots } from "@/offline/vouchers/saleOrderCorrectionIssues.service";

export function useTransactionSyncAccessQuery(
  userId: string,
  companyId: string,
  authGeneration: number,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["transaction-sync", "access", userId, companyId, authGeneration],
    queryFn: async () => {
      await assertOnlineSaleOrderSyncAccess(userId, companyId);
      return true;
    },
    enabled: enabled && Boolean(userId) && Boolean(companyId),
    retry: false,
    refetchOnMount: "always",
  });
}

export function useTransactionSyncSummaryQuery(
  userId: string,
  companyId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["transaction-sync", "summary", userId, companyId],
    queryFn: () => getTransactionSyncSummary(userId, companyId),
    enabled: enabled && Boolean(userId) && Boolean(companyId),
    refetchOnMount: "always",
  });
}

export function useSaleOrderSyncRowsQuery(
  userId: string,
  companyId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["transaction-sync", "sale-orders", userId, companyId],
    queryFn: async () => {
      const rows = await listSaleOrderSyncRows(userId, companyId);
      const failed = rows.filter((row) => row.status === "failed");
      const snapshots = await readCorrectionIssueSnapshots(userId, companyId, failed);
      return rows.map((row) => ({ ...row, issueSnapshot: snapshots[row.localId] ?? null }));
    },
    enabled: enabled && Boolean(userId) && Boolean(companyId),
    refetchOnMount: "always",
  });
}
