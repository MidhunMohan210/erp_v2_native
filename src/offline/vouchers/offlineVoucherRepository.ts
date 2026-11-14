import { withOfflineDatabase } from "@/offline/database/database";
import { readOfflineAuthorization } from "@/services/offlineAuthorization.service";
import { store } from "@/store";
import { canEditUnattemptedOfflineSaleOrder } from "./offlineSaleOrderEligibility";

export type OfflineVoucherType = "sale_order" | "sale" | "receipt";

export type QueueOfflineVoucherInput = {
  localId: string;
  outboxId: string;
  userId: string;
  companyId: string;
  voucherType: OfflineVoucherType;
  requestId: string;
  voucherDate: string;
  amount: number;
  // Pass the frozen Create request as JSON. Rebuilding it here could change a retry.
  payloadJson: string;
  displaySnapshotJson: string;
};

export type UpdateOfflineSaleOrderInput = {
  localId: string;
  outboxId: string;
  userId: string;
  companyId: string;
  voucherType: "sale_order";
  requestId: string;
  expectedUpdatedAt: string;
  voucherDate: string;
  amount: number;
  payloadJson: string;
  displaySnapshotJson: string;
};

export type CancelOfflineSaleOrderInput = {
  localId: string;
  outboxId: string;
  userId: string;
  companyId: string;
  voucherType: "sale_order";
  requestId: string;
  expectedUpdatedAt: string;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseJsonObject(json: string, label: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Report a stable validation error without exposing the payload.
  }
  throw new Error(`${label} must be a JSON object.`);
}

function validateInput(input: QueueOfflineVoucherInput): void {
  if (!uuidPattern.test(input.localId) || !uuidPattern.test(input.outboxId)) {
    throw new Error("Offline voucher IDs must be UUIDs.");
  }
  if (!input.userId.trim() || !input.companyId.trim() || !input.requestId.trim()) {
    throw new Error("User, company, and request IDs are required.");
  }
  if (!["sale_order", "sale", "receipt"].includes(input.voucherType)) {
    throw new Error("Unsupported offline voucher type.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.voucherDate) || !Number.isFinite(input.amount)) {
    throw new Error("A valid voucher date and amount are required.");
  }
  const payload = parseJsonObject(input.payloadJson, "Create payload");
  parseJsonObject(input.displaySnapshotJson, "Display snapshot");
  // The immutable request body and indexed metadata must identify the same create.
  if (payload.request_id !== input.requestId) {
    throw new Error("Create payload request_id does not match the voucher.");
  }
  if ((payload.cmp_id !== undefined && payload.cmp_id !== input.companyId) ||
      (payload.cmpId !== undefined && payload.cmpId !== input.companyId)) {
    throw new Error("Create payload company does not match the voucher.");
  }
}

function assertActiveContext(userId: string, companyId: string): void {
  const state = store.getState();
  if (
    state.auth.user?._id !== userId ||
    state.company.selectedCompany?._id !== companyId ||
    state.appMode.mode !== "offline" ||
    state.appMode.userId !== userId ||
    state.appMode.companyId !== companyId ||
    state.auth.offlineExpiresAt === null ||
    Date.now() >= state.auth.offlineExpiresAt
  ) {
    throw new Error("Offline voucher creation is not authorized for this user and company.");
  }
}


//checks:
// The signed-in user and selected company match the supplied IDs.
// The app is in Offline mode for that same user and company, and offline authorization has not expired.
// The stored offline authorization belongs to that company.
// The active user, company, mode, and expiry again after reading the stored authorization, in case they changed while the read was in progress.
export async function assertOfflineVoucherAccess(userId: string, companyId: string): Promise<void> {
  assertActiveContext(userId, companyId);
  const { user, token } = store.getState().auth;
  const authorization = user && token ? await readOfflineAuthorization(user, token) : null;
  if (authorization?.company._id !== companyId) {
    throw new Error("Offline authorization is unavailable for this company.");
  }
  assertActiveContext(userId, companyId);
}

/** Save the frozen Create request and its one outbox job as one durable unit. */
export async function queueOfflineVoucherCreate(input: QueueOfflineVoucherInput): Promise<void> {
  validateInput(input);
  await withOfflineDatabase(input.userId, async (database) => {
    await assertOfflineVoucherAccess(input.userId, input.companyId);
    const now = new Date().toISOString();
    // Expo's exclusive helper opens a second connection without this user's
    // SQLCipher key. The managed connection queue already serializes app work,
    // so use a transaction on the unlocked connection instead.
    await database.withTransactionAsync(async () => {
      const existing = await database.getFirstAsync<{
        local_id: string; user_id: string; voucher_type: string; voucher_date: string;
        amount: number; payload_json: string; display_snapshot_json: string; outbox_id: string | null;
      }>(
        `SELECT v.local_id, v.user_id, v.voucher_type, v.voucher_date, v.amount,
          v.payload_json, v.display_snapshot_json, o.id AS outbox_id
         FROM offline_vouchers v LEFT JOIN sync_outbox o
           ON o.voucher_local_id = v.local_id AND o.operation = 'create'
         WHERE v.company_id = ? AND v.request_id = ?`,
        input.companyId, input.requestId,
      );
      if (existing) {
        // An interrupted caller may retry after SQLite committed. Only the
        // same frozen request and complete outbox pair counts as success.
        if (existing.local_id === input.localId && existing.outbox_id === input.outboxId &&
            existing.user_id === input.userId && existing.voucher_type === input.voucherType &&
            existing.voucher_date === input.voucherDate && existing.amount === input.amount &&
            existing.payload_json === input.payloadJson &&
            existing.display_snapshot_json === input.displaySnapshotJson) return;
        throw new Error("This request ID already belongs to a different offline voucher.");
      }
      await database.runAsync(
        `INSERT INTO offline_vouchers (
          local_id, user_id, company_id, voucher_type, request_id, voucher_date,
          amount, payload_json, display_snapshot_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        input.localId, input.userId, input.companyId, input.voucherType,
        input.requestId, input.voucherDate, input.amount, input.payloadJson,
        input.displaySnapshotJson, now, now,
      );
      await database.runAsync(
        `INSERT INTO sync_outbox (
          id, voucher_local_id, voucher_type, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?)`,
        input.outboxId, input.localId, input.voucherType, now, now,
      );
    });
  });
}

/** Replace an unsent Create body while retaining its voucher and outbox identities. */
export async function updateUnattemptedOfflineSaleOrder(
  input: UpdateOfflineSaleOrderInput,
): Promise<string> {
  validateInput(input);
  if (input.voucherType !== "sale_order") {
    throw new Error("Only offline Sale Orders can use this edit operation.");
  }
  if (!input.expectedUpdatedAt.trim()) {
    throw new Error("The Sale Order edit needs its original update timestamp.");
  }
  return withOfflineDatabase(input.userId, async (database) => {
    await assertOfflineVoucherAccess(input.userId, input.companyId);
    let savedUpdatedAt = "";
    // The managed connection serializes local work. The transaction protects
    // the voucher and outbox together; expectedUpdatedAt rejects stale editors.
    await database.withTransactionAsync(async () => {
      const voucher = await database.getFirstAsync<{
        updated_at: string; voucher_status: string; sync_status: string; server_id: string | null;
        server_voucher_number: string | null;
      }>(
        `SELECT updated_at, voucher_status, sync_status, server_id, server_voucher_number FROM offline_vouchers
         WHERE local_id = ? AND user_id = ? AND company_id = ?
           AND voucher_type = 'sale_order' AND request_id = ?`,
        input.localId, input.userId, input.companyId, input.requestId,
      );
      if (!voucher) throw new Error("This offline Sale Order is unavailable for this user and company.");
      if (voucher.updated_at !== input.expectedUpdatedAt) {
        throw new Error("This Sale Order changed since editing began. Reload it before saving.");
      }
      const jobs = await database.getAllAsync<{
        id: string; voucher_type: string; operation: string; status: string; attempt_count: number;
      }>(
        "SELECT id, voucher_type, operation, status, attempt_count FROM sync_outbox WHERE voucher_local_id = ?",
        input.localId,
      );
      if (!canEditUnattemptedOfflineSaleOrder(voucher, jobs) || jobs[0].id !== input.outboxId) {
        throw new Error("This Sale Order Create job is no longer eligible for offline editing.");
      }
      // Advance even when two edits happen within one millisecond.
      const updatedAt = new Date(Math.max(Date.now(), Date.parse(voucher.updated_at) + 1)).toISOString();
      const voucherResult = await database.runAsync(
        `UPDATE offline_vouchers SET payload_json = ?, display_snapshot_json = ?,
           voucher_date = ?, amount = ?, updated_at = ?
         WHERE local_id = ? AND user_id = ? AND company_id = ?
           AND voucher_type = 'sale_order' AND request_id = ? AND updated_at = ?
           AND voucher_status = 'active' AND sync_status = 'pending'
           AND server_id IS NULL AND server_voucher_number IS NULL`,
        input.payloadJson, input.displaySnapshotJson, input.voucherDate, input.amount,
        updatedAt, input.localId, input.userId, input.companyId,
        input.requestId, input.expectedUpdatedAt,
      );
      if (voucherResult.changes !== 1) throw new Error("The Sale Order changed during this edit.");
      const jobResult = await database.runAsync(
        `UPDATE sync_outbox SET updated_at = ?
         WHERE id = ? AND voucher_local_id = ? AND voucher_type = 'sale_order'
           AND operation = 'create' AND status = 'pending' AND attempt_count = 0`,
        updatedAt, input.outboxId, input.localId,
      );
      if (jobResult.changes !== 1) throw new Error("The Create job changed during this edit.");
      savedUpdatedAt = updatedAt;
    });
    return savedUpdatedAt;
  });
}

/** Keep a cancelled, never-sent Create in local history without sending it. */
export async function cancelUnattemptedOfflineSaleOrder(
  input: CancelOfflineSaleOrderInput,
): Promise<string> {
  if (input.voucherType !== "sale_order") {
    throw new Error("Only offline Sale Orders can use this cancel operation.");
  }
  if (!input.localId.trim() || !input.outboxId.trim() || !input.userId.trim() ||
      !input.companyId.trim() || !input.requestId.trim() || !input.expectedUpdatedAt.trim()) {
    throw new Error("The Sale Order cancel needs its saved IDs and update timestamp.");
  }
  return withOfflineDatabase(input.userId, async (database) => {
    await assertOfflineVoucherAccess(input.userId, input.companyId);
    let cancelledAt = "";
    await database.withTransactionAsync(async () => {
      const voucher = await database.getFirstAsync<{
        updated_at: string; voucher_status: string; sync_status: string;
        server_id: string | null; server_voucher_number: string | null;
      }>(
        `SELECT updated_at, voucher_status, sync_status, server_id, server_voucher_number
         FROM offline_vouchers WHERE local_id = ? AND user_id = ? AND company_id = ?
           AND voucher_type = 'sale_order' AND request_id = ?`,
        input.localId, input.userId, input.companyId, input.requestId,
      );
      if (!voucher) throw new Error("This offline Sale Order is unavailable for this user and company.");
      if (voucher.updated_at !== input.expectedUpdatedAt) {
        throw new Error("This Sale Order changed since it was loaded. Reload it before cancelling.");
      }
      const jobs = await database.getAllAsync<{
        id: string; voucher_type: string; operation: string; status: string; attempt_count: number;
      }>(
        "SELECT id, voucher_type, operation, status, attempt_count FROM sync_outbox WHERE voucher_local_id = ?",
        input.localId,
      );
      if (!canEditUnattemptedOfflineSaleOrder(voucher, jobs) || jobs[0].id !== input.outboxId) {
        throw new Error("This Sale Order Create job is no longer eligible for offline cancellation.");
      }
      // Move the version forward even if an edit and cancellation share a millisecond.
      const updatedAt = new Date(Math.max(Date.now(), Date.parse(voucher.updated_at) + 1)).toISOString();
      const voucherResult = await database.runAsync(
        `UPDATE offline_vouchers SET voucher_status = 'cancelled', updated_at = ?
         WHERE local_id = ? AND user_id = ? AND company_id = ?
           AND voucher_type = 'sale_order' AND request_id = ? AND updated_at = ?
           AND voucher_status = 'active' AND sync_status = 'pending'
           AND server_id IS NULL AND server_voucher_number IS NULL`,
        updatedAt, input.localId, input.userId, input.companyId,
        input.requestId, input.expectedUpdatedAt,
      );
      if (voucherResult.changes !== 1) throw new Error("The Sale Order changed during cancellation.");
      const jobResult = await database.runAsync(
        `UPDATE sync_outbox SET status = 'cancelled', updated_at = ?
         WHERE id = ? AND voucher_local_id = ? AND voucher_type = 'sale_order'
           AND operation = 'create' AND status = 'pending' AND attempt_count = 0`,
        updatedAt, input.outboxId, input.localId,
      );
      if (jobResult.changes !== 1) throw new Error("The Create job changed during cancellation.");
      cancelledAt = updatedAt;
    });
    return cancelledAt;
  });
}
