export type VoucherType = "saleOrder" | "receipt" | "sale";

// Sale and Van Sale share the backend `voucher_type: sale` but have different
// stock and voucher-series rules.
export type SaleMode = "sale" | "van_sale";

// Voucher Series has a separate Van Sale series even though both subtypes use
// the Sale voucher model after creation.
export type VoucherSeriesType = VoucherType | "vanSale";

// Backend acknowledgement metadata. A missing value is deliberately not treated
// as pending because modifying an unverified voucher could bypass Tally rules.
export type TallyRef = {
  tally_status: "pending" | "accepted";
  tally_voucher_id: string | null;
  tally_accepted_at: string | null;
};

export type SaleTaxType = "igst" | "cgst_sgst";

export type VoucherSeriesItem = {
  _id: string;
  seriesName: string;
  prefix?: string;
  suffix?: string;
  currentNumber?: number;
  widthOfNumericalPart?: number;
  isDefault?: boolean;
  currentlySelected?: boolean;
};

export type VoucherSeriesResponse = {
  voucherSeriesId?: string;
  series: VoucherSeriesItem[];
};

export type VoucherListItem = {
  _id: string;
  voucher_type: string;
  // The timeline API returns this only for Sale vouchers.
  sale_type?: SaleMode;
  date?: string;
  voucher_number?: string;
  party_name?: string | null;
  amount?: number;
  status?: string | null;
  // Daybook uses the backend's flat projection, unlike voucher detail APIs.
  tally_status?: "pending" | "accepted";
  // Present only for a locally saved voucher awaiting synchronization.
  local_reference?: string;
  is_offline_local?: boolean;
};

export type VoucherListResponse = {
  from?: string;
  to?: string;
  page: number;
  limit: number;
  hasMore: boolean;
  count?: number;
  vouchers: VoucherListItem[];
};

export type VoucherTotalsSummary = {
  date: string;
  totals: {
    saleOrder: number;
    receipt: number;
  };
};

export type DaybookVoucherType = VoucherType | "vanSale" | "all";

export type DaybookFilters = {
  from: string;
  to: string;
  voucherTypes: DaybookVoucherType[];
};

export type VoucherSeriesPayload = {
  voucherType: VoucherSeriesType;
  seriesName: string;
  prefix: string;
  suffix: string;
  widthOfNumericalPart: number;
};

export type CreateVoucherSeriesPayload = VoucherSeriesPayload & {
  currentNumber: number;
};
