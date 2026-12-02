import type { UserCompanyConfig } from "@/services/user.service";
import type { Company } from "@/types/company";
import type { ProductFilterOption } from "@/types/product";

export function getVanCompanies(companies: Company[], allocations?: UserCompanyConfig[]): Company[] {
  if (!allocations) return companies;
  const allocatedIds = new Set(allocations.map((allocation) => allocation.companyId));
  return companies.filter((company) => allocatedIds.has(company._id));
}

export function getVanChoiceState(
  savedGodownId: string | null,
  selectedGodownId: string | null,
  godowns: ProductFilterOption[],
) {
  const availableIds = new Set(godowns.map((godown) => godown.id));
  return {
    staleGodownId: savedGodownId && !availableIds.has(savedGodownId) ? savedGodownId : null,
    canSave: selectedGodownId !== null && selectedGodownId !== savedGodownId &&
      availableIds.has(selectedGodownId),
    canRemove: savedGodownId !== null,
  };
}
