import type {
  DaybookVoucherType,
  SaleMode,
  SaleTaxType,
  VoucherSeriesType,
  VoucherType,
} from "@/types/voucher";

// Daybook uses these values for its filter and its "all types" request.
// They match the voucher_type values returned by the backend timeline API.
export const DAYBOOK_VOUCHER_TYPES: DaybookVoucherType[] = [
  "saleOrder",
  "sale",
  "vanSale",
  "receipt",
];

export function formatVoucherDate(date: Date): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");

  return `${year}-${month}-${day}`;
}

export function getTodayDateString(): string {
  return formatVoucherDate(new Date());
}

export function parseVoucherDate(value: string): Date {
  const [yearText, monthText, dayText] = value.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const parsedDate = new Date(year, month - 1, day);

  // Date automatically rolls invalid values forward, so compare every part.
  const isValidDate =
    yearText?.length === 4 &&
    monthText?.length === 2 &&
    dayText?.length === 2 &&
    parsedDate.getFullYear() === year &&
    parsedDate.getMonth() === month - 1 &&
    parsedDate.getDate() === day;

  return isValidDate ? parsedDate : new Date();
}

export function resolveSaleTaxType(
  companyState?: string,
  partyState?: string,
): SaleTaxType {
  
  // A missing state cannot safely be treated as an intra-state transaction.
  const normalizedCompanyState = companyState?.trim().toLowerCase();
  const normalizedPartyState = partyState?.trim().toLowerCase();
  if (!normalizedCompanyState || !normalizedPartyState) return "igst";
  return normalizedCompanyState === normalizedPartyState
    ? "cgst_sgst"
    : "igst";
}

export function getVoucherTypeLabel(voucherType: VoucherSeriesType): string {
  switch (voucherType) {
    case "saleOrder":
      return "Sale Order";
    case "receipt":
      return "Receipt";
    case "sale":
      return "Sale";
    case "vanSale":
      return "Van Sale";
      
    default:
      return voucherType;
  }
}

export function getTimelineVoucherLabel(
  voucherType: string,
  saleType?: SaleMode,
): string {
  if (voucherType === "sale" && saleType === "van_sale") {
    return "Van Sale";
  }

  return getVoucherTypeLabel(voucherType as VoucherType);
}
