import api from "@/services/api";
import type { SaleDetail, SaleDraft, SaleItem, SaleMode } from "@/types/sale";
import type {
  AdditionalChargeAction,
  SaleOrderDespatchDetails,
} from "@/types/saleOrder";
import type { VoucherSeriesItem } from "@/types/voucher";
import type { SaleAuditListResponse, SaleAuditResponse } from "@/types/saleAudit";
import type { SaleResetResponse } from "@/types/saleReset";

export type CreateSaleItemPayload = {
  itemId: string;
  godownId: string;
  godownStockRowId: string;
  selectedUnit: string;
  actualQty: number;
  billedQty: number;
  rate: number;
  taxInclusive: boolean;
  discountType: "amount" | "percentage";
  discountValue: number;
  // Omitted for LSP/GSP/manual fallback because those sources have no PriceLevel ID.
  priceLevelId?: string;
  description?: string;
  warrantyCardId?: string | null;
  initialPriceSource?: string | null;
};

// Existing Sale rows use this backend identifier. A new row deliberately omits
// it so the backend can create both the Sale item and its ItemLedger row.
export type UpdateSaleItemPayload = CreateSaleItemPayload & {
  saleItemId?: string;
};

export type CreateSaleAdditionalChargePayload = {
  additionalChargeId: string;
  // The currently deployed Sale endpoint accepts this existing alias.
  chargeMasterId: string;
  action: AdditionalChargeAction;
  value: number;
};

export type CreateSalePayload = {
  request_id: string;
  selectedSeries: { _id: string };
  transactionDate: string;
  partyId: string;
  priceLevelId: string | null;
  items: CreateSaleItemPayload[];
  additionalCharges: CreateSaleAdditionalChargePayload[];
  despatchDetails: Partial<SaleOrderDespatchDetails>;
  narration?: string;
  // These fields are intentionally omitted for normal Sales to preserve the
  // already-deployed normal-Sale request shape.
  sale_type?: SaleMode;
  godownId?: string;
};

export type UpdateSalePayload = {
  transactionDate: string;
  partyId: string;
  priceLevelId: string | null;
  items: UpdateSaleItemPayload[];
  additionalCharges: CreateSaleAdditionalChargePayload[];
  despatchDetails: Partial<SaleOrderDespatchDetails>;
  narration?: string;
  sale_type?: SaleMode;
  godownId?: string;
};

type BuildSaleCreatePayloadInput = Pick<
  SaleDraft,
  | "saleType"
  | "documentGodownId"
  | "transactionDate"
  | "selectedParty"
  | "selectedPriceLevel"
  | "items"
  | "additionalCharges"
  | "despatchDetails"
  | "narration"
> & {
  selectedSeries: VoucherSeriesItem;
  request_id: string;
};

type BuildSaleUpdatePayloadInput = Pick<
  SaleDraft,
  | "saleType"
  | "documentGodownId"
  | "transactionDate"
  | "selectedParty"
  | "selectedPriceLevel"
  | "items"
  | "additionalCharges"
  | "despatchDetails"
  | "narration"
>;

export type CreateSaleResponse = {
  success: boolean;
  message?: string;
  idempotent_replay?: boolean;
  data?: {
    sale?: {
      _id: string;
      voucher_number?: string;
    } & SaleDetail;
  };
};

export type GetSaleDetailResponse = {
  success: boolean;
  data: {
    sale: SaleDetail;
  };
};

export type CancelSaleResponse = {
  success: boolean;
  message?: string;
  data?: {
    sale: SaleDetail;
  };
};

export type UpdateSaleResponse = {
  success: boolean;
  message?: string;
  data?: {
    sale?: SaleDetail;
  };
};

export type ResetSaleTestDataInput = {
  cmpId: string;
  dryRun?: boolean;
};

function trimOptionalText(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed || undefined;
}

function buildDespatchDetails(
  details: SaleOrderDespatchDetails,
): Partial<SaleOrderDespatchDetails> {
  return {
    challanNo: trimOptionalText(details.challanNo),
    containerNo: trimOptionalText(details.containerNo),
    despatchThrough: trimOptionalText(details.despatchThrough),
    destination: trimOptionalText(details.destination),
    vehicleNo: trimOptionalText(details.vehicleNo),
    orderNo: trimOptionalText(details.orderNo),
    termsOfPay: trimOptionalText(details.termsOfPay),
    termsOfDelivery: trimOptionalText(details.termsOfDelivery),
  };
}

function buildSaleItemPayload(item: SaleItem): CreateSaleItemPayload {
  const discountValue =
    item.discountType === "percentage"
      ? item.discountPercentage
      : item.discountAmount;
  const description = trimOptionalText(item.description);

  return {
    // `itemId` is the backend Product ID. `id` is only a unique Redux line key.
    itemId: item.itemId,
    godownId: item.godownId,
    godownStockRowId: item.godownStockRowId,
    selectedUnit: item.selectedUnit,
    actualQty: item.actualQty,
    billedQty: item.billedQty,
    rate: item.rate,
    taxInclusive: item.taxInclusive,
    discountType: item.discountType,
    discountValue,
    ...(item.priceLevelId ? { priceLevelId: item.priceLevelId } : {}),
    ...(description ? { description } : {}),
    ...(item.warrantyCardId ? { warrantyCardId: item.warrantyCardId } : {}),
    ...(item.initialPriceSource
      ? { initialPriceSource: item.initialPriceSource }
      : {}),
  };
}

function buildSaleUpdateItemPayload(item: SaleItem): UpdateSaleItemPayload {
  const payload = buildSaleItemPayload(item);

  return item._id ? { ...payload, saleItemId: item._id } : payload;
}

/** Maps only client-owned draft values; the server recalculates all Sale totals. */
export function buildSaleCreatePayload(
  input: BuildSaleCreatePayloadInput,
): CreateSalePayload {
  const narration = trimOptionalText(input.narration);

  return {
    request_id: input.request_id,
    selectedSeries: { _id: input.selectedSeries._id },
    transactionDate: input.transactionDate,
    // Validation is done before this mapper, so the selected party is present.
    partyId: input.selectedParty?._id ?? "",
    priceLevelId: input.selectedPriceLevel?._id ?? null,
    items: input.items.map(buildSaleItemPayload),
    additionalCharges: input.additionalCharges.map((charge) => ({
      // A saved row `_id` is not a master ID, so never use it for new payloads.
      additionalChargeId: charge.additionalChargeId ?? "",
      chargeMasterId: charge.additionalChargeId ?? "",
      action: charge.action,
      value: Number(charge.value),
    })),
    despatchDetails: buildDespatchDetails(input.despatchDetails),
    ...(narration ? { narration } : {}),
    ...(input.saleType === "van_sale"
      ? { sale_type: "van_sale" as const, godownId: input.documentGodownId ?? "" }
      : {}),
  };
}

/** Update keeps the original voucher identity out of the request body. */
export function buildSaleUpdatePayload(
  input: BuildSaleUpdatePayloadInput,
): UpdateSalePayload {
  const narration = trimOptionalText(input.narration);

  return {
    transactionDate: input.transactionDate,
    partyId: input.selectedParty?._id ?? "",
    priceLevelId: input.selectedPriceLevel?._id ?? null,
    items: input.items.map(buildSaleUpdateItemPayload),
    additionalCharges: input.additionalCharges.map((charge) => ({
      additionalChargeId: charge.additionalChargeId ?? "",
      chargeMasterId: charge.additionalChargeId ?? "",
      action: charge.action,
      value: Number(charge.value),
    })),
    despatchDetails: buildDespatchDetails(input.despatchDetails),
    ...(narration ? { narration } : {}),
    ...(input.saleType === "van_sale"
      ? { sale_type: "van_sale" as const, godownId: input.documentGodownId ?? "" }
      : {}),
  };
}

export function getSaleDraftValidationError(
  companyId: string,
  draft: SaleDraft,
  requiresSeries = true,
): string | null {
  if (!companyId) return "Select a company first";
  if (requiresSeries && !draft.selectedSeries)
    return "Select a sale voucher series";
  if (!draft.transactionDate) return "Select a transaction date";
  if (!draft.selectedParty) return "Select a customer";
  if (draft.items.length === 0) return "Add at least one product";
  if (draft.saleType === "van_sale" && !draft.documentGodownId) {
    return "Select the Van Godown";
  }

  for (const item of draft.items) {
    if (
      !item.itemId ||
      !item.godownId ||
      !item.godownStockRowId ||
      !item.selectedUnit
    ) {
      return "Every sale item needs a product and stock location";
    }
    if (
      draft.saleType === "van_sale" &&
      item.godownId !== draft.documentGodownId
    ) {
      return "Every Van Sale item must use the selected Van Godown";
    }
    if (
      !Number.isFinite(item.actualQty) ||
      !Number.isFinite(item.billedQty) ||
      item.actualQty <= 0 ||
      item.billedQty <= 0
    ) {
      return "Sale item quantities must be greater than 0";
    }
    if (!Number.isFinite(item.rate)) {
      return "Every sale item needs a valid rate";
    }
  }

  if (
    draft.additionalCharges.some(
      (charge) =>
        !charge.additionalChargeId ||
        !Number.isFinite(Number(charge.value)),
    )
  ) {
    return "Additional charges must have a valid master and value";
  }

  return null;
}

export const saleService = {
  async createSale(
    payload: CreateSalePayload,
    companyId: string,
  ): Promise<CreateSaleResponse> {
    // The route middleware resolves company access from this header. Keep it
    // outside the body because the Sale controller owns its persisted company ID.
    const response = await api.post<CreateSaleResponse>("/api/sales", payload, {
      headers: { "X-Company-Id": companyId },
    });
    return response.data;
  },

  async getSaleById(saleId: string, companyId: string): Promise<SaleDetail> {
    const response = await api.get<GetSaleDetailResponse>(
      `/api/sales/${saleId}`,
      {
        // Company access middleware resolves the active company from this
        // existing request convention, as it does for Sale Orders.
        params: { cmpId: companyId },
      },
    );
    return response.data.data.sale;
  },

  async updateSale(
    saleId: string,
    payload: UpdateSalePayload,
    companyId: string,
  ): Promise<UpdateSaleResponse> {
    const response = await api.put<UpdateSaleResponse>(
      `/api/sales/${saleId}`,
      payload,
      { headers: { "X-Company-Id": companyId } },
    );
    return response.data;
  },

  async cancelSale(
    saleId: string,
    companyId: string,
  ): Promise<CancelSaleResponse> {
    const response = await api.put<CancelSaleResponse>(
      `/api/sales/${saleId}/cancel`,
      {},
      {
        headers: { "X-Company-Id": companyId },
      },
    );
    return response.data;
  },

  async getSaleAudit(saleId: string, companyId: string): Promise<SaleAuditResponse> {
    const response = await api.get<SaleAuditResponse>(`/api/sales/${saleId}/audit`, {
      headers: { "X-Company-Id": companyId },
    });
    return response.data;
  },

  async getSalesForAudit(
    companyId: string,
    page: number,
  ): Promise<SaleAuditListResponse> {
    // Sales already publish read-only timeline rows through the shared voucher API.
    const response = await api.get<{ data?: SaleAuditListResponse }>("/api/vouchers", {
      params: {
        cmpId: companyId,
        voucherType: "sale",
        page,
        limit: 30,
      },
    });
    return response.data.data ?? { page, hasMore: false, vouchers: [] };
  },

  async resetSaleTestData({
    cmpId,
    dryRun = false,
  }: ResetSaleTestDataInput): Promise<SaleResetResponse> {
    const response = await api.post<SaleResetResponse>("/api/dev/reset-sales", {
      cmp_id: cmpId,
      // The backend requires this exact value so reset cannot happen by accident.
      confirm: "RESET_SALE_TRANSACTIONS",
    }, {
      params: dryRun ? { dryRun: true } : undefined,
    });
    return response.data;
  },
};
