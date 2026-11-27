export type ProductPriceLevel = {
  _id?: string;
  priceLevel?: string | { _id?: string };
  priceRate?: number;
  priceDisc?: number;
};

export type CreateProductPayload = {
  product_name: string;
  product_code?: string;
  base_unit: string;
  alt_unit?: string;
  base_denominator?: number;
  alt_conversion?: number;
  hsn_code: string;
  purchase_price?: number;
  purchase_cost?: number;
  item_mrp?: number;
  saleable_stock?: number;
  brand?: string;
  category?: string;
  sub_category?: string;
  batchEnabled: boolean;
  gdnEnabled: boolean;
  GodownList?: { _id?: string; godown: string; balance_stock: number; batch?: string }[];
  priceLevels?: {
    priceLevel: string;
    priceRate: number;
    priceDisc?: number;
    applicabledt?: string;
  }[];
};

// A product stock row is the exact inventory source used by a Sale line.
// `godown` can be either the older raw id or a populated godown document.
export type ProductGodownStockRow = {
  _id?: string;
  godown?: string | { _id?: string; godown?: string; name?: string };
  // Returned by Sale-ready Product APIs for display only. The `godown` ID and
  // stock-row `_id` remain the identities used when creating Sale lines.
  godown_name?: string | null;
  balance_stock?: number;
  batch?: string | null;
  mfgdt?: string | null;
  expdt?: string | null;
  mrp?: number | null;
};

export type PriceLevel = {
  _id: string;
  pricelevel?: string;
  name?: string;
};

export type ProductFilterOption = {
  id: string;
  label: string;
  categoryId?: string;
};

export type Product = {
  _id?: string;
  id?: string;
  product_master_id?: string;
  product_name?: string;
  name?: string;
  product_code?: string;
  // `unit` is kept for product records returned by older API versions.
  unit?: string;
  base_unit?: string;
  alt_unit?: string | null;
  base_denominator?: number | null;
  alt_conversion?: number | null;
  hsn_code?: string;
  hsn?: string;
  cgst?: number;
  sgst?: number;
  igst?: number;
  cess?: number;
  addl_cess?: number;
  state_cess?: number;
  purchase_price?: number;
  purchase_cost?: number;
  item_mrp?: number;
  saleable_stock?: number;
  batchEnabled?: boolean;
  gdnEnabled?: boolean;
  product_source?: "manual" | "tally" | "legacy";
  is_deleted?: boolean;
  priceLevels?: ProductPriceLevel[];
  GodownList?: ProductGodownStockRow[];
  brand?: string | { _id?: string; brand?: string; brand_id?: string };
  category?: string | { _id?: string; category?: string; category_id?: string };
  sub_category?: string | {
    _id?: string;
    subcategory?: string;
    subcategory_id?: string;
  };
};

export type ProductListResponse = {
  items: ProductSummary[];
  page: number;
  hasMore: boolean;
  total?: number;
  limit?: number;
};

// Online list rows carry display fields only. Sale receives up to two stock
// row IDs so it can distinguish one allocation from multiple allocations.
export type ProductSummary = {
  _id: string;
  product_name: string;
  product_code?: string;
  product_source?: Product["product_source"];
  brand?: Product["brand"];
  category?: Product["category"];
  base_unit?: string;
  GodownList?: { _id: string }[];
};
