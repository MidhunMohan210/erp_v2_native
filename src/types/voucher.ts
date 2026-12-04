export type VoucherType = "saleOrder" | "receipt" | "sale";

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

export type DaybookVoucherType = VoucherType | "all";

export type DaybookFilters = {
  from: string;
  to: string;
  voucherTypes: VoucherType[];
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
