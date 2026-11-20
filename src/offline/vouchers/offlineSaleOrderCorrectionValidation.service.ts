import { isAxiosError } from "axios";

import { partyService } from "@/services/party.service";
import type { VoucherDraftState } from "@/store/voucherDraftSlice";
import type { Party } from "@/types/party";
import type { AdditionalChargeMaster } from "@/types/saleOrder";
import type { VoucherSeriesItem } from "@/types/voucher";
import { chargeMatchesMaster } from "@/utils/additionalCharge";

export type CorrectionCustomerCheck = {
  isValid: boolean;
  message: string | null;
};

const unavailableCustomerMessage = "This customer is no longer available. Please select another customer.";
const unavailableSeriesMessage = "The selected voucher series is no longer available. Please select another series.";
const unavailableChargeMessage = "Remove or replace every unavailable additional charge before submitting.";

export function getUnavailableCorrectionCharges(
  draft: VoucherDraftState,
  masters: AdditionalChargeMaster[],
) {
  return draft.additionalCharges.filter((charge) =>
    !masters.some((master) => chargeMatchesMaster(charge, master)),
  );
}

function isInactiveParty(party: Party): boolean {
  // These optional fields are understood only when the server provides them.
  // The current Create API permits archived products, so this check is limited
  // to the customer required by the reported correction failure.
  const value = party as Party & {
    active?: boolean; isActive?: boolean; isArchived?: boolean; status?: string; cmp_id?: string;
  };
  return value.active === false || value.isActive === false || value.isArchived === true ||
    value.status === "inactive" || value.status === "deleted";
}

/** Fetches the selected customer now; it intentionally bypasses Query cache. */
export async function checkCorrectionCustomer(
  companyId: string,
  partyId: string,
): Promise<CorrectionCustomerCheck> {
  if (!companyId || !partyId) return { isValid: false, message: unavailableCustomerMessage };
  try {
    const party = await partyService.getPartyById(partyId);
    const partyCompanyId = (party as Party & { cmp_id?: string }).cmp_id;
    if (partyCompanyId !== companyId || isInactiveParty(party)) {
      return { isValid: false, message: unavailableCustomerMessage };
    }
    return { isValid: true, message: null };
  } catch (error) {
    if (isAxiosError(error) && (error.response?.status === 404 || error.response?.status === 400)) {
      return { isValid: false, message: unavailableCustomerMessage };
    }
    throw new Error("We couldn't validate this customer. Check your internet connection and try again.");
  }
}

/** Submission guard: no request ID or SQLite revision exists before this returns valid. */
export async function validateCorrectionCustomerBeforeSubmit(
  companyId: string,
  draft: VoucherDraftState,
): Promise<void> {
  const result = await checkCorrectionCustomer(companyId, draft.selectedParty?._id ?? "");
  if (!result.isValid) throw new Error(result.message ?? unavailableCustomerMessage);
}

/** Current masters are checked before a new request ID or revision is created. */
export function validateCorrectionMastersBeforeSubmit(
  draft: VoucherDraftState,
  series: VoucherSeriesItem[],
  charges: AdditionalChargeMaster[],
): void {
  if (!draft.selectedSeries?._id ||
      !series.some((item) => item._id === draft.selectedSeries?._id)) {
    throw new Error(unavailableSeriesMessage);
  }
  if (getUnavailableCorrectionCharges(draft, charges).length > 0) {
    throw new Error(unavailableChargeMessage);
  }
}
