import api from "@/services/api";
import type { Party } from "@/types/party";
import type { PriceLevel } from "@/types/product";
import type {
  SaleOrderAdditionalCharge,
  SaleOrderAdditionalChargeTotals,
  SaleOrderDespatchDetails,
  SaleOrderItem,
  SaleOrderItemTotals,
  SaleOrderDetail,
} from "@/types/saleOrder";
import type {
  SaleTaxType,
  VoucherSeriesItem,
} from "@/types/voucher";

type BuildCreateSaleOrderPayloadInput = {
  companyId: string;
  // Omitted by Sale Order Edit, which reuses this mapper for its PUT payload.
  requestId?: string;
  transactionDate: string;
  selectedSeries: VoucherSeriesItem;
  party: Party;
  taxType: SaleTaxType;
  selectedPriceLevel: PriceLevel | null;
  despatchDetails: SaleOrderDespatchDetails;
  narration: string;
  items: SaleOrderItem[];
  itemTotals: SaleOrderItemTotals;
  additionalCharges: SaleOrderAdditionalCharge[];
  additionalChargeTotals: SaleOrderAdditionalChargeTotals;
};

type CreateSaleOrderItemPayload = {
  _id?: string;
  id: string;
  name: string;
  hsn: string;
  base_unit: string;
  selected_unit: string;
  alternate_unit: string | null;
  base_denominator: number | null;
  alt_conversion: number | null;
  alternate_actual_qty: number | null;
  alternate_billed_qty: number | null;
  rate: number;
  billedQty: number;
  actualQty: number;
  taxRate: number;
  cgst: number;
  sgst: number;
  igst: number;
  cessRate: number;
  addlCessRate: number;
  taxType: SaleTaxType;
  basePrice: number;
  discountType: "percentage" | "amount";
  discountPercentage: number;
  discountAmount: number;
  taxableAmount: number;
  igstAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  taxAmount: number;
  cessAmount: number;
  addlCessAmount: number;
  totalAmount: number;
  price_level_id: string | null;
  initial_price_source: SaleOrderItem["initialPriceSource"] | null;
  taxInclusive: boolean;
  description: string;
};

function getAlternateQuantity(
  baseQuantity: number,
  baseDenominator: number | null,
  altConversion: number | null,
): number | null {
  if (baseDenominator == null || altConversion == null) return null;
  if (baseDenominator <= 0 || altConversion <= 0) return null;

  return (baseQuantity * altConversion) / baseDenominator;
}

function buildSaleOrderItemPayload(item: SaleOrderItem): CreateSaleOrderItemPayload {
  const baseUnit = item.baseUnit || item.unit;
  const hasAlternateUnit = Boolean(
    item.alternateUnit &&
      item.baseDenominator != null &&
      item.baseDenominator > 0 &&
      item.altConversion != null &&
      item.altConversion > 0,
  );
  const baseDenominator = hasAlternateUnit ? item.baseDenominator : null;
  const altConversion = hasAlternateUnit ? item.altConversion : null;

  return {
    _id: item._id,
    id: item.id,
    name: item.name,
    hsn: item.hsn,
    base_unit: baseUnit,
    selected_unit: baseUnit,
    alternate_unit: hasAlternateUnit ? item.alternateUnit : null,
    base_denominator: baseDenominator,
    alt_conversion: altConversion,
    alternate_actual_qty: hasAlternateUnit
      ? getAlternateQuantity(item.actualQty, baseDenominator, altConversion)
      : null,
    alternate_billed_qty: hasAlternateUnit
      ? getAlternateQuantity(item.billedQty, baseDenominator, altConversion)
      : null,
    rate: item.rate,
    billedQty: item.billedQty,
    actualQty: item.actualQty,
    taxRate: item.taxRate,
    cgst: item.cgst,
    sgst: item.sgst,
    igst: item.igst,
    cessRate: item.cess,
    addlCessRate: item.addlCess,
    taxType: item.taxType,
    basePrice: item.basePrice,
    discountType: item.discountType,
    discountPercentage: item.discountPercentage,
    discountAmount: item.discountAmount,
    taxableAmount: item.taxableAmount,
    igstAmount: item.igstAmount,
    cgstAmount: item.cgstAmount,
    sgstAmount: item.sgstAmount,
    taxAmount: item.taxAmount,
    cessAmount: item.cessAmount,
    addlCessAmount: item.addlCessAmount,
    totalAmount: item.totalAmount,
    price_level_id: item.priceLevelId ?? null,
    initial_price_source: item.initialPriceSource ?? null,
    taxInclusive: item.taxInclusive,
    description: item.description,
  };
}

type CreateSaleOrderAdditionalChargePayload = {
  additionalChargeId: string | null;
  _id: string;
  option: string;
  value: number;
  action: "add" | "subtract";
  igst: number;
  cgst: number;
  sgst: number;
  cess: number;
  addl_cess: number;
  state_cess: number;
  igstAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  taxAmount: number;
  cessAmount: number;
  addlCessAmount: number;
  stateCessAmount: number;
  hsn: string;
  finalValue: number;
};

export type CreateSaleOrderPayload = {
  request_id?: string;
  creation_source?: "online" | "offline";
  offline_created_at?: string;
  offline_voucher_id?: string;
  cmp_id: string;
  cmpId: string;
  transactionDate: string;
  taxType: SaleTaxType;
  tax_type: SaleTaxType;
  selectedSeries: {
    _id: string;
    seriesName: string;
  };
  series_id: string;
  party: Party;
  selectedPriceLevel: {
    _id: string;
    name: string;
  } | null;
  despatchDetails: SaleOrderDespatchDetails;
  narration?: string;
  items: CreateSaleOrderItemPayload[];
  additionalCharges: CreateSaleOrderAdditionalChargePayload[];
  subTotal: number;
  totalDiscount: number;
  taxableAmount: number;
  total_igst_amt: number;
  total_cgst_amt: number;
  total_sgst_amt: number;
  total_cess_amt: number;
  total_addl_cess_amt: number;
  totalTaxAmount: number;
  total_tax_amount: number;
  item_total: number;
  totalAdditionalCharge: number;
  totalAdditionalChargeTaxAmount: number;
  total_additional_charge_tax_amount: number;
  totalAdditionalChargeIgstAmt: number;
  total_additional_charge_igst_amt: number;
  totalAdditionalChargeCgstAmt: number;
  total_additional_charge_cgst_amt: number;
  totalAdditionalChargeSgstAmt: number;
  total_additional_charge_sgst_amt: number;
  totalAdditionalChargeCessAmt: number;
  total_additional_charge_cess_amt: number;
  totalAdditionalChargeAddlCessAmt: number;
  total_additional_charge_addl_cess_amt: number;
  totalAdditionalChargeStateCessAmt: number;
  total_additional_charge_state_cess_amt: number;
  amountWithAdditionalCharge: number;
  finalAmount: number;
};

export type CreatedSaleOrder = {
  _id: string;
  voucher_number?: string;
  request_id?: string;
  cmp_id?: string;
  creation_source?: "online" | "offline";
  offline_created_at?: string | null;
  synced_at?: string | null;
  offline_voucher_id?: string | null;
};

export type CreateSaleOrderResponse = {
  success: boolean;
  idempotent_replay?: boolean;
  message?: string;
  data?: {
    saleOrder?: CreatedSaleOrder;
  };
};

export type VerifySaleOrderResponse = {
  success: boolean;
  data?: {
    outcome: "matched" | "not_found" | "conflicting" | "unverifiable";
    exists: boolean;
    transaction_type: string;
    reason?: string;
    request_may_be_in_flight?: boolean;
    request_id?: string;
    offline_voucher_id?: string | null;
    id?: string;
    voucher_number?: string;
    creation_source?: "online" | "offline";
    offline_created_at?: string | null;
    synced_at?: string | null;
  };
};

export type UpdateSaleOrderResponse = {
  success: boolean;
  message?: string;
  data?: {
    saleOrder?: SaleOrderDetail;
  };
};

export type CancelSaleOrderPayload = {
  cmp_id: string;
};

export type CancelSaleOrderResponse = {
  success: boolean;
  message?: string;
  data?: {
    saleOrder?: SaleOrderDetail;
  };
};

export function buildCreateSaleOrderPayload({
  companyId,
  requestId,
  transactionDate,
  selectedSeries,
  party,
  taxType,
  selectedPriceLevel,
  despatchDetails,
  narration,
  items,
  itemTotals,
  additionalCharges,
  additionalChargeTotals,
}: BuildCreateSaleOrderPayloadInput): CreateSaleOrderPayload {
  return {
    ...(requestId ? { request_id: requestId } : {}),
    cmp_id: companyId,
    cmpId: companyId,
    transactionDate,
    taxType,
    tax_type: taxType,
    // This is only the series identity. The backend issues the final number.
    selectedSeries: {
      _id: selectedSeries._id,
      seriesName: selectedSeries.seriesName,
    },
    series_id: selectedSeries._id,
    party,
    selectedPriceLevel: selectedPriceLevel
      ? {
          _id: selectedPriceLevel._id,
          name:
            selectedPriceLevel.pricelevel ||
            selectedPriceLevel.name ||
            "",
        }
      : null,
    despatchDetails,
    narration,
    items: items.map(buildSaleOrderItemPayload),
    additionalCharges: additionalCharges.map((charge) => ({
      additionalChargeId: charge.additionalChargeId,
      _id: charge._id,
      option: charge.option,
      value: Number(charge.value) || 0,
      action: charge.action,
      igst: charge.igst,
      cgst: charge.cgst,
      sgst: charge.sgst,
      cess: charge.cess,
      addl_cess: charge.addlCess,
      state_cess: charge.stateCess,
      igstAmount: charge.igstAmount,
      cgstAmount: charge.cgstAmount,
      sgstAmount: charge.sgstAmount,
      taxAmount: charge.taxAmount,
      cessAmount: charge.cessAmount,
      addlCessAmount: charge.addlCessAmount,
      stateCessAmount: charge.stateCessAmount,
      hsn: charge.hsn,
      finalValue: charge.finalValue,
    })),
    subTotal: itemTotals.subTotal,
    totalDiscount: itemTotals.totalDiscount,
    taxableAmount: itemTotals.taxableAmount,
    total_igst_amt: itemTotals.totalIgstAmount,
    total_cgst_amt: itemTotals.totalCgstAmount,
    total_sgst_amt: itemTotals.totalSgstAmount,
    total_cess_amt: itemTotals.totalCessAmount,
    total_addl_cess_amt: itemTotals.totalAddlCessAmount,
    totalTaxAmount: itemTotals.totalTaxAmount,
    total_tax_amount: itemTotals.totalTaxAmount,
    item_total: itemTotals.itemTotal,
    totalAdditionalCharge:
      additionalChargeTotals.totalAdditionalCharge,
    totalAdditionalChargeTaxAmount:
      additionalChargeTotals.totalAdditionalChargeTaxAmount,
    total_additional_charge_tax_amount:
      additionalChargeTotals.totalAdditionalChargeTaxAmount,
    totalAdditionalChargeIgstAmt:
      additionalChargeTotals.totalAdditionalChargeIgstAmount,
    total_additional_charge_igst_amt:
      additionalChargeTotals.totalAdditionalChargeIgstAmount,
    totalAdditionalChargeCgstAmt:
      additionalChargeTotals.totalAdditionalChargeCgstAmount,
    total_additional_charge_cgst_amt:
      additionalChargeTotals.totalAdditionalChargeCgstAmount,
    totalAdditionalChargeSgstAmt:
      additionalChargeTotals.totalAdditionalChargeSgstAmount,
    total_additional_charge_sgst_amt:
      additionalChargeTotals.totalAdditionalChargeSgstAmount,
    totalAdditionalChargeCessAmt:
      additionalChargeTotals.totalAdditionalChargeCessAmount,
    total_additional_charge_cess_amt:
      additionalChargeTotals.totalAdditionalChargeCessAmount,
    totalAdditionalChargeAddlCessAmt:
      additionalChargeTotals.totalAdditionalChargeAddlCessAmount,
    total_additional_charge_addl_cess_amt:
      additionalChargeTotals.totalAdditionalChargeAddlCessAmount,
    totalAdditionalChargeStateCessAmt:
      additionalChargeTotals.totalAdditionalChargeStateCessAmount,
    total_additional_charge_state_cess_amt:
      additionalChargeTotals.totalAdditionalChargeStateCessAmount,
    amountWithAdditionalCharge:
      additionalChargeTotals.amountWithAdditionalCharge,
    finalAmount: additionalChargeTotals.finalAmount,
  };
}

export const saleOrderService = {
  async verifySaleOrderForSync(
    requestId: string,
    payload: CreateSaleOrderPayload,
  ): Promise<{ status: number; body: VerifySaleOrderResponse }> {
    const response = await api.post<VerifySaleOrderResponse>(
      "/api/sale-orders/reconcile",
      { cmp_id: payload.cmp_id, request_id: requestId,
        ...(payload.offline_voucher_id ? { offline_voucher_id: payload.offline_voucher_id } : {}),
        payload },
    );
    return { status: response.status, body: response.data };
  },

  async createSaleOrderForSync(
    payload: CreateSaleOrderPayload,
  ): Promise<{ status: number; body: CreateSaleOrderResponse }> {
    const response = await api.post<CreateSaleOrderResponse>("/api/sale-orders", payload);
    return { status: response.status, body: response.data };
  },

  async createSaleOrder(
    payload: CreateSaleOrderPayload,
  ): Promise<CreateSaleOrderResponse> {
    const response = await api.post<CreateSaleOrderResponse>(
      "/api/sale-orders",
      payload,
    );
    return response.data;
  },

  async getSaleOrderById(
    saleOrderId: string,
    cmpId: string,
  ): Promise<SaleOrderDetail> {
    const response = await api.get<{
      success: boolean;
      data: { saleOrder: SaleOrderDetail };
    }>(`/api/sale-orders/${saleOrderId}`, {
      params: { cmpId },
    });

    return response.data.data.saleOrder;
  },

  async updateSaleOrder(
    saleOrderId: string,
    payload: CreateSaleOrderPayload,
  ): Promise<UpdateSaleOrderResponse> {
    const response = await api.put<UpdateSaleOrderResponse>(
      `/api/sale-orders/${saleOrderId}`,
      payload,
    );
    return response.data;
  },

  async cancelSaleOrder(
    saleOrderId: string,
    payload: CancelSaleOrderPayload,
  ): Promise<CancelSaleOrderResponse> {
    // Cancellation preserves the voucher and changes only its server status.
    const response = await api.put<CancelSaleOrderResponse>(
      `/api/sale-orders/${saleOrderId}/cancel`,
      payload,
    );
    return response.data;
  },
};
