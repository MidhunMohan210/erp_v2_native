import AsyncStorage from "@react-native-async-storage/async-storage";

import { checkCorrectionCustomer, checkCorrectionProducts, getUnavailableCorrectionCharges } from "@/offline/vouchers/offlineSaleOrderCorrectionValidation.service";
import { additionalChargeService } from "@/services/additionalCharge.service";
import { voucherSeriesService } from "@/services/voucherSeries.service";
import type { SaleOrderDetail } from "@/types/saleOrder";
import type { ChargeIdentity } from "@/utils/additionalCharge";

export type CorrectionIssue = {
  key: string;
  field: "customer" | "product" | "charge" | "series";
  title: string;
  instruction: string;
};

export type CorrectionIssueSnapshot = {
  requestId: string;
  verifiedAt: string;
  issues: CorrectionIssue[];
  stale?: boolean;
};

function storageKey(userId: string, companyId: string, localId: string): string {
  return `sale-order-correction-issues:v1:${userId}:${companyId}:${localId}`;
}

export function buildCorrectionIssues(input: {
  customerInvalid: boolean;
  productItems: { id: string; name: string }[];
  charges: ChargeIdentity[];
  seriesInvalid: boolean;
}): CorrectionIssue[] {
  const issues: CorrectionIssue[] = [];
  if (input.customerInvalid) issues.push({
    key: "customer", field: "customer", title: "Customer needs updating",
    instruction: "Choose an available customer.",
  });
  for (const item of input.productItems) issues.push({
    key: `product:${item.id}`, field: "product", title: item.name || "Product needs updating",
    instruction: "Remove this product or choose an available replacement.",
  });
  for (const [index, charge] of input.charges.entries()) issues.push({
    key: `charge:${charge.additionalChargeId ?? charge._id}:${index}`,
    field: "charge", title: charge.option || "Charge needs updating",
    instruction: "Remove this charge or choose an available replacement.",
  });
  if (input.seriesInvalid) issues.push({
    key: "series", field: "series", title: "Voucher series needs updating",
    instruction: "Choose an available voucher series.",
  });
  return issues;
}

export function issueFieldsDescription(issues: CorrectionIssue[]): string {
  const names = { customer: "customer", product: "products", charge: "charges", series: "voucher series" };
  return [...new Set(issues.map((issue) => names[issue.field]))].join(", ");
}

export async function readCorrectionIssueSnapshot(
  userId: string, companyId: string, localId: string, requestId: string,
): Promise<CorrectionIssueSnapshot | null> {
  const raw = await AsyncStorage.getItem(storageKey(userId, companyId, localId));
  if (!raw) return null;
  try {
    const value: CorrectionIssueSnapshot = JSON.parse(raw);
    return value.requestId === requestId && Array.isArray(value.issues) &&
      typeof value.verifiedAt === "string" ? value : null;
  } catch {
    return null;
  }
}

export async function readCorrectionIssueSnapshots(
  userId: string, companyId: string, orders: { localId: string; requestId: string }[],
): Promise<Record<string, CorrectionIssueSnapshot>> {
  const keys = orders.map((order) => storageKey(userId, companyId, order.localId));
  const rows = await AsyncStorage.multiGet(keys);
  const snapshots: Record<string, CorrectionIssueSnapshot> = {};
  for (const [index, [, raw]] of rows.entries()) {
    if (!raw) continue;
    try {
      const value: CorrectionIssueSnapshot = JSON.parse(raw);
      if (value.requestId === orders[index].requestId && Array.isArray(value.issues)) {
        snapshots[orders[index].localId] = value;
      }
    } catch {
      // A damaged optional snapshot cannot change the saved order or its history.
    }
  }
  return snapshots;
}

export async function clearCorrectionIssueSnapshot(userId: string, companyId: string, localId: string) {
  await AsyncStorage.removeItem(storageKey(userId, companyId, localId));
}

export async function markCorrectionIssueSnapshotStale(
  userId: string, companyId: string, localId: string, requestId: string,
): Promise<CorrectionIssueSnapshot | null> {
  const previous = await readCorrectionIssueSnapshot(userId, companyId, localId, requestId);
  if (!previous) return null;
  const stale = { ...previous, stale: true };
  await AsyncStorage.setItem(storageKey(userId, companyId, localId), JSON.stringify(stale));
  return stale;
}

/** Only a complete, fresh check of the saved voucher may replace verified issues. */
export async function verifySavedCorrectionIssues(
  userId: string, companyId: string, localId: string, requestId: string,
  order: SaleOrderDetail,
): Promise<CorrectionIssueSnapshot> {
  const [customer, products, series, charges] = await Promise.all([
    checkCorrectionCustomer(companyId, order.party_id ?? ""),
    checkCorrectionProducts(companyId, order.items.map((item) => ({ id: item.item_id, name: item.item_name }))),
    voucherSeriesService.getVoucherSeries({ cmp_id: companyId, voucherType: "saleOrder" }),
    additionalChargeService.getAdditionalCharges(companyId),
  ]);
  const issues = buildCorrectionIssues({
    customerInvalid: !customer.isValid,
    productItems: products.unavailableItems,
    charges: getUnavailableCorrectionCharges(
      { additionalCharges: order.additional_charges.map((charge) => ({
        ...charge, additionalChargeId: charge.additional_charge_id ?? null,
      })) }, charges,
    ),
    seriesInvalid: !series.series.some((item) => item._id === order.series_id),
  });
  const snapshot = { requestId, verifiedAt: new Date().toISOString(), issues, stale: false };
  await AsyncStorage.setItem(storageKey(userId, companyId, localId), JSON.stringify(snapshot));
  return snapshot;
}
