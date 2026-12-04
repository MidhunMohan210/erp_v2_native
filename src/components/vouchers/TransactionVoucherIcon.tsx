import {
  ClipboardList,
  FileText,
  ReceiptText,
  ShoppingBag,
  Truck,
} from "lucide-react-native";

import type { SaleMode } from "@/types/voucher";

type TransactionVoucherIconProps = {
  voucherType: string;
  saleType?: SaleMode;
  size?: number;
  color?: string;
};

/** Uses one icon mapping wherever Sale-related vouchers appear in a list. */
export function TransactionVoucherIcon({
  voucherType,
  saleType,
  size = 20,
  color = "#134074",
}: TransactionVoucherIconProps) {
  const iconProps = { color, size, strokeWidth: 2.3 };
  const normalizedVoucherType = voucherType.toLowerCase();

  if (normalizedVoucherType === "sale" && saleType === "van_sale") {
    return <Truck {...iconProps} />;
  }
  if (normalizedVoucherType === "sale") return <ShoppingBag {...iconProps} />;
  if (normalizedVoucherType === "receipt") return <ReceiptText {...iconProps} />;
  if (
    normalizedVoucherType === "saleorder" ||
    normalizedVoucherType === "sale_order"
  ) {
    return <ClipboardList {...iconProps} />;
  }

  return <FileText {...iconProps} />;
}
