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

export type SaleOrderSyncJob = {
  localId: string;
  outboxId: string;
  userId: string;
  companyId: string;
  requestId: string;
  payloadJson: string;
  voucherStatus: string;
  voucherSyncStatus: string;
  outboxStatus: string;
  attemptCount: number;
};

export type TransactionSyncSummary = {
  pending: number;
  synced: number;
  uncertain: number;
  needsAttention: number;
  saleOrderCount: number;
};

export type SaleOrderSyncRow = {
  localId: string;
  voucherDate: string;
  amount: number;
  status: "pending" | "synced" | "uncertain" | "failed" | "manual_review" | "cancelled";
  voucherNumber: string | null;
  reason: string | null;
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

function assertOnlineSyncContext(userId: string, companyId: string): void {
  const state = store.getState();
  if (state.auth.user?._id !== userId || !state.auth.token ||
      !state.auth.isAuthenticated || state.auth.isOfflineSession ||
      state.company.selectedCompany?._id !== companyId ||
      state.appMode.mode !== "online" || state.appMode.isLoading ||
      state.appMode.userId !== userId || state.appMode.companyId !== companyId) {
    throw new Error("Online Sale Order sync is not authorized for this user and company.");
  }
}

export async function assertOnlineSaleOrderSyncAccess(userId: string, companyId: string): Promise<void> {
  assertOnlineSyncContext(userId, companyId);
  const { user, token } = store.getState().auth;
  const authorization = user && token ? await readOfflineAuthorization(user, token) : null;
  if (authorization?.company._id !== companyId) {
    throw new Error("Verified company authorization is unavailable for Sale Order sync.");
  }
  assertOnlineSyncContext(userId, companyId);
}

async function assertTransactionSyncReadAccess(userId: string, companyId: string): Promise<void> {
  const mode = store.getState().appMode.mode;
  if (mode === "online") {
    await assertOnlineSaleOrderSyncAccess(userId, companyId);
  } else if (mode === "offline") {
    await assertOfflineVoucherAccess(userId, companyId);
  } else {
    throw new Error("Transaction Sync is unavailable while the app mode is changing.");
  }
}

/** Counts only active local transactions; cancelled records remain in the list. */
export async function getTransactionSyncSummary(
  userId: string,
  companyId: string,
): Promise<TransactionSyncSummary> {
  return withOfflineDatabase(userId, async (database) => {
    await assertTransactionSyncReadAccess(userId, companyId);
    const row = await database.getFirstAsync<{
      pending: number; synced: number; uncertain: number;
      needs_attention: number; sale_order_count: number;
    }>(
      `SELECT
         SUM(CASE WHEN voucher_status = 'active' AND sync_status = 'pending' THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN voucher_status = 'active' AND sync_status = 'synced' THEN 1 ELSE 0 END) AS synced,
         SUM(CASE WHEN voucher_status = 'active' AND sync_status IN ('uncertain', 'syncing') THEN 1 ELSE 0 END) AS uncertain,
         SUM(CASE WHEN voucher_status = 'active' AND sync_status IN ('failed', 'manual_review') THEN 1 ELSE 0 END) AS needs_attention,
         SUM(CASE WHEN voucher_type = 'sale_order' THEN 1 ELSE 0 END) AS sale_order_count
       FROM offline_vouchers WHERE user_id = ? AND company_id = ?`,
      userId, companyId,
    );
    await assertTransactionSyncReadAccess(userId, companyId);
    return {
      pending: Number(row?.pending ?? 0),
      synced: Number(row?.synced ?? 0),
      uncertain: Number(row?.uncertain ?? 0),
      needsAttention: Number(row?.needs_attention ?? 0),
      saleOrderCount: Number(row?.sale_order_count ?? 0),
    };
  });
}

function syncReason(status: SaleOrderSyncRow["status"], errorDetails: string | null): string | null {
  if (status === "manual_review") {
    try {
      const details: unknown = JSON.parse(errorDetails || "");
      if (details && typeof details === "object" && "response" in details) {
        const response = details.response;
        if (response && typeof response === "object" && "data" in response) {
          const data = response.data;
          if (data && typeof data === "object" && "outcome" in data) {
            if (data.outcome === "conflict") return "Server request conflicts with this saved order.";
            if (data.outcome === "unverifiable") return "Server could not verify this saved order.";
          }
        }
      }
      if (details && typeof details === "object" && "kind" in details &&
          details.kind === "local_payload" && "issue" in details) {
        if (details.issue === "request_id_mismatch") return "Saved request ID does not match the order.";
        if (details.issue === "company_mismatch") return "Saved company does not match the selected company.";
        if (details.issue === "offline_source_missing") return "Saved order has no valid offline source.";
        if (details.issue === "offline_date_invalid") return "Saved offline creation date is missing or invalid.";
        if (details.issue === "invalid_json") return "Saved order payload could not be read.";
      }
    } catch {
      // Older or damaged details still have a useful review status.
    }
    return "Review this order before syncing again.";
  }
  if (status === "failed") return "Server rejected this order. Review its details.";
  if (status === "uncertain") return "Upload outcome is unconfirmed.";
  return null;
}

/** Read every local Sale Order for this user and company, including cancelled history. */
export async function listSaleOrderSyncRows(
  userId: string,
  companyId: string,
): Promise<SaleOrderSyncRow[]> {
  return withOfflineDatabase(userId, async (database) => {
    await assertTransactionSyncReadAccess(userId, companyId);
    const rows = await database.getAllAsync<{
      local_id: string; voucher_date: string; amount: number;
      voucher_status: string; sync_status: string;
      server_voucher_number: string | null; error_details: string | null;
    }>(
      `SELECT v.local_id, v.voucher_date, v.amount, v.voucher_status,
         v.sync_status, v.server_voucher_number, o.error_details
       FROM offline_vouchers v LEFT JOIN sync_outbox o
         ON o.voucher_local_id = v.local_id AND o.operation = 'create'
       WHERE v.user_id = ? AND v.company_id = ? AND v.voucher_type = 'sale_order'
       ORDER BY v.created_at DESC, v.local_id DESC`,
      userId, companyId,
    );
    await assertTransactionSyncReadAccess(userId, companyId);
    return rows.map((row) => {
      let status: SaleOrderSyncRow["status"];
      if (row.voucher_status === "cancelled") status = "cancelled";
      else if (row.sync_status === "syncing" || row.sync_status === "uncertain") status = "uncertain";
      else if (row.sync_status === "synced" || row.sync_status === "failed" ||
               row.sync_status === "manual_review") status = row.sync_status;
      else status = "pending";
      return {
        localId: row.local_id,
        voucherDate: row.voucher_date,
        amount: row.amount,
        status,
        voucherNumber: status === "synced" ? row.server_voucher_number : null,
        reason: syncReason(status, row.error_details),
      };
    });
  });
}

/** Return the oldest unsynced active Create, including a blocked attempt. */
export async function getNextSaleOrderSyncJob(userId: string, companyId: string): Promise<SaleOrderSyncJob | null> {
  return withOfflineDatabase(userId, async (database) => {
    await assertOnlineSaleOrderSyncAccess(userId, companyId);
    const row = await database.getFirstAsync<{
      local_id: string; outbox_id: string; request_id: string; payload_json: string;
      voucher_status: string; voucher_sync_status: string; outbox_status: string;
      attempt_count: number;
    }>(
      `SELECT v.local_id, o.id AS outbox_id, v.request_id, v.payload_json,
         v.voucher_status, v.sync_status AS voucher_sync_status,
         o.status AS outbox_status, o.attempt_count
       FROM sync_outbox o JOIN offline_vouchers v ON v.local_id = o.voucher_local_id
       WHERE v.user_id = ? AND v.company_id = ? AND v.voucher_type = 'sale_order'
         AND o.voucher_type = 'sale_order' AND o.operation = 'create'
         AND v.voucher_status = 'active' AND v.sync_status NOT IN ('synced', 'failed', 'manual_review')
         AND o.status NOT IN ('synced', 'failed', 'cancelled', 'manual_review')
       ORDER BY o.created_at ASC, o.id ASC LIMIT 1`,
      userId, companyId,
    );
    return row ? {
      localId: row.local_id, outboxId: row.outbox_id, userId, companyId,
      requestId: row.request_id, payloadJson: row.payload_json,
      voucherStatus: row.voucher_status, voucherSyncStatus: row.voucher_sync_status,
      outboxStatus: row.outbox_status, attemptCount: row.attempt_count,
    } : null;
  });
}

/** Commit both uploading flags and the attempt count before any network call. */
export async function beginSaleOrderSyncAttempt(job: SaleOrderSyncJob, verifiedRetry = false): Promise<string> {
  return withOfflineDatabase(job.userId, async (database) => {
    await assertOnlineSaleOrderSyncAccess(job.userId, job.companyId);
    let payloadJson = "";
    await database.withTransactionAsync(async () => {
      const row = await database.getFirstAsync<{
        request_id: string; payload_json: string; voucher_status: string;
        voucher_sync_status: string; outbox_status: string; attempt_count: number;
      }>(
        `SELECT v.request_id, v.payload_json, v.voucher_status,
           v.sync_status AS voucher_sync_status, o.status AS outbox_status, o.attempt_count
         FROM offline_vouchers v JOIN sync_outbox o ON o.voucher_local_id = v.local_id
         WHERE v.local_id = ? AND o.id = ? AND v.user_id = ? AND v.company_id = ?
           AND v.voucher_type = 'sale_order' AND o.voucher_type = 'sale_order'
           AND o.operation = 'create'`,
        job.localId, job.outboxId, job.userId, job.companyId,
      );
      if (!row || row.request_id !== job.requestId || row.voucher_status !== "active" ||
          row.voucher_sync_status !== (verifiedRetry ? "uncertain" : "pending") ||
          row.outbox_status !== (verifiedRetry ? "uncertain" : "pending") ||
          row.attempt_count !== (verifiedRetry ? 1 : 0) || row.payload_json !== job.payloadJson) {
        throw new Error("This Sale Order is no longer eligible for this sync attempt.");
      }
      const payload = parseJsonObject(row.payload_json, "Offline Sale Order payload");
      if (payload.request_id !== job.requestId || payload.cmp_id !== job.companyId ||
          (payload.cmpId !== undefined && payload.cmpId !== job.companyId) ||
          payload.creation_source !== "offline" ||
          typeof payload.offline_created_at !== "string" ||
          Number.isNaN(Date.parse(payload.offline_created_at))) {
        throw new Error("The frozen Sale Order payload has invalid sync identity or metadata.");
      }
      const now = new Date().toISOString();
      const voucherResult = await database.runAsync(
        `UPDATE offline_vouchers SET sync_status = 'syncing', updated_at = ?
         WHERE local_id = ? AND user_id = ? AND company_id = ? AND request_id = ?
           AND voucher_type = 'sale_order' AND voucher_status = 'active'
           AND sync_status = ? AND server_id IS NULL AND server_voucher_number IS NULL`,
        now, job.localId, job.userId, job.companyId, job.requestId,
        verifiedRetry ? "uncertain" : "pending",
      );
      if (voucherResult.changes !== 1) throw new Error("Sale Order changed before upload.");
      const outboxResult = await database.runAsync(
        `UPDATE sync_outbox SET status = 'syncing', attempt_count = attempt_count + 1, updated_at = ?
         WHERE id = ? AND voucher_local_id = ? AND voucher_type = 'sale_order'
           AND operation = 'create' AND status = ? AND attempt_count = ?`,
        now, job.outboxId, job.localId, verifiedRetry ? "uncertain" : "pending",
        verifiedRetry ? 1 : 0,
      );
      if (outboxResult.changes !== 1) throw new Error("Sale Order outbox changed before upload.");
      payloadJson = row.payload_json;
    });
    return payloadJson;
  });
}

/** Keep both rows aligned; a crash before this commit leaves syncing recoverable. */
export async function setSaleOrderSyncOutcome(
  job: SaleOrderSyncJob,
  outcome: "uncertain" | "failed",
): Promise<void> {
  await withOfflineDatabase(job.userId, async (database) => {
    await assertOnlineSaleOrderSyncAccess(job.userId, job.companyId);
    await database.withTransactionAsync(async () => {
      const now = new Date().toISOString();
      const voucher = await database.runAsync(
        `UPDATE offline_vouchers SET sync_status = ?, updated_at = ?
         WHERE local_id = ? AND user_id = ? AND company_id = ? AND request_id = ?
           AND voucher_status = 'active' AND sync_status = 'syncing'
           AND server_id IS NULL AND server_voucher_number IS NULL`,
        outcome, now, job.localId, job.userId, job.companyId, job.requestId,
      );
      if (voucher.changes !== 1) throw new Error("Sale Order changed during sync recovery.");
      const outbox = await database.runAsync(
        `UPDATE sync_outbox SET status = ?, updated_at = ?
         WHERE id = ? AND voucher_local_id = ? AND operation = 'create'
           AND status = 'syncing' AND attempt_count BETWEEN 1 AND 2`,
        outcome, now, job.outboxId, job.localId,
      );
      if (outbox.changes !== 1) throw new Error("Sale Order outbox changed during recovery.");
    });
  });
}

/** Keep the frozen request for review, including snapshots rejected before upload. */
export async function markSaleOrderManualReview(
  job: SaleOrderSyncJob,
  errorDetails: string,
): Promise<void> {
  if (!errorDetails.trim()) throw new Error("Manual review details are required.");
  const isPending = job.voucherSyncStatus === "pending" &&
    job.outboxStatus === "pending" && job.attemptCount === 0;
  const isUncertain = job.voucherSyncStatus === "uncertain" &&
    job.outboxStatus === "uncertain" && job.attemptCount >= 1 && job.attemptCount <= 2;
  if (!isPending && !isUncertain) throw new Error("Sale Order is not eligible for manual review.");
  await withOfflineDatabase(job.userId, async (database) => {
    await assertOnlineSaleOrderSyncAccess(job.userId, job.companyId);
    await database.withTransactionAsync(async () => {
      const now = new Date().toISOString();
      const voucher = await database.runAsync(
        `UPDATE offline_vouchers SET sync_status = 'manual_review', updated_at = ?
         WHERE local_id = ? AND user_id = ? AND company_id = ? AND request_id = ?
           AND voucher_type = 'sale_order' AND voucher_status = 'active'
           AND sync_status = ? AND payload_json = ?
           AND server_id IS NULL AND server_voucher_number IS NULL`,
        now, job.localId, job.userId, job.companyId, job.requestId,
        isPending ? "pending" : "uncertain", job.payloadJson,
      );
      if (voucher.changes !== 1) throw new Error("Sale Order changed before manual review.");
      const outbox = await database.runAsync(
        `UPDATE sync_outbox SET status = 'manual_review', error_details = ?, updated_at = ?
         WHERE id = ? AND voucher_local_id = ? AND voucher_type = 'sale_order'
           AND operation = 'create' AND status = ? AND attempt_count = ?`,
        errorDetails, now, job.outboxId, job.localId,
        isPending ? "pending" : "uncertain", job.attemptCount,
      );
      if (outbox.changes !== 1) throw new Error("Sale Order outbox changed before manual review.");
    });
  });
}

/** Persist the server identity and timestamp together with both Synced states. */
export async function completeSaleOrderSync(
  job: SaleOrderSyncJob,
  serverId: string,
  voucherNumber: string,
  syncedAt: string,
): Promise<void> {
  if (!serverId.trim() || !voucherNumber.trim() || Number.isNaN(Date.parse(syncedAt))) {
    throw new Error("Confirmed Sale Order response is missing its server identity or sync time.");
  }
  await withOfflineDatabase(job.userId, async (database) => {
    await assertOnlineSaleOrderSyncAccess(job.userId, job.companyId);
    await database.withTransactionAsync(async () => {
      const now = new Date().toISOString();
      const voucherResult = await database.runAsync(
        `UPDATE offline_vouchers SET sync_status = 'synced', server_id = ?,
           server_voucher_number = ?, synced_at = ?, updated_at = ?
         WHERE local_id = ? AND user_id = ? AND company_id = ? AND request_id = ?
           AND voucher_type = 'sale_order' AND voucher_status = 'active'
           AND sync_status IN ('syncing', 'uncertain')
           AND server_id IS NULL AND server_voucher_number IS NULL`,
        serverId, voucherNumber, syncedAt, now,
        job.localId, job.userId, job.companyId, job.requestId,
      );
      if (voucherResult.changes !== 1) throw new Error("Sale Order changed after upload.");
      const outboxResult = await database.runAsync(
        `UPDATE sync_outbox SET status = 'synced', synced_at = ?, updated_at = ?
         WHERE id = ? AND voucher_local_id = ? AND voucher_type = 'sale_order'
           AND operation = 'create' AND status IN ('syncing', 'uncertain')
           AND attempt_count BETWEEN 1 AND 2`,
        syncedAt, now, job.outboxId, job.localId,
      );
      if (outboxResult.changes !== 1) throw new Error("Sale Order outbox changed after upload.");
    });
  });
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
