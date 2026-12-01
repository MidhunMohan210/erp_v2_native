import { useQuery } from "@tanstack/react-query";

import { QUERY_KEYS } from "@/constants/queryKeys";
import { companyService } from "@/services/company.service";
import { getCurrentAuthGeneration, isCurrentAuthGeneration } from "@/services/authSessionGeneration";
import { reconcileAuthorizedCompanies } from "@/store/companySlice";
import { useAppDispatch, useAppSelector } from "@/store/hooks";

export function useAuthorizedCompaniesQuery(enabled = true) {
  const dispatch = useAppDispatch();
  const userId = useAppSelector((state) => state.auth.user?._id);

  return useQuery({
    queryKey: QUERY_KEYS.companies,
    enabled: enabled && Boolean(userId),
    queryFn: async () => {
      const authGeneration = getCurrentAuthGeneration();
      const companies = await companyService.getCompanies();
      if (!isCurrentAuthGeneration(authGeneration)) {
        throw new Error("Company list belongs to an earlier login.");
      }
      if (userId) {
        await dispatch(reconcileAuthorizedCompanies(companies, userId, authGeneration));
      }
      if (!isCurrentAuthGeneration(authGeneration)) {
        throw new Error("Company list belongs to an earlier login.");
      }
      return companies;
    },
  });
}
