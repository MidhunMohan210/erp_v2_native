import { withOfflineDatabase } from "@/offline/database/database";
import { getOfflineProduct } from "@/offline/product/productMasterRepository";
import { prepareOfflineSaleOrderAttempt } from "@/offline/vouchers/offlineSaleOrderCreate.service";
import { getOfflineSaleOrderDetail } from "@/offline/vouchers/offlineSaleOrderRead.service";
import { canEditUnattemptedOfflineSaleOrder } from "@/offline/vouchers/offlineSaleOrderEligibility";
import { assertOfflineVoucherAccess, updateUnattemptedOfflineSaleOrder } from "@/offline/vouchers/offlineVoucherRepository";
import type { UpdateOfflineSaleOrderInput } from "@/offline/vouchers/offlineVoucherRepository";
import type { VoucherDraftState } from "@/store/voucherDraftSlice";
import type { SaleOrderDetail } from "@/types/saleOrder";

type EditRow = {
  request_id: string;
  created_at: string;
  updated_at: string;
  voucher_status: string;
  sync_status: string;
  server_id: string | null;
  server_voucher_number: string | null;
};

type CreateJob = {
  id: string;
  voucher_type: string;
  operation: string;
  status: string;
  attempt_count: number;
};

export type OfflineSaleOrderEditData = {
  saleOrder: SaleOrderDetail;
  requestId: string;
  outboxId: string;
  expectedUpdatedAt: string;
  offlineCreatedAt: string;
};

/** Load sale order with all its price levels. */
export async function getOfflineSaleOrderForEdit(
  userId: string,
  companyId: string,
  localId: string,
): Promise<OfflineSaleOrderEditData> {
  const detail = await getOfflineSaleOrderDetail(userId, companyId, localId);
  return withOfflineDatabase(userId, async (database) => {
    await assertOfflineVoucherAccess(userId, companyId);
    const row = await database.getFirstAsync<EditRow>(
      `SELECT request_id, created_at, updated_at, voucher_status, sync_status, server_id, server_voucher_number
       FROM offline_vouchers WHERE local_id = ? AND user_id = ? AND company_id = ?
         AND voucher_type = 'sale_order'`,
      localId, userId, companyId,
    );
    const jobs = await database.getAllAsync<CreateJob>(
      "SELECT id, voucher_type, operation, status, attempt_count FROM sync_outbox WHERE voucher_local_id = ?",
      localId,
    );
    const job = jobs[0];
    if (!row || !canEditUnattemptedOfflineSaleOrder(row, jobs)) {
      throw new Error("This Sale Order has already entered synchronization and cannot be edited offline.");
    }
    const items = [];
    for (const item of detail.saleOrder.items) {
      let priceLevels = item.priceLevels ?? [];
      try {
        const product = await getOfflineProduct(database, companyId, item.item_id);
        priceLevels = product?.priceLevels ?? [];
      } catch {
        // An unavailable pricing record uses the existing zero-rate fallback
        // only if the user later confirms a Price Level change.
        priceLevels = [];
      }
      items.push({ ...item, priceLevels });
    }
    return {
      saleOrder: { ...detail.saleOrder, items },
      requestId: row.request_id,
      outboxId: job.id,
      expectedUpdatedAt: row.updated_at,
      offlineCreatedAt: row.created_at,
    };
  });
}

/** Checks that it belongs to the same saved order and has the original requestId.
Removes temporary item row IDs used by the Edit screen and restores the correct additional-charge IDs.
Rebuilds the backend-compatible Create payload and display snapshot using the edited values.
Packages those values with the original localId, outboxId, and expectedUpdatedAt. */
export function prepareOfflineSaleOrderEditUpdate(
  userId: string,
  companyId: string,
  draft: VoucherDraftState,
  edit: OfflineSaleOrderEditData,
): UpdateOfflineSaleOrderInput {
  if (draft.editingVoucherId !== edit.saleOrder._id || draft.requestId !== edit.requestId) {
    throw new Error("The Sale Order edit no longer matches its saved voucher.");
  }
  // Offline detail uses local display row IDs. They are not backend ObjectIds
  // and must not enter a future Create request.
  const createDraft: VoucherDraftState = {
    ...draft,
    items: draft.items.map(({ _id, ...item }) => item),
    additionalCharges: draft.additionalCharges.map((charge) => ({
      ...charge,
      _id: charge.additionalChargeId ?? charge._id,
    })),
  };
  const attempt = prepareOfflineSaleOrderAttempt(
    userId, companyId, createDraft, edit.saleOrder._id, edit.outboxId,
    edit.offlineCreatedAt,
  );
  return { ...attempt, voucherType: "sale_order", expectedUpdatedAt: edit.expectedUpdatedAt };
}

/** A failed update leaves the Redux form untouched so the same edit can retry. */
export async function saveOfflineSaleOrderEdit(
  userId: string,
  companyId: string,
  draft: VoucherDraftState,
  edit: OfflineSaleOrderEditData,
): Promise<string> {
  const input = prepareOfflineSaleOrderEditUpdate(userId, companyId, draft, edit); // prepares the data that will be written
  return updateUnattemptedOfflineSaleOrder(input);  /// edit function
}
