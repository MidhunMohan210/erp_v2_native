import type { AppMode } from "@/services/appMode.service";

type ModeContext = {
  mode: AppMode;
  userId: string;
  companyId: string;
  isLoading: boolean;
};

// An offline-authenticated session must never start an Online master request
// while the saved mode for this user and company is still loading.
export function getSaleOrderMasterMode(
  context: ModeContext,
  userId: string,
  companyId: string,
  isOfflineSession: boolean,
): AppMode | "unavailable" {
  if (
    !userId || !companyId || context.isLoading ||
    context.userId !== userId || context.companyId !== companyId ||
    (isOfflineSession && context.mode !== "offline")
  ) return "unavailable";
  return context.mode;
}
