import { isAxiosError } from "axios";

import { partyService } from "@/services/party.service";
import { productService } from "@/services/product.service";
import type { VoucherDraftState } from "@/store/voucherDraftSlice";
import type { Party } from "@/types/party";
import type { Product } from "@/types/product";
import type { AdditionalChargeMaster, SaleOrderItem } from "@/types/saleOrder";
import type { VoucherSeriesItem } from "@/types/voucher";
import { chargeMatchesMaster, type ChargeIdentity } from "@/utils/additionalCharge";

type ProductIdentity = { id: string; name: string };

export type CorrectionCustomerCheck = {
  isValid: boolean;
  message: string | null;
};

export type UnavailableCorrectionProduct = {
  id: string;
  name: string;
};

export type CorrectionProductCheck = {
  unavailableItems: UnavailableCorrectionProduct[];
};

const unavailableCustomerMessage = "This customer is no longer available. Please select another customer.";
const unavailableSeriesMessage = "The selected voucher series is no longer available. Please select another series.";
const unavailableChargeMessage = "Remove or replace every unavailable additional charge before submitting.";
const productValidationUnavailableMessage =
  "We couldn't validate selected products. Check your internet connection and try again.";

export function getUnavailableCorrectionCharges(
  draft: { additionalCharges: ChargeIdentity[] },
  masters: AdditionalChargeMaster[],
): ChargeIdentity[] {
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

function isInactiveProduct(product: Product): boolean {
  // The detail API normally hides deleted Products. These optional flags also
  // protect correction if a compatible backend returns an inactive record.
  const value = product as Product & {
    active?: boolean;
    isActive?: boolean;
    isArchived?: boolean;
    status?: string;
  };
  const status = value.status?.toLowerCase();
  return value.is_deleted === true || value.active === false || value.isActive === false ||
    value.isArchived === true || status === "inactive" || status === "deleted";
}

function unavailableProduct(item: ProductIdentity): UnavailableCorrectionProduct {
  return { id: item.id, name: item.name || "Unnamed product" };
}

/**
 * Checks product identities through fresh company-scoped detail requests.
 * Do not use list membership here: the backend intentionally accepts supported
 * imported Product sources and does not require stock rows for Sale Orders.
 */
export async function checkCorrectionProducts(
  companyId: string,
  items: ProductIdentity[],
): Promise<CorrectionProductCheck> {
  const uniqueItems = items.filter(
    (item, index) => items.findIndex((candidate) => candidate.id === item.id) === index,
  );

  try {
    const results = await Promise.all(uniqueItems.map(async (item) => {
      if (!companyId || !item.id) return unavailableProduct(item);
      try {
        const product = await productService.getProductById(item.id, { cmp_id: companyId });
        const serverId = product._id ?? product.id;
        const productCompanyId = (product as Product & { cmp_id?: string }).cmp_id;
        return !serverId || serverId !== item.id ||
          Boolean(productCompanyId && productCompanyId !== companyId) || isInactiveProduct(product)
          ? unavailableProduct(item)
          : null;
      } catch (error) {
        if (isAxiosError(error) && (error.response?.status === 404 || error.response?.status === 400)) {
          return unavailableProduct(item);
        }
        throw error;
      }
    }));
    return { unavailableItems: results.filter((item) => item !== null) };
  } catch {
    throw new Error(productValidationUnavailableMessage);
  }
}

/** No SQLite revision or request ID may be created before this guard passes. */
export async function validateCorrectionProductsBeforeSubmit(
  companyId: string,
  items: SaleOrderItem[],
): Promise<void> {
  const result = await checkCorrectionProducts(companyId, items);
  if (result.unavailableItems.length === 0) return;

  const names = result.unavailableItems.map((item) => item.name).join(", ");
  throw new Error(`Product no longer available: ${names}. Remove or replace the affected items.`);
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
