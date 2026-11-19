import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import {
  getOfflineSaleOrderDetail,
  listOfflineSaleOrders,
} from "@/offline/vouchers/offlineSaleOrderRead.service";
import type { DaybookFilters } from "@/types/voucher";

export const offlineSaleOrderQueryKeys = {
  daybook: (userId: string, companyId: string, filters: DaybookFilters) =>
    ["offline-vouchers", "daybook", userId, companyId, filters.from, filters.to,
      filters.voucherTypes.join(",")] as const,
  list: (userId: string, companyId: string, date: string) =>
    ["offline-vouchers", "sale-order-list", userId, companyId, date] as const,
  detail: (userId: string, companyId: string, localId: string) =>
    ["offline-vouchers", "sale-order-detail", userId, companyId, localId] as const,
};

export function useOfflineDaybookQuery(
  userId: string,
  companyId: string,
  filters: DaybookFilters,
  enabled: boolean,
) {
  return useInfiniteQuery({
    queryKey: offlineSaleOrderQueryKeys.daybook(userId, companyId, filters),
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      filters.voucherTypes.length > 0 && !filters.voucherTypes.includes("saleOrder")
        ? Promise.resolve({ from: filters.from, to: filters.to, page: pageParam,
            limit: 20, count: 0, hasMore: false, vouchers: [] })
        : listOfflineSaleOrders(userId, companyId, filters.from, filters.to, pageParam),
    getNextPageParam: (lastPage) => lastPage.hasMore ? lastPage.page + 1 : undefined,
    enabled: enabled && Boolean(userId) && Boolean(companyId),
    refetchOnMount: "always",
  });
}

export function useOfflineSaleOrderListQuery(
  userId: string,
  companyId: string,
  date: string,
  enabled: boolean,
) {
  return useInfiniteQuery({
    queryKey: offlineSaleOrderQueryKeys.list(userId, companyId, date),
    initialPageParam: 1,
    queryFn: ({ pageParam }) => listOfflineSaleOrders(userId, companyId, date, date, pageParam),
    getNextPageParam: (lastPage) => lastPage.hasMore ? lastPage.page + 1 : undefined,
    enabled: enabled && Boolean(userId) && Boolean(companyId) && Boolean(date),
    refetchOnMount: "always",
  });
}

export function useOfflineSaleOrderDetailQuery(
  userId: string,
  companyId: string,
  localId: string,
  enabled: boolean,
  allowOnlineCorrection = false,
) {
  return useQuery({
    queryKey: offlineSaleOrderQueryKeys.detail(userId, companyId, localId),
    queryFn: () => getOfflineSaleOrderDetail(userId, companyId, localId, allowOnlineCorrection),
    enabled: enabled && Boolean(userId) && Boolean(companyId) && Boolean(localId),
    refetchOnMount: "always",
  });
}
