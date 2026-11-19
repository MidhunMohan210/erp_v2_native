import { isAxiosError } from "axios";

import api from "@/services/api";

export type CorrectionBackendReachability = "available" | "network" | "backend" | "access";

export const correctionConnectionMessage =
  "Internet connection required. Connect to the internet to correct this Sale Order.";

const inFlightReachabilityChecks = new Map<string, Promise<CorrectionBackendReachability>>();

/**
 * A small authenticated, company-scoped request used only as a correction
 * prerequisite. It does not use cached Query data or change any voucher state.
 */
export async function checkCorrectionBackendReachability(
  companyId: string,
): Promise<CorrectionBackendReachability> {
  const existing = inFlightReachabilityChecks.get(companyId);
  if (existing) return existing;
  const check = (async () => {
    try {
      const response = await api.get("/api/system/reachability", {
        params: { cmp_id: companyId },
        timeout: 5_000,
      });
      // Axios intentionally represents a 204 with an empty response body.
      return response.status === 204 ? "available" : "backend";
    } catch (error) {
      if (isAxiosError(error)) {
        if (error.response?.status === 401 || error.response?.status === 403) return "access";
        if (error.response) return "backend";
      }
      return "network";
    } finally {
      inFlightReachabilityChecks.delete(companyId);
    }
  })();
  inFlightReachabilityChecks.set(companyId, check);
  return check;
}

export function correctionReachabilityMessage(state: CorrectionBackendReachability): string {
  if (state === "access") return "Your session no longer has access to correct this Sale Order. Please sign in again.";
  return correctionConnectionMessage;
}

export async function requireCorrectionBackendReachability(companyId: string): Promise<void> {
  const state = await checkCorrectionBackendReachability(companyId);
  if (state !== "available") throw new Error(correctionReachabilityMessage(state));
}
