import type { UserCompanyConfig } from "@/services/user.service";

export function getAllocatedCompanyIds(configurations: UserCompanyConfig[]): string[] {
  return configurations.map((configuration) => configuration.companyId);
}

export type AllocationSaveResult = {
  succeeded: number;
  failedCompanyIds: string[];
  currentCompanyIds: string[];
};

type AllocationActions = {
  allocate: (companyId: string) => Promise<void>;
  revoke: (companyId: string) => Promise<void>;
};

export async function saveCompanyAllocations(
  allocatedCompanyIds: string[],
  selectedCompanyIds: string[],
  actions: AllocationActions,
): Promise<AllocationSaveResult> {
  const allocated = new Set(allocatedCompanyIds);
  const selected = new Set(selectedCompanyIds);
  const failedCompanyIds: string[] = [];
  let succeeded = 0;

  // Only send changed rows; a failed request leaves its checkbox selected for retry.
  for (const companyId of selected) {
    if (allocated.has(companyId)) continue;
    try {
      await actions.allocate(companyId);
      allocated.add(companyId);
      succeeded += 1;
    } catch {
      failedCompanyIds.push(companyId);
    }
  }

  for (const companyId of allocated) {
    if (selected.has(companyId)) continue;
    try {
      await actions.revoke(companyId);
      allocated.delete(companyId);
      succeeded += 1;
    } catch {
      failedCompanyIds.push(companyId);
    }
  }

  return { succeeded, failedCompanyIds, currentCompanyIds: [...allocated] };
}
