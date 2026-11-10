import { useQuery } from "@tanstack/react-query";

import { additionalChargeService } from "@/services/additionalCharge.service";
import { getOfflineSaleOrderAdditionalCharges } from "@/offline/saleOrderMasters.service";

const ADDITIONAL_CHARGE_STALE_TIME = 5 * 60_000;

export const additionalChargeQueryKeys = {
  list: (companyId: string) => ["additional-charges", companyId],
};

export function useAdditionalChargeListQuery(
  companyId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: additionalChargeQueryKeys.list(companyId),
    queryFn: ({ signal }) =>
      additionalChargeService.getAdditionalCharges(companyId, signal),
    enabled: Boolean(companyId) && enabled,
    staleTime: ADDITIONAL_CHARGE_STALE_TIME,
  });
}

export function useOfflineSaleOrderAdditionalCharges(userId: string, companyId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["offline-sale-order-additional-charges", userId, companyId],
    queryFn: () => getOfflineSaleOrderAdditionalCharges(userId, companyId),
    enabled: Boolean(userId) && Boolean(companyId) && enabled,
  });
}
