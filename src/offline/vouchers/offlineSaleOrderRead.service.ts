import { withOfflineDatabase } from "@/offline/database/database";
import { assertOfflineVoucherAccess, assertOnlineSaleOrderSyncAccess, getSaleOrderManualReviewReason } from "@/offline/vouchers/offlineVoucherRepository";
import type { SaleOrderSyncErrorEvent, SaleOrderSyncEventType } from "@/offline/vouchers/offlineVoucherRepository";
import { canEditUnattemptedOfflineSaleOrder } from "@/offline/vouchers/offlineSaleOrderEligibility";
import type { OfflineCreateJobState } from "@/offline/vouchers/offlineSaleOrderEligibility";
import {
  canCorrectStoredSaleOrderError,
  storedSaleOrderErrorMessage,
} from "@/offline/vouchers/saleOrderSyncErrorClassification";
import type { CreateSaleOrderPayload } from "@/services/saleOrder.service";
import type { SaleOrderDetail, SaleOrderItem } from "@/types/saleOrder";
import type { VoucherListItem, VoucherListResponse } from "@/types/voucher";

type OfflineListRow = {
  local_id: string;
  voucher_date: string;
  amount: number;
  display_snapshot_json: string;
  voucher_status: string;
  sync_status: string;
  server_voucher_number: string | null;
};

type OfflineDetailRow = OfflineListRow & {
  company_id: string;
  request_id: string;
  payload_json: string;
  updated_at: string;
  sync_status: string;
  server_id: string | null;
  server_voucher_number: string | null;
};

type DisplaySnapshot = {
  party?: { name?: string };
  series?: { name?: string };
  items?: SaleOrderItem[];
};

export type OfflineSaleOrderDetail = {
  saleOrder: SaleOrderDetail;
  localReference: string;
  syncStatus: string;
  canEdit: boolean;
  canCorrect: boolean;
  canCancel: boolean;
  requestId: string;
  outboxId: string | null;
  updatedAt: string;
  failureReason: string | null;
  manualReviewReason: string | null;
  syncEvents: SaleOrderSyncErrorEvent[];
};

export function getOfflineLocalReference(localId: string): string {
  return `Local ${localId.slice(0, 8).toUpperCase()}`;
}

function parseSnapshot(json: string): DisplaySnapshot {
  try {
    const value: unknown = JSON.parse(json);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return value as DisplaySnapshot;
    }
  } catch {
    // A damaged row must not be displayed as another voucher.
  }
  throw new Error("The saved Sale Order snapshot is invalid.");
}

export function getOfflineSaleOrderSyncLabel(syncStatus: string, voucherStatus: string): string {
  if (voucherStatus === "cancelled") return "cancelled";
  if (syncStatus === "synced") return "Synced";
  if (syncStatus === "manual_review") return "Needs Attention";
  if (syncStatus === "failed") return "Failed";
  if (syncStatus === "syncing" || syncStatus === "uncertain") return "Uncertain";
  return "Pending Sync";
}

function mapListRow(row: OfflineListRow): VoucherListItem {
  const snapshot = parseSnapshot(row.display_snapshot_json);
  return {
    _id: row.local_id,
    voucher_type: "saleOrder",
    date: row.voucher_date,
    voucher_number: row.sync_status === "synced" && row.server_voucher_number
      ? row.server_voucher_number : "Number Pending",
    local_reference: getOfflineLocalReference(row.local_id),
    is_offline_local: true,
    party_name: snapshot.party?.name ?? "Customer",
    amount: row.amount,
    status: getOfflineSaleOrderSyncLabel(row.sync_status, row.voucher_status),
  };
}

/** Read only locally created Sale Orders for this user and company. */
export async function listOfflineSaleOrders(
  userId: string,
  companyId: string,
  from: string,
  to: string,
  page = 1,
  limit = 20,
): Promise<VoucherListResponse> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) ||
      from > to || !Number.isInteger(page) || page < 1 ||
      !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("A valid date range and page are required.");
  }
  return withOfflineDatabase(userId, async (database) => {
    await assertOfflineVoucherAccess(userId, companyId);
    const filter = `user_id = ? AND company_id = ? AND voucher_type = 'sale_order'
      AND voucher_date >= ? AND voucher_date <= ?`;
    const countRow = await database.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM offline_vouchers WHERE ${filter}`,
      userId, companyId, from, to,
    );
    const count = Number(countRow?.count ?? 0);
    const rows = await database.getAllAsync<OfflineListRow>(
      `SELECT local_id, voucher_date, amount, display_snapshot_json, voucher_status,
         sync_status, server_voucher_number
       FROM offline_vouchers WHERE ${filter}
       ORDER BY voucher_date DESC, created_at DESC, local_id DESC
       LIMIT ? OFFSET ?`,
      userId, companyId, from, to, limit, (page - 1) * limit,
    );
    return {
      from, to, page, limit, count,
      hasMore: page * limit < count,
      vouchers: rows.map(mapListRow),
    };
  });
}

/** Convert the frozen Create request to the fields used by the existing detail UI. */
export async function getOfflineSaleOrderDetail(
  userId: string,
  companyId: string,
  localId: string,
  allowOnlineCorrection = false,
): Promise<OfflineSaleOrderDetail> {
  if (!localId.trim()) throw new Error("A local Sale Order ID is required.");
  return withOfflineDatabase(userId, async (database) => {
    if (allowOnlineCorrection) await assertOnlineSaleOrderSyncAccess(userId, companyId);
    else await assertOfflineVoucherAccess(userId, companyId);
    const row = await database.getFirstAsync<OfflineDetailRow>(
      `SELECT local_id, company_id, request_id, voucher_date, amount,
        payload_json, display_snapshot_json, voucher_status, updated_at,
        sync_status, server_id, server_voucher_number
       FROM offline_vouchers
       WHERE local_id = ? AND user_id = ? AND company_id = ? AND voucher_type = 'sale_order'`,
      localId, userId, companyId,
    );
    if (!row) throw new Error("This offline Sale Order is unavailable for this company.");
    const jobs = await database.getAllAsync<OfflineCreateJobState & { error_details: string | null }>(
      "SELECT id, voucher_type, operation, status, attempt_count, error_details FROM sync_outbox WHERE voucher_local_id = ?",
      localId,
    );
    const eventRows = await database.getAllAsync<{
      event_id: string; voucher_local_id: string; revision_id: string | null;
      attempt_id: string | null; event_type: string; error_code: string | null;
      error_category: SaleOrderSyncErrorEvent["category"];
      submission_outcome: SaleOrderSyncErrorEvent["submissionOutcome"];
      safe_message: string; created_at: string;
    }>(
      `SELECT e.event_id, e.voucher_local_id, e.revision_id, e.attempt_id,
         e.event_type, e.error_code, e.error_category, e.submission_outcome,
         e.safe_message, e.created_at
       FROM offline_sync_error_events e
       JOIN offline_vouchers v ON v.local_id = e.voucher_local_id
         AND v.voucher_type = e.voucher_type
       WHERE e.voucher_local_id = ? AND v.user_id = ? AND v.company_id = ?
       ORDER BY e.created_at DESC, e.rowid DESC`,
      localId, userId, companyId,
    );
    const syncEvents: SaleOrderSyncErrorEvent[] = eventRows.map((event) => ({
      eventId: event.event_id,
      localId: event.voucher_local_id,
      revisionId: event.revision_id,
      attemptId: event.attempt_id,
      eventType: event.event_type as SaleOrderSyncEventType,
      errorCode: event.error_code,
      category: event.error_category,
      submissionOutcome: event.submission_outcome,
      message: event.safe_message,
      createdAt: event.created_at,
    }));
    const canEdit = canEditUnattemptedOfflineSaleOrder(row, jobs);
    let payload: CreateSaleOrderPayload;
    try {
      payload = JSON.parse(row.payload_json) as CreateSaleOrderPayload;
    } catch {
      throw new Error("The saved Sale Order payload is invalid.");
    }
    const snapshot = parseSnapshot(row.display_snapshot_json);
    if (payload.request_id !== row.request_id || payload.cmp_id !== companyId ||
        !Array.isArray(payload.items) || !Array.isArray(payload.additionalCharges)) {
      throw new Error("The saved Sale Order identity or contents are invalid.");
    }
    const party = payload.party;
    const despatch = payload.despatchDetails;
    const saleOrder: SaleOrderDetail = {
      _id: row.local_id,
      cmp_id: row.company_id,
      series_id: payload.series_id,
      series_name: snapshot.series?.name ?? payload.selectedSeries.seriesName,
      party_id: party._id,
      price_level_id: payload.selectedPriceLevel?._id ?? null,
      price_level_name: payload.selectedPriceLevel?.name ?? null,
      voucher_type: "saleOrder",
      voucher_number: row.sync_status === "synced" && row.server_voucher_number
        ? row.server_voucher_number : "Number Pending",
      date: row.voucher_date,
      status: row.voucher_status === "cancelled" ? "cancelled" : "open",
      tax_type: payload.tax_type,
      party_snapshot: {
        name: snapshot.party?.name ?? party.partyName ?? "Customer",
        mobile: party.mobileNumber ?? null,
        gst_no: party.gstNo ?? null,
        billing_address: party.billingAddress ?? null,
        shipping_address: party.shippingAddress ?? null,
        state: party.state ?? null,
      },
      items: payload.items.map((item, index) => ({
        _id: `${row.local_id}-${index}`,
        item_id: item.id,
        item_name: snapshot.items?.[index]?.name ?? item.name,
        hsn: item.hsn,
        unit: item.base_unit,
        base_unit: item.base_unit,
        selected_unit: item.selected_unit,
        alternate_unit: item.alternate_unit,
        base_denominator: item.base_denominator,
        alt_conversion: item.alt_conversion,
        actual_qty: item.actualQty,
        billed_qty: item.billedQty,
        alternate_actual_qty: item.alternate_actual_qty,
        alternate_billed_qty: item.alternate_billed_qty,
        rate: item.rate,
        tax_rate: item.taxRate,
        cess_rate: item.cessRate,
        addl_cess_rate: item.addlCessRate,
        tax_inclusive: item.taxInclusive,
        discount_type: item.discountType,
        discount_percentage: item.discountPercentage,
        discount_amount: item.discountAmount,
        base_price: item.basePrice,
        taxable_amount: item.taxableAmount,
        igst_amount: item.igstAmount,
        cgst_amount: item.cgstAmount,
        sgst_amount: item.sgstAmount,
        tax_amount: item.taxAmount,
        cess_amount: item.cessAmount,
        addl_cess_amount: item.addlCessAmount,
        total_amount: item.totalAmount,
        price_level_id: item.price_level_id,
        initial_price_source: item.initial_price_source,
        description: item.description,
      })),
      additional_charges: payload.additionalCharges.map((charge, index) => ({
        _id: `${row.local_id}-charge-${index}`,
        additional_charge_id: charge.additionalChargeId,
        option: charge.option,
        value: charge.value,
        action: charge.action,
        igst: charge.igst,
        cgst: charge.cgst,
        sgst: charge.sgst,
        cess: charge.cess,
        addl_cess: charge.addl_cess,
        state_cess: charge.state_cess,
        hsn: charge.hsn,
        igst_amount: charge.igstAmount,
        cgst_amount: charge.cgstAmount,
        sgst_amount: charge.sgstAmount,
        tax_amount: charge.taxAmount,
        cess_amount: charge.cessAmount,
        addl_cess_amount: charge.addlCessAmount,
        state_cess_amount: charge.stateCessAmount,
        final_value: charge.finalValue,
      })),
      despatch_details: {
        challan_no: despatch.challanNo,
        container_no: despatch.containerNo,
        despatch_through: despatch.despatchThrough,
        destination: despatch.destination,
        vehicle_no: despatch.vehicleNo,
        order_no: despatch.orderNo,
        terms_of_pay: despatch.termsOfPay,
        terms_of_delivery: despatch.termsOfDelivery,
      },
      narration: payload.narration ?? null,
      totals: {
        sub_total: payload.subTotal,
        total_discount: payload.totalDiscount,
        taxable_amount: payload.taxableAmount,
        total_tax_amount: payload.totalTaxAmount,
        total_igst_amt: payload.total_igst_amt,
        total_cgst_amt: payload.total_cgst_amt,
        total_sgst_amt: payload.total_sgst_amt,
        total_cess_amt: payload.total_cess_amt,
        total_addl_cess_amt: payload.total_addl_cess_amt,
        item_total: payload.item_total,
        total_additional_charge: payload.totalAdditionalCharge,
        total_additional_charge_tax_amount: payload.totalAdditionalChargeTaxAmount,
        total_additional_charge_igst_amt: payload.totalAdditionalChargeIgstAmt,
        total_additional_charge_cgst_amt: payload.totalAdditionalChargeCgstAmt,
        total_additional_charge_sgst_amt: payload.totalAdditionalChargeSgstAmt,
        total_additional_charge_cess_amt: payload.totalAdditionalChargeCessAmt,
        total_additional_charge_addl_cess_amt: payload.totalAdditionalChargeAddlCessAmt,
        total_additional_charge_state_cess_amt: payload.totalAdditionalChargeStateCessAmt,
        amount_with_additional_charge: payload.amountWithAdditionalCharge,
        round_off: 0,
        final_amount: payload.finalAmount,
      },
    };
    const activeJob = jobs.find((job) => job.operation === "create" && job.status !== "superseded");
    const failureReason = row.sync_status === "failed"
      ? storedSaleOrderErrorMessage(activeJob?.error_details ?? null) : null;
    const canCorrect = row.sync_status === "failed" &&
      canCorrectStoredSaleOrderError(activeJob?.error_details ?? null);
    const manualReviewReason = row.sync_status === "manual_review"
      ? getSaleOrderManualReviewReason(activeJob?.error_details ?? null) : null;
    return {
      saleOrder, localReference: getOfflineLocalReference(row.local_id),
      syncStatus: row.sync_status, canEdit, canCorrect, canCancel: canEdit,
      requestId: row.request_id, outboxId: canEdit ? jobs[0].id : null,
      updatedAt: row.updated_at,
      failureReason,
      manualReviewReason,
      syncEvents,
    };
  });
}
