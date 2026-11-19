import { withOfflineDatabase } from "@/offline/database/database";
import {
  queueOfflineVoucherCreate,
  type QueueOfflineVoucherInput,
} from "@/offline/vouchers/offlineVoucherRepository";
import { buildCreateSaleOrderPayload } from "@/services/saleOrder.service";
import type { VoucherDraftState } from "@/store/voucherDraftSlice";
import { calculateSaleOrderChargesPreview } from "@/utils/saleOrderFinancial";
import type { SQLiteDatabase } from "expo-sqlite";

export type OfflineSaleOrderAttempt = QueueOfflineVoucherInput;

function requireSelection(draft: VoucherDraftState, companyId: string): void {
  if (draft.voucherType !== "saleOrder" || draft.companyId !== companyId) {
    throw new Error("This Sale Order belongs to another company or voucher type.");
  }
  if (!draft.selectedSeries || !draft.selectedParty || !draft.transactionDate ||
      !draft.requestId || draft.items.length === 0) {
    throw new Error("Complete the Sale Order before saving it offline.");
  }
}

/** Freeze the existing backend Create body and display values once per attempt. */
export function prepareOfflineSaleOrderAttempt(
  userId: string,
  companyId: string,
  draft: VoucherDraftState,
  localId: string,
  outboxId: string,
  offlineCreatedAt = new Date().toISOString(),
): OfflineSaleOrderAttempt {
  requireSelection(draft, companyId);
  if (!userId.trim()) throw new Error("Sign in before saving a Sale Order offline.");
  const series = draft.selectedSeries;
  const party = draft.selectedParty;
  const requestId = draft.requestId;
  if (!series || !party || !requestId) {
    throw new Error("Complete the Sale Order before saving it offline.");
  }
  // Recalculate at the save boundary so the frozen payload uses the offline preview rules.
  const chargeCalculation = calculateSaleOrderChargesPreview(
    draft.additionalCharges, draft.taxType, draft.itemTotals.itemTotal, true,
  );
  const payload = buildCreateSaleOrderPayload({
    companyId,
    requestId,
    transactionDate: draft.transactionDate,
    selectedSeries: series,
    party,
    taxType: draft.taxType,
    selectedPriceLevel: draft.selectedPriceLevel,
    despatchDetails: draft.despatchDetails,
    narration: draft.narration,
    items: draft.items,
    itemTotals: draft.itemTotals,
    additionalCharges: chargeCalculation.charges,
    additionalChargeTotals: chargeCalculation.totals,
  });
  // The backend selects frozen tax calculation only for an offline Create body.
  payload.creation_source = "offline";
  payload.offline_created_at = offlineCreatedAt;
  payload.offline_voucher_id = localId;
  // The snapshot is for a future offline list/detail screen. It retains the
  // exact prices, quantities, discounts, taxes, and totals the user reviewed.
  const displaySnapshot = {
    voucherNumber: "Number Pending",
    voucherDate: draft.transactionDate,
    series: { id: series._id, name: series.seriesName },
    party: { id: party._id, name: party.partyName },
    selectedPriceLevel: draft.selectedPriceLevel,
    taxType: draft.taxType,
    items: draft.items,
    itemTotals: draft.itemTotals,
    additionalCharges: chargeCalculation.charges,
    additionalChargeTotals: chargeCalculation.totals,
    despatchDetails: draft.despatchDetails,
    narration: draft.narration,
  };
  return {
    localId, outboxId, userId, companyId, voucherType: "sale_order",
    requestId, voucherDate: draft.transactionDate,
    amount: chargeCalculation.totals.finalAmount,
    payloadJson: JSON.stringify(payload),
    displaySnapshotJson: JSON.stringify(displaySnapshot),
  };
}

async function requireMaster(
  database: SQLiteDatabase,
  sql: string,
  companyId: string,
  id: string,
  message: string,
): Promise<void> {
  const row = await database.getFirstAsync<{ found: number }>(sql, companyId, id);
  if (!row) throw new Error(message);
}

/** Recheck selected IDs against this company's SQLite masters immediately before save. */
export async function validateOfflineSaleOrderMasters(attempt: OfflineSaleOrderAttempt): Promise<void> {
  const payload = JSON.parse(attempt.payloadJson) as ReturnType<typeof buildCreateSaleOrderPayload>;
  await withOfflineDatabase(attempt.userId, async (database) => {
    await requireMaster(database,
      "SELECT 1 AS found FROM offline_voucher_series WHERE company_id = ? AND voucher_type = 'saleOrder' AND series_id = ?",
      attempt.companyId, payload.series_id, "The selected voucher series is no longer available offline.");
    await requireMaster(database,
      "SELECT 1 AS found FROM offline_party WHERE cmp_id = ? AND _id = ? AND sync_status = 'synced'",
      attempt.companyId, payload.party._id, "The selected customer is no longer available offline.");
    if (payload.selectedPriceLevel) {
      await requireMaster(database,
        "SELECT 1 AS found FROM offline_price_level WHERE company_id = ? AND price_level_id = ?",
        attempt.companyId, payload.selectedPriceLevel._id, "The selected price level is no longer available offline.");
    }
    for (const item of payload.items) {
      await requireMaster(database,
        "SELECT 1 AS found FROM offline_product WHERE company_id = ? AND product_id = ?",
        attempt.companyId, item.id, `Product ${item.name} is no longer available offline.`);
      if (item.price_level_id) {
        await requireMaster(database,
          "SELECT 1 AS found FROM offline_price_level WHERE company_id = ? AND price_level_id = ?",
          attempt.companyId, item.price_level_id, `The price level for ${item.name} is no longer available offline.`);
      }
    }
    for (const charge of payload.additionalCharges) {
      if (!charge.additionalChargeId) throw new Error("An additional charge has no offline master ID.");
      await requireMaster(database,
        "SELECT 1 AS found FROM offline_additional_charge WHERE company_id = ? AND charge_id = ?",
        attempt.companyId, charge.additionalChargeId, `Additional charge ${charge.option} is no longer available offline.`);
    }
  });
}

export async function saveOfflineSaleOrderAttempt(attempt: OfflineSaleOrderAttempt): Promise<void> {
  await validateOfflineSaleOrderMasters(attempt);
  await queueOfflineVoucherCreate(attempt);
}
