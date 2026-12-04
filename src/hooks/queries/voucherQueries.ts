import { useInfiniteQuery, useQuery, type QueryClient } from "@tanstack/react-query";

import { QUERY_KEYS } from "@/constants/queryKeys";
import { getOfflineSaleOrderSeries } from "@/offline/voucherSeries/offlineVoucherSeriesList.service";
import { voucherSeriesService } from "@/services/voucherSeries.service";
import { voucherService } from "@/services/voucher.service";
import type {
  DaybookFilters,
  DaybookVoucherType,
  SaleMode,
  VoucherSeriesType,
  VoucherType,
} from "@/types/voucher";
import { DAYBOOK_VOUCHER_TYPES } from "@/utils/voucher";

function getLocalDateString(): string {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

export const voucherSeriesQueryKeys = {
  list: (cmp_id: string, voucherType: VoucherSeriesType) => [
    ...QUERY_KEYS.voucherSeries,
    cmp_id,
    voucherType,
  ],
};

export const offlineSaleOrderSeriesQueryKeys = {
  list: (userId: string, companyId: string) => [
    ...QUERY_KEYS.voucherSeries, "offline", userId, companyId, "saleOrder",
  ],
};

export function useOfflineSaleOrderSeriesQuery(
  userId: string,
  companyId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: offlineSaleOrderSeriesQueryKeys.list(userId, companyId),
    queryFn: () => getOfflineSaleOrderSeries(userId, companyId),
    enabled: Boolean(userId) && Boolean(companyId) && enabled,
  });
}

export const voucherListQueryKeys = {
  list: (
    cmpId: string,
    voucherType: VoucherType,
    date: string,
    saleType?: SaleMode,
  ) => [
    ...QUERY_KEYS.vouchers,
    cmpId,
    voucherType,
    date,
    saleType ?? "all",
  ],
};

export const voucherTotalsSummaryQueryKeys = {
  detail: (cmpId: string, date: string) => [
    "vouchers",
    "summary",
    cmpId,
    date,
  ],
  company: (cmpId: string) => ["vouchers", "summary", cmpId],
};

export const daybookQueryKeys = {
  list: (cmpId: string, filters: DaybookFilters, saleType?: SaleMode) => [
    "daybook",
    cmpId,
    filters.from,
    filters.to,
    filters.voucherTypes.join(",") || "all",
    saleType ?? "all",
  ],
};

function getDaybookSaleType(voucherTypes: DaybookVoucherType[]): SaleMode | undefined {
  const hasSale = voucherTypes.includes("sale");
  const hasVanSale = voucherTypes.includes("vanSale");
  if (hasSale && !hasVanSale) return "sale";
  if (hasVanSale && !hasSale) return "van_sale";
  return undefined;
}

function getDaybookVoucherType(voucherTypes: DaybookVoucherType[]): string {
  const types = voucherTypes
    .filter((voucherType) => voucherType !== "all")
    .map((voucherType) => (voucherType === "vanSale" ? "sale" : voucherType));

  return Array.from(new Set(types)).join(",");
}

// Today's Transactions has its own cache policy: it is refreshed after a
// successful voucher mutation, not each time the dashboard remounts.
export const todayTransactionsQueryKeys = {
  company: (cmpId: string) => ["today-transactions", cmpId] as const,
  list: (cmpId: string, date: string) =>
    ["today-transactions", cmpId, date] as const,
};

export function invalidateTodayTransactions(
  queryClient: QueryClient,
  companyId: string,
): Promise<void> {
  return queryClient.invalidateQueries({
    queryKey: todayTransactionsQueryKeys.company(companyId),
    // Refresh cached dashboard data even when Home is currently not mounted.
    refetchType: "all",
  });
}

export function useVoucherSeriesListQuery(
  cmp_id: string,
  voucherType: VoucherSeriesType,
  enabled = true,
) {
  return useQuery({
    queryKey: voucherSeriesQueryKeys.list(cmp_id, voucherType),
    queryFn: () => voucherSeriesService.getVoucherSeries({ cmp_id, voucherType }),
    enabled: Boolean(cmp_id) && enabled,
    staleTime: 5 * 60_000,
  });
}

export function useVoucherTotalsSummaryQuery(
  cmpId: string,
  enabled = true,
) {
  const date = getLocalDateString();

  return useQuery({
    queryKey: voucherTotalsSummaryQueryKeys.detail(cmpId, date),
    queryFn: () => voucherService.getVoucherTotalsSummary(cmpId, date),
    enabled: Boolean(cmpId) && enabled,
    staleTime: 30_000,
  });
}

export function useVoucherListQuery(
  cmpId: string,
  voucherType: VoucherType,
  date: string,
  enabled = true,
  saleType?: SaleMode,
) {
  return useQuery({
    queryKey: voucherListQueryKeys.list(cmpId, voucherType, date, saleType),
    queryFn: () =>
      voucherService.getVoucherList({
        cmpId,
        voucherType,
        date,
        saleType,
      }),
    enabled: Boolean(cmpId) && Boolean(date) && enabled,
    staleTime: 30_000,
  });
}

export function useDaybookQuery(
  cmpId: string,
  filters: DaybookFilters,
  enabled = true,
) {
  const hasEveryVoucherType = DAYBOOK_VOUCHER_TYPES.every((voucherType) =>
    filters.voucherTypes.includes(voucherType),
  );
  const voucherType =
    filters.voucherTypes.length === 0 || hasEveryVoucherType
      // Send the explicit values so the existing timeline API includes Sale
      // without depending on its legacy server-side meaning of "all".
      ? getDaybookVoucherType(DAYBOOK_VOUCHER_TYPES)
      : getDaybookVoucherType(filters.voucherTypes);
  const saleType = getDaybookSaleType(filters.voucherTypes);

  return useInfiniteQuery({
    queryKey: daybookQueryKeys.list(cmpId, filters, saleType),
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      voucherService.getDaybook({
        cmpId,
        from: filters.from,
        to: filters.to,
        voucherType,
        saleType,
        page: pageParam,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? lastPage.page + 1 : undefined,
    enabled: Boolean(cmpId) && Boolean(filters.from) && Boolean(filters.to) && enabled,
    staleTime: 30_000,
  });
}

export function useTodayTransactionsQuery(cmpId: string, enabled = true) {
  const today = getLocalDateString();
  const voucherType = getDaybookVoucherType(DAYBOOK_VOUCHER_TYPES);

  return useInfiniteQuery({
    queryKey: todayTransactionsQueryKeys.list(cmpId, today),
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      voucherService.getDaybook({
        cmpId,
        from: today,
        to: today,
        voucherType,
        page: pageParam,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? lastPage.page + 1 : undefined,
    enabled: Boolean(cmpId) && enabled,
    // Once initially loaded, normal Home remounts reuse the cache. Mutations
    // above explicitly invalidate and refetch this query.
    staleTime: Infinity,
    refetchOnMount: false,
  });
}
