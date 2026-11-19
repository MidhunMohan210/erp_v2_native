import { isAxiosError } from "axios";

import { partyService } from "@/services/party.service";

export type CorrectionBackendReachability = "available" | "network" | "backend" | "access";

export const correctionConnectionMessage =
  "Internet connection required. Connect to the internet to correct this Sale Order.";

/**
 * A small authenticated, company-scoped request used only as a correction
 * prerequisite. It does not use cached Query data or change any voucher state.
 */
export async function checkCorrectionBackendReachability(
  companyId: string,
): Promise<CorrectionBackendReachability> {
  try {
    await partyService.getParties({ page: 1, limit: 1, cmp_id: companyId });
    return "available";
  } catch (error) {
    if (isAxiosError(error)) {
      if (error.response?.status === 401 || error.response?.status === 403) return "access";
      if (error.response) return "backend";
    }
    return "network";
  }
}

export function correctionReachabilityMessage(state: CorrectionBackendReachability): string {
  if (state === "access") return "Your session no longer has access to correct this Sale Order. Please sign in again.";
  return correctionConnectionMessage;
}

export async function requireCorrectionBackendReachability(companyId: string): Promise<void> {
  const state = await checkCorrectionBackendReachability(companyId);
  if (state !== "available") throw new Error(correctionReachabilityMessage(state));
}
