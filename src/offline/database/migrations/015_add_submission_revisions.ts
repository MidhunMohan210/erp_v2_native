import type { SQLiteDatabase } from "expo-sqlite";

export const addSubmissionRevisions = {
  version: 15,
  name: "add_offline_submission_revisions",
  async up(database: SQLiteDatabase): Promise<void> {
    // The existing voucher/outbox pair stays the active queue. This table keeps
    // each attempt's frozen body and result for future corrected submissions.
    await database.execAsync(`
      CREATE TABLE offline_submission_revisions (
        outbox_id TEXT PRIMARY KEY NOT NULL,
        voucher_local_id TEXT NOT NULL,
        voucher_type TEXT NOT NULL CHECK (voucher_type IN ('sale_order', 'sale', 'receipt')),
        request_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        error_details TEXT,
        attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        FOREIGN KEY (voucher_local_id, voucher_type)
          REFERENCES offline_vouchers (local_id, voucher_type),
        UNIQUE (voucher_local_id, request_id)
      );
      CREATE UNIQUE INDEX one_active_submission_revision_idx
        ON offline_submission_revisions (voucher_local_id) WHERE active = 1;
      CREATE TABLE offline_submission_attempts (
        outbox_id TEXT NOT NULL,
        attempt_number INTEGER NOT NULL CHECK (attempt_number > 0),
        recorded_at TEXT NOT NULL,
        time_is_estimated INTEGER NOT NULL DEFAULT 0 CHECK (time_is_estimated IN (0, 1)),
        PRIMARY KEY (outbox_id, attempt_number),
        FOREIGN KEY (outbox_id) REFERENCES offline_submission_revisions (outbox_id)
      );
      INSERT INTO offline_submission_revisions
        (outbox_id, voucher_local_id, voucher_type, request_id, payload_json,
         status, error_details, attempt_count, created_at, updated_at)
      SELECT o.id, v.local_id, v.voucher_type, v.request_id, v.payload_json,
        o.status, o.error_details, o.attempt_count, o.created_at, o.updated_at
      FROM offline_vouchers v JOIN sync_outbox o
        ON o.voucher_local_id = v.local_id AND o.operation = 'create';
      -- Older schemas kept only the count, so their exact attempt times cannot
      -- be reconstructed. Record each ordinal and mark the copied time estimated.
      INSERT INTO offline_submission_attempts
        (outbox_id, attempt_number, recorded_at, time_is_estimated)
      WITH RECURSIVE previous_attempts(outbox_id, attempt_number, maximum, recorded_at) AS (
        SELECT id, 1, attempt_count, updated_at FROM sync_outbox
          WHERE operation = 'create' AND attempt_count > 0
        UNION ALL
        SELECT outbox_id, attempt_number + 1, maximum, recorded_at
          FROM previous_attempts WHERE attempt_number < maximum
      )
      SELECT outbox_id, attempt_number, recorded_at, 1 FROM previous_attempts;

      CREATE TRIGGER submission_revision_after_outbox_insert
      AFTER INSERT ON sync_outbox WHEN NEW.operation = 'create'
      BEGIN
        INSERT INTO offline_submission_revisions
          (outbox_id, voucher_local_id, voucher_type, request_id, payload_json,
           status, error_details, attempt_count, created_at, updated_at)
        SELECT NEW.id, v.local_id, v.voucher_type, v.request_id, v.payload_json,
          NEW.status, NEW.error_details, NEW.attempt_count, NEW.created_at, NEW.updated_at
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

      CREATE TRIGGER submission_revision_after_voucher_update
      AFTER UPDATE OF payload_json ON offline_vouchers
      BEGIN
        UPDATE offline_submission_revisions SET payload_json = NEW.payload_json,
          updated_at = NEW.updated_at
        WHERE voucher_local_id = NEW.local_id AND active = 1
          AND attempt_count = 0 AND status = 'pending';
      END;
    `);
  },
};
