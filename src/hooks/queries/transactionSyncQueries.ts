import { useQuery } from "@tanstack/react-query";

import {
  assertOnlineSaleOrderSyncAccess,
  getTransactionSyncSummary,
  listSaleOrderSyncRows,
} from "@/offline/vouchers/offlineVoucherRepository";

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
    queryFn: () => listSaleOrderSyncRows(userId, companyId),
    enabled: enabled && Boolean(userId) && Boolean(companyId),
    refetchOnMount: "always",
  });
}
