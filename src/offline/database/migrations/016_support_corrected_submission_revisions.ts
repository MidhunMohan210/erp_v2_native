import type { SQLiteDatabase } from "expo-sqlite";

export const supportCorrectedSubmissionRevisions = {
  version: 16,
  name: "support_corrected_submission_revisions",
  async up(database: SQLiteDatabase): Promise<void> {
    // Keep prior outbox rows because revision history references them. Only a
    // current `create` job is unique; older jobs become `superseded`.
    await database.execAsync(`
      PRAGMA defer_foreign_keys = ON;
      ALTER TABLE offline_submission_revisions
        ADD COLUMN revision_number INTEGER NOT NULL DEFAULT 1;
      CREATE UNIQUE INDEX submission_revision_number_idx
        ON offline_submission_revisions (voucher_local_id, revision_number);

      -- Dropping the old table also drops its triggers. Drop them explicitly
      -- first so this migration works on every supported SQLite build.
      DROP TRIGGER IF EXISTS submission_revision_after_outbox_insert;
      DROP TRIGGER IF EXISTS submission_revision_after_outbox_update;

      CREATE TABLE sync_outbox_new (
        id TEXT PRIMARY KEY NOT NULL,
        voucher_local_id TEXT NOT NULL,
        voucher_type TEXT NOT NULL CHECK (voucher_type IN ('sale_order', 'sale', 'receipt')),
        operation TEXT NOT NULL DEFAULT 'create'
          CHECK (operation IN ('create', 'superseded')),
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'syncing', 'uncertain', 'manual_review', 'synced', 'failed', 'cancelled', 'superseded')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
        synced_at TEXT,
        error_details TEXT,
        FOREIGN KEY (voucher_local_id, voucher_type)
          REFERENCES offline_vouchers (local_id, voucher_type)
      );
      INSERT INTO sync_outbox_new
        (id, voucher_local_id, voucher_type, operation, status, created_at,
         updated_at, attempt_count, synced_at, error_details)
      SELECT id, voucher_local_id, voucher_type, operation, status, created_at,
        updated_at, attempt_count, synced_at, error_details FROM sync_outbox;
      DROP TABLE sync_outbox;
      ALTER TABLE sync_outbox_new RENAME TO sync_outbox;
      CREATE UNIQUE INDEX sync_outbox_one_active_create_per_voucher_idx
        ON sync_outbox (voucher_local_id) WHERE operation = 'create';
      CREATE INDEX sync_outbox_status_created_idx ON sync_outbox (status, created_at);

      CREATE TRIGGER submission_revision_after_outbox_insert
      AFTER INSERT ON sync_outbox WHEN NEW.operation = 'create'
      BEGIN
        INSERT INTO offline_submission_revisions
          (outbox_id, voucher_local_id, voucher_type, request_id, payload_json,
           status, error_details, attempt_count, created_at, updated_at, revision_number)
        SELECT NEW.id, v.local_id, v.voucher_type, v.request_id, v.payload_json,
          NEW.status, NEW.error_details, NEW.attempt_count, NEW.created_at, NEW.updated_at,
          COALESCE((SELECT MAX(revision_number) + 1 FROM offline_submission_revisions
            WHERE voucher_local_id = v.local_id), 1)
        FROM offline_vouchers v WHERE v.local_id = NEW.voucher_local_id;
      END;
      CREATE TRIGGER submission_revision_after_outbox_update
      AFTER UPDATE ON sync_outbox WHEN NEW.operation = 'create'
      BEGIN
        INSERT INTO offline_submission_attempts (outbox_id, attempt_number, recorded_at)
        SELECT NEW.id, NEW.attempt_count, NEW.updated_at
        WHERE NEW.attempt_count > OLD.attempt_count;
        UPDATE offline_submission_revisions SET status = NEW.status,
          error_details = NEW.error_details, attempt_count = NEW.attempt_count,
          updated_at = NEW.updated_at
        WHERE outbox_id = NEW.id AND active = 1;
      END;
    `);
  },
};
