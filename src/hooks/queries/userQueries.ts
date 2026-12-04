import { useQuery, type QueryClient } from "@tanstack/react-query";

import { QUERY_KEYS } from "@/constants/queryKeys";
import { productQueryKeys } from "@/hooks/queries/productQueries";
import { userService } from "@/services/user.service";

export const vanAllocationQueryKeys = {
  current: (userId: string, companyId: string) => [
    ...QUERY_KEYS.users,
    "van-allocation",
    userId,
    companyId,
  ] as const,
};

export type VanSaleEntryState = "ready" | "loading" | "unavailable";

type VanSaleEntryInput = {
  role?: string;
  isOffline: boolean;
  isFetching: boolean;
  isSuccess: boolean;
  vanGodownId?: string | null;
};

export function getVanSaleEntryState({
  role,
  isOffline,
  isFetching,
  isSuccess,
  vanGodownId,
}: VanSaleEntryInput): VanSaleEntryState {
  if (isOffline || (role !== "admin" && role !== "staff")) {
    return "unavailable";
  }
  if (isFetching) return "loading";
  return isSuccess && Boolean(vanGodownId) ? "ready" : "unavailable";
}

// `userId` scopes the cache to the person whose assigned Van determines stock.
// `staffId` only chooses the admin endpoint when reading another user's record.
export function useVanAllocationQuery(
  userId: string,
  companyId: string,
  enabled: boolean,
  staffId?: string,
) {
  return useQuery({
    queryKey: vanAllocationQueryKeys.current(userId, companyId),
    queryFn: () => userService.getVanAllocation(companyId, staffId),
    enabled: Boolean(userId) && Boolean(companyId) && enabled,
  });
}

export function invalidateVanSaleProductQueries(
  queryClient: QueryClient,
  companyId: string,
): Promise<void> {
  return queryClient.invalidateQueries({
    queryKey: productQueryKeys.vanSaleLists(companyId),
  });
}
