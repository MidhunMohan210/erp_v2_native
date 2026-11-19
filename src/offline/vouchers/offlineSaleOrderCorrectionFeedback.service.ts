export type CorrectionToast = {
  type: "success" | "error";
  message: string;
};

export const correctionToastMessages = {
  confirmedSaved: "Sale Order saved on server.",
  queued: "Changes saved. Your order is waiting to be sent.",
  rejected: "Order couldn't be saved. Please check the highlighted details.",
  unknown: "We couldn't confirm whether your order was saved. Please check its status.",
  noConnection: "No connection to the server. Check your internet and try again.",
  alreadySaved: "This order is already saved on the server.",
  unsafe: "We couldn't verify this order. Please contact support.",
} as const;

/** A toast must describe the SQLite state that was committed, never the request alone. */
export function getCorrectionSyncToast(syncStatus: string | null): CorrectionToast {
  if (syncStatus === "synced") {
    return { type: "success", message: correctionToastMessages.confirmedSaved };
  }
  if (syncStatus === "pending") {
    return { type: "success", message: correctionToastMessages.queued };
  }
  if (syncStatus === "failed") {
    return { type: "error", message: correctionToastMessages.rejected };
  }
  if (syncStatus === "manual_review") {
    return { type: "error", message: correctionToastMessages.unsafe };
  }
  return { type: "error", message: correctionToastMessages.unknown };
}
