import type { Party } from "@/types/party";
import type { PriceLevel } from "@/types/product";
import type {
  SaleOrderAdditionalCharge,
  SaleOrderAdditionalChargeTotals,
  SaleOrderDetail,
  SaleOrderDetailItem,
  SaleOrderDespatchDetails,
  SaleOrderItem,
  SaleOrderItemTotals,
} from "@/types/saleOrder";
import type { SaleMode, SaleTaxType, TallyRef, VoucherSeriesItem } from "@/types/voucher";
import type { CreateSalePayload } from "@/services/sale.service";

// Sale vouchers share one model, but Van Sales are restricted to one Godown.
export type { SaleMode } from "@/types/voucher";

// Sale lines extend the existing calculation shape with the inventory snapshot
// required by the Sale model. `id` is a unique draft-line ID; `itemId` is the
// product ID and must not be used as a unique line key.
export type SaleItem = SaleOrderItem & {
  itemId: string;
  godownId: string;
  godownName: string;
  godownStockRowId: string;
  batch: string | null;
  mfgdt: string | null;
  expdt: string | null;
  mrp: number | null;
  // Snapshot of the selected stock row; it never caps Sale quantity.
  stockBalance: number;
  warrantyCardId: string | null;
};

export type SaleDraft = {
  saleType: SaleMode;
  // Required only for a Van Sale. Normal Sales keep stock locations per item.
  documentGodownId: string | null;
  companyId: string;
  // A non-null value means this draft was loaded from an existing pending Sale.
  // It keeps edit data separate from a create draft for the same company.
  editingSaleId: string | null;
  // The backend uses this exact field name to deduplicate one logical Sale submission.
  request_id: string | null;
  // This type-only import is erased at runtime. Keeping the exact POST body
  // prevents a retry from rebuilding a changed Sale draft.
  submittedPayload: CreateSalePayload | null;
  submissionRecoveryState: "submitting" | "uncertain" | "conflict" | null;
  transactionDate: string;
  selectedSeries: VoucherSeriesItem | null;
  selectedParty: Party | null;
  taxType: SaleTaxType;
  selectedPriceLevel: PriceLevel | null;
  items: SaleItem[];
  itemTotals: SaleOrderItemTotals;
  despatchDetails: SaleOrderDespatchDetails;
  additionalCharges: SaleOrderAdditionalCharge[];
  additionalChargeTotals: SaleOrderAdditionalChargeTotals;
  narration: string;
};

/** The persisted Sale shape returned by POST /api/sales for the detail screen. */
export type SaleDetailItem = SaleOrderDetailItem & {
  godown_id: string;
  godown_name: string;
  godown_stock_row_id: string;
  batch?: string | null;
  mfgdt?: string | null;
  expdt?: string | null;
  mrp?: number | null;
  warranty_card_id?: string | null;
};

export type SaleDetail = Omit<
  SaleOrderDetail,
  "voucher_type" | "status" | "items"
> & {
  voucher_type: "sale";
  sale_type: SaleMode;
  godown_id: string | null;
  // The detail API resolves this from the persisted Van Sale Godown.
  godown_name?: string | null;
  status: "active" | "cancelled";
  tally_ref?: TallyRef | null;
  mailing_name?: string | null;
  // The Sale detail endpoint calculates this from active Receipt settlements.
  has_active_receipt_allocation?: boolean;
  items: SaleDetailItem[];
};
