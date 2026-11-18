import { createSlice, PayloadAction } from "@reduxjs/toolkit";

import type { Party } from "@/types/party";
import type { PriceLevel } from "@/types/product";
import type {
  SaleOrderDespatchDetails,
  SaleOrderAdditionalCharge,
  SaleOrderAdditionalChargeTotals,
  SaleOrderItem,
  SaleOrderItemTotals,
  SaleOrderDetail,
  SaleOrderPriceSource,
} from "@/types/saleOrder";
import type { CreateSaleOrderPayload } from "@/services/saleOrder.service";
import type {
  SaleTaxType,
  VoucherSeriesItem,
  VoucherType,
} from "@/types/voucher";
import {
  repriceSaleOrderItemForPriceLevel,
} from "@/utils/saleOrder";
import {
  calculateSaleOrderChargesPreview,
  calculateSaleOrderItemsPreview,
} from "@/utils/saleOrderFinancial";

export type VoucherDraftState = {
  voucherType: VoucherType | null;
  companyId: string;
  // Create-only idempotency key. Edit screens never set or submit this value.
  requestId: string | null;
  // The exact Create body is retained so Retry never rebuilds mutable values.
  submittedPayload: CreateSaleOrderPayload | null;
  submissionRecoveryState: "submitting" | "uncertain" | "conflict" | null;
  editingVoucherId: string | null;
  transactionDate: string;
  selectedSeries: VoucherSeriesItem | null;
  selectedParty: Party | null;
  taxType: SaleTaxType;
  useFrozenChargeCess: boolean;
  despatchDetails: SaleOrderDespatchDetails;
  narration: string;
  selectedPriceLevel: PriceLevel | null;
  items: SaleOrderItem[];
  itemTotals: SaleOrderItemTotals;
  additionalCharges: SaleOrderAdditionalCharge[];
  additionalChargeTotals: SaleOrderAdditionalChargeTotals;
};

// This describes the information required to start a voucher draft.
type StartVoucherDraftPayload = {
  voucherType: VoucherType;
  companyId: string;
  transactionDate: string;
  requestId: string;
};

type SetVoucherPartyPayload = {
  party: Party;
  taxType: SaleTaxType;
};

type LoadSaleOrderForEditPayload = {
  companyId: string;
  saleOrder: SaleOrderDetail;
  requestId?: string;
  isOffline?: boolean;
};

type SetVoucherSubmissionPayload = {
  requestId: string;
  submittedPayload: CreateSaleOrderPayload;
};

const emptyDespatchDetails: SaleOrderDespatchDetails = {
  challanNo: "",
  containerNo: "",
  despatchThrough: "",
  destination: "",
  vehicleNo: "",
  orderNo: "",
  termsOfPay: "",
  termsOfDelivery: "",
};

const emptyItemTotals: SaleOrderItemTotals = {
  subTotal: 0,
  totalDiscount: 0,
  taxableAmount: 0,
  totalIgstAmount: 0,
  totalCgstAmount: 0,
  totalSgstAmount: 0,
  totalCessAmount: 0,
  totalAddlCessAmount: 0,
  totalTaxAmount: 0,
  itemTotal: 0,
};

const emptyAdditionalChargeTotals: SaleOrderAdditionalChargeTotals = {
  totalAdditionalCharge: 0,
  totalAdditionalChargeTaxAmount: 0,
  totalAdditionalChargeIgstAmount: 0,
  totalAdditionalChargeCgstAmount: 0,
  totalAdditionalChargeSgstAmount: 0,
  totalAdditionalChargeCessAmount: 0,
  totalAdditionalChargeAddlCessAmount: 0,
  totalAdditionalChargeStateCessAmount: 0,
  amountWithAdditionalCharge: 0,
  finalAmount: 0,
};

function recalculateDraftItems(state: VoucherDraftState) {
  const calculation = calculateSaleOrderItemsPreview(state.items, state.taxType);
  state.items = calculation.items;
  state.itemTotals = calculation.totals;

  const chargeCalculation = calculateSaleOrderChargesPreview(
    state.additionalCharges,
    state.taxType,
    calculation.totals.itemTotal,
    state.useFrozenChargeCess,
  );
  state.additionalCharges = chargeCalculation.charges;
  state.additionalChargeTotals = chargeCalculation.totals;
}

function draftCanBeEdited(state: VoucherDraftState): boolean {
  // A frozen create body must be retried exactly, never recalculated from form state.
  return state.editingVoucherId !== null || state.submittedPayload === null;
}

function getEditTransactionDate(value: string): string {
  // The API may return a full ISO timestamp, while the date picker uses YYYY-MM-DD.
  return value.includes("T") ? value.slice(0, 10) : value;
}

function getSavedInitialPriceSource(
  value: string | null | undefined,
): SaleOrderPriceSource {
  if (
    value === "priceLevel" ||
    value === "lsp" ||
    value === "gsp" ||
    value === "manual" ||
    value === "saved"
  ) {
    return value;
  }

  return "saved";
}

function getSavedSaleOrderItemTaxRates(taxRate: number) {
  // Sale Order rows store one total GST snapshot. Keep both possible splits so
  // changing the party can redistribute the saved rate without reading Product.
  return {
    taxRate,
    igst: taxRate,
    cgst: taxRate / 2,
    sgst: taxRate / 2,
  };
}

function getSavedAdditionalChargeTaxRates(charge: {
  igst?: number;
  cgst?: number;
  sgst?: number;
}) {
  // Charge rows may have been saved in either GST mode. Their total GST rate
  // is the snapshot; the active mode decides whether it is split or IGST.
  const igst = Number(charge.igst) || 0;
  const intraStateTaxRate =
    (Number(charge.cgst) || 0) + (Number(charge.sgst) || 0);
  // Charge masters store IGST and CGST/SGST as alternate representations of
  // one GST rate. They must not be added together when restoring a snapshot.
  const taxRate = Math.max(igst, intraStateTaxRate);

  return {
    igst: taxRate,
    cgst: taxRate / 2,
    sgst: taxRate / 2,
  };
}

const initialState: VoucherDraftState = {
  voucherType: null,
  companyId: "",
  requestId: null,
  submittedPayload: null,
  submissionRecoveryState: null,
  editingVoucherId: null,
  transactionDate: "",
  selectedSeries: null,
  selectedParty: null,
  taxType: "igst",
  useFrozenChargeCess: false,
  despatchDetails: emptyDespatchDetails,
  narration: "",
  selectedPriceLevel: null,
  items: [],
  itemTotals: emptyItemTotals,
  additionalCharges: [],
  additionalChargeTotals: emptyAdditionalChargeTotals,
};

const voucherDraftSlice = createSlice({
  name: "voucherDraft",
  initialState,
  reducers: {
    startVoucherDraft: (
      state,

      //PayloadAction is a type supplied by Redux Toolkit.
      // The value inside angle brackets tells TypeScript what action.payload contains:
      action: PayloadAction<StartVoucherDraftPayload>,
    ) => {
      const sameDraftContext =
        state.companyId === action.payload.companyId &&
        state.voucherType === action.payload.voucherType &&
        state.editingVoucherId === null;

      // Reopening the same draft keeps its values. Changing company or voucher
      // type starts a clean draft so incompatible data cannot be reused.
      if (sameDraftContext) return;

      state.voucherType = action.payload.voucherType;
      state.companyId = action.payload.companyId;
      state.requestId = action.payload.requestId;
      state.submittedPayload = null;
      state.submissionRecoveryState = null;
      state.editingVoucherId = null;
      state.transactionDate = action.payload.transactionDate;
      state.selectedSeries = null;
      state.selectedParty = null;
      state.taxType = "igst";
      state.useFrozenChargeCess = false;
      state.despatchDetails = { ...emptyDespatchDetails };
      state.narration = "";
      state.selectedPriceLevel = null;
      state.items = [];
      state.itemTotals = { ...emptyItemTotals };
      state.additionalCharges = [];
      state.additionalChargeTotals = { ...emptyAdditionalChargeTotals };
    },
    loadSaleOrderForEdit: (
      state,
      action: PayloadAction<LoadSaleOrderForEditPayload>,
    ) => {
      const { companyId, saleOrder } = action.payload;
      const taxType = saleOrder.tax_type || "igst";
      const alreadyEditingThisOrder =
        state.companyId === companyId &&
        state.voucherType === "saleOrder" &&
        state.editingVoucherId === saleOrder._id;

      // A background detail refetch must not overwrite unsaved mobile edits.
      if (alreadyEditingThisOrder) return;

      state.voucherType = "saleOrder";
      state.companyId = companyId;
      state.requestId = action.payload.requestId ?? null;
      state.submittedPayload = null;
      state.submissionRecoveryState = null;
      state.editingVoucherId = saleOrder._id;
      state.transactionDate = getEditTransactionDate(saleOrder.date);
      state.selectedSeries = {
        _id: saleOrder.series_id || "",
        seriesName: saleOrder.series_name || "",
      };
      state.selectedParty = {
        _id: saleOrder.party_id || "",
        partyName: saleOrder.party_snapshot.name,
        gstNo: saleOrder.party_snapshot.gst_no || "",
        billingAddress: saleOrder.party_snapshot.billing_address || "",
        shippingAddress: saleOrder.party_snapshot.shipping_address || "",
        mobileNumber: saleOrder.party_snapshot.mobile || "",
        state: saleOrder.party_snapshot.state || "",
      };
      state.taxType = taxType;
      state.useFrozenChargeCess = Boolean(action.payload.isOffline);
      state.despatchDetails = {
        challanNo: saleOrder.despatch_details.challan_no || "",
        containerNo: saleOrder.despatch_details.container_no || "",
        despatchThrough:
          saleOrder.despatch_details.despatch_through || "",
        destination: saleOrder.despatch_details.destination || "",
        vehicleNo: saleOrder.despatch_details.vehicle_no || "",
        orderNo: saleOrder.despatch_details.order_no || "",
        termsOfPay: saleOrder.despatch_details.terms_of_pay || "",
        termsOfDelivery:
          saleOrder.despatch_details.terms_of_delivery || "",
      };
      state.narration = saleOrder.narration ?? "";
      state.selectedPriceLevel = saleOrder.price_level_id
        ? {
            _id: saleOrder.price_level_id,
            name: saleOrder.price_level_name || "",
          }
        : null;

      // Saved snake-case document rows are converted back to the simple UI shape.
      state.items = saleOrder.items.map((item) => ({
        _id: item._id,
        id: item.item_id,
        name: item.item_name,
        hsn: item.hsn || "",
        unit: item.base_unit || item.unit || "",
        baseUnit: item.base_unit || item.unit || "",
        selectedUnit: item.selected_unit || item.base_unit || item.unit || "",
        alternateUnit: item.alternate_unit ?? null,
        baseDenominator: item.base_denominator ?? null,
        altConversion: item.alt_conversion ?? null,
        priceLevels: item.priceLevels ?? [],
        priceLevelId: item.price_level_id || null,
        rate: Number(item.rate) || 0,
        ...getSavedSaleOrderItemTaxRates(Number(item.tax_rate) || 0),
        cess: Number(item.cess_rate) || 0,
        addlCess: Number(item.addl_cess_rate) || 0,
        taxType,
        initialPriceSource: getSavedInitialPriceSource(
          item.initial_price_source,
        ),
        actualQty: Number(item.actual_qty) || 0,
        billedQty: Number(item.billed_qty) || 0,
        alternateActualQty: item.alternate_actual_qty ?? null,
        alternateBilledQty: item.alternate_billed_qty ?? null,
        taxInclusive: Boolean(item.tax_inclusive),
        discountType: item.discount_type || "amount",
        discountPercentage: Number(item.discount_percentage) || 0,
        discountAmount: Number(item.discount_amount) || 0,
        description: item.description || "",
        basePrice: Number(item.base_price) || 0,
        taxableAmount: Number(item.taxable_amount) || 0,
        igstAmount: Number(item.igst_amount) || 0,
        cgstAmount: Number(item.cgst_amount) || 0,
        sgstAmount: Number(item.sgst_amount) || 0,
        taxAmount: Number(item.tax_amount) || 0,
        cessAmount: Number(item.cess_amount) || 0,
        addlCessAmount: Number(item.addl_cess_amount) || 0,
        totalAmount: Number(item.total_amount) || 0,
      }));
      state.additionalCharges = saleOrder.additional_charges.map(
        (charge) => ({
          // Saved row `_id` and master `additional_charge_id` are different IDs.
          additionalChargeId: charge.additional_charge_id ?? null,
          _id: charge._id,
          option: charge.option,
          value: String(charge.value ?? ""),
          action:
            charge.action === "subtract" ? "subtract" : "add",
          hsn: charge.hsn || "",
          ...getSavedAdditionalChargeTaxRates(charge),
          cess: Number(charge.cess) || 0,
          addlCess: Number(charge.addl_cess) || 0,
          stateCess: Number(charge.state_cess) || 0,
          igstAmount: Number(charge.igst_amount) || 0,
          cgstAmount: Number(charge.cgst_amount) || 0,
          sgstAmount: Number(charge.sgst_amount) || 0,
          taxAmount: Number(charge.tax_amount) || 0,
          cessAmount: Number(charge.cess_amount) || 0,
          addlCessAmount: Number(charge.addl_cess_amount) || 0,
          stateCessAmount: Number(charge.state_cess_amount) || 0,
          finalValue: Number(charge.final_value) || 0,
        }),
      );
      recalculateDraftItems(state);
    },
    setVoucherDate: (state, action: PayloadAction<string>) => {
      if (!draftCanBeEdited(state)) return;
      state.transactionDate = action.payload;
    },
    setVoucherOfflineCalculation: (state, action: PayloadAction<boolean>) => {
      if (!draftCanBeEdited(state) || state.useFrozenChargeCess === action.payload) return;
      state.useFrozenChargeCess = action.payload;
      recalculateDraftItems(state);
    },
    setVoucherSeries: (
      state,
      action: PayloadAction<VoucherSeriesItem | null>,
    ) => {
      if (!draftCanBeEdited(state)) return;
      state.selectedSeries = action.payload;
    },
    setVoucherParty: (
      state,
      action: PayloadAction<SetVoucherPartyPayload>,
    ) => {
      if (!draftCanBeEdited(state)) return;
      state.selectedParty = action.payload.party;

      // A customer's state decides which GST calculation will apply to later
      // sale-order items, so the two values are confirmed together.
      state.taxType = action.payload.taxType;
      recalculateDraftItems(state);
    },
    clearVoucherParty: (state) => {
      if (!draftCanBeEdited(state)) return;
      state.selectedParty = null;
      state.taxType = "igst";
      recalculateDraftItems(state);
    },
    setVoucherDespatchDetails: (
      state,
      action: PayloadAction<SaleOrderDespatchDetails>,
    ) => {
      if (!draftCanBeEdited(state)) return;
      state.despatchDetails = action.payload;
    },
    setVoucherNarration: (state, action: PayloadAction<string>) => {
      if (!draftCanBeEdited(state)) return;
      state.narration = action.payload;
    },
    setVoucherPriceLevel: (
      state,
      action: PayloadAction<PriceLevel | null>,
    ) => {
      if (!draftCanBeEdited(state)) return;
      state.selectedPriceLevel = action.payload;
      const priceLevelId = action.payload?._id ?? "";

      // Changing a price level must re-price every existing line together.
      state.items = state.items.map((item) => {
        if (priceLevelId) {
          return repriceSaleOrderItemForPriceLevel(item, priceLevelId);
        }

        return {
          ...item,
          priceLevelId: null,
          rate: item.initialPriceSource === "priceLevel" ? 0 : item.rate,
        };
      });
      recalculateDraftItems(state);
    },
    addVoucherItem: (state, action: PayloadAction<SaleOrderItem>) => {
      if (!draftCanBeEdited(state)) return;
      const incomingItem = action.payload;
      const existingItem = state.items.find(
        (item) => item.id === incomingItem.id,
      );

      if (existingItem) {
        existingItem.actualQty += incomingItem.actualQty;
        existingItem.billedQty += incomingItem.billedQty;
      } else {
        state.items.push(incomingItem);
      }
      recalculateDraftItems(state);
    },
    updateVoucherItem: (state, action: PayloadAction<SaleOrderItem>) => {
      if (!draftCanBeEdited(state)) return;
      const index = state.items.findIndex(
        (item) => item.id === action.payload.id,
      );
      if (index === -1) return;

      if (
        action.payload.actualQty <= 0 &&
        action.payload.billedQty <= 0
      ) {
        state.items.splice(index, 1);
      } else {
        state.items[index] = action.payload;
      }
      recalculateDraftItems(state);
    },
    setVoucherItems: (state, action: PayloadAction<SaleOrderItem[]>) => {
      if (!draftCanBeEdited(state)) return;
      // The product selector commits its complete staged basket only on Continue.
      state.items = action.payload;
      recalculateDraftItems(state);
    },
    setVoucherAdditionalCharges: (
      state,
      action: PayloadAction<SaleOrderAdditionalCharge[]>,
    ) => {
      if (!draftCanBeEdited(state)) return;
      state.additionalCharges = action.payload;
      recalculateDraftItems(state);
    },
    removeVoucherItem: (state, action: PayloadAction<string>) => {
      if (!draftCanBeEdited(state)) return;
      state.items = state.items.filter((item) => item.id !== action.payload);
      recalculateDraftItems(state);
    },
    setVoucherSubmission: (
      state,
      action: PayloadAction<SetVoucherSubmissionPayload>,
    ) => {
      state.requestId = action.payload.requestId;
      state.submittedPayload = action.payload.submittedPayload;
      state.submissionRecoveryState = "submitting";
    },
    clearVoucherSubmittedPayload: (state) => {
      // A confirmed client-side rejection lets the user correct the form.
      state.submittedPayload = null;
      state.submissionRecoveryState = null;
    },
    setVoucherSubmissionRecoveryState: (
      state,
      action: PayloadAction<"submitting" | "uncertain" | "conflict">,
    ) => {
      if (!state.submittedPayload) return;
      state.submissionRecoveryState = action.payload;
    },
    resetVoucherDraft: () => initialState,
  },
});

export const {
  addVoucherItem,
  clearVoucherParty,
  loadSaleOrderForEdit,
  removeVoucherItem,
  resetVoucherDraft,
  setVoucherDate,
  setVoucherAdditionalCharges,
  setVoucherDespatchDetails,
  setVoucherNarration,
  setVoucherItems,
  setVoucherOfflineCalculation,
  setVoucherParty,
  setVoucherPriceLevel,
  setVoucherSeries,
  setVoucherSubmission,
  clearVoucherSubmittedPayload,
  setVoucherSubmissionRecoveryState,
  startVoucherDraft,
  updateVoucherItem,
} = voucherDraftSlice.actions;

export default voucherDraftSlice.reducer;
