import type { SQLiteDatabase } from "expo-sqlite";

export const addSyncErrorEvents = {
  version: 17,
  name: "add_offline_sync_error_events",
  async up(database: SQLiteDatabase): Promise<void> {
    // Events belong to the existing per-user database and reference the
    // logical voucher plus its exact revision/attempt when one exists.
    await database.execAsync(`
      CREATE TABLE offline_sync_error_events (
        event_id TEXT PRIMARY KEY NOT NULL,
        voucher_local_id TEXT NOT NULL,
        voucher_type TEXT NOT NULL DEFAULT 'sale_order'
          CHECK (voucher_type = 'sale_order'),
        revision_id TEXT,
        attempt_id TEXT,
        attempt_number INTEGER,
        event_type TEXT NOT NULL CHECK (event_type IN (
          'server_rejection',
          'correction_saved',
          'upload_uncertain',
          'access_failure',
          'system_failure',
          'reconciliation_matched',
          'reconciliation_not_found',
          'reconciliation_conflict',
          'reconciliation_unverifiable',
          'sync_succeeded'
        )),
        error_code TEXT,
        error_category TEXT CHECK (error_category IS NULL OR error_category IN (
          'user_correctable', 'manual_review', 'access_required',
          'system_unavailable', 'unknown_outcome'
        )),
        submission_outcome TEXT CHECK (submission_outcome IS NULL OR submission_outcome IN (
          'definite_rejection', 'unknown_outcome'
        )),
        safe_message TEXT NOT NULL,
        created_at TEXT NOT NULL,
        CHECK (
          (attempt_id IS NULL AND attempt_number IS NULL) OR
          (attempt_id IS NOT NULL AND attempt_number IS NOT NULL AND revision_id IS NOT NULL)
        ),
        FOREIGN KEY (voucher_local_id, voucher_type)
          REFERENCES offline_vouchers (local_id, voucher_type),
        FOREIGN KEY (revision_id)
          REFERENCES offline_submission_revisions (outbox_id),
        FOREIGN KEY (revision_id, attempt_number)
          REFERENCES offline_submission_attempts (outbox_id, attempt_number)
      );

      CREATE TRIGGER offline_sync_error_events_no_update
      BEFORE UPDATE ON offline_sync_error_events
      BEGIN
        SELECT RAISE(ABORT, 'Sync error events are append-only');
      END;

      CREATE TRIGGER offline_sync_error_events_no_delete
      BEFORE DELETE ON offline_sync_error_events
      BEGIN
        SELECT RAISE(ABORT, 'Sync error events are append-only');
      END;
    `);
  },
};
