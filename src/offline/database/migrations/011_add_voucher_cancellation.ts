import type { SQLiteDatabase } from "expo-sqlite";

export const addVoucherCancellation = {
  version: 11,
  name: "add_offline_voucher_cancellation",
  async up(database: SQLiteDatabase): Promise<void> {
    await database.execAsync(`
      ALTER TABLE offline_vouchers
        ADD COLUMN voucher_status TEXT NOT NULL DEFAULT 'active'
        CHECK (voucher_status IN ('active', 'cancelled'));

      -- SQLite cannot extend an existing CHECK constraint, so copy the outbox
      -- into a table that also accepts cancelled while retaining every job.
      CREATE TABLE sync_outbox_new (
        id TEXT PRIMARY KEY NOT NULL,
        voucher_local_id TEXT NOT NULL,
        voucher_type TEXT NOT NULL CHECK (voucher_type IN ('sale_order', 'sale', 'receipt')),
        operation TEXT NOT NULL DEFAULT 'create' CHECK (operation = 'create'),
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'syncing', 'synced', 'failed', 'cancelled')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
        FOREIGN KEY (voucher_local_id, voucher_type)
          REFERENCES offline_vouchers (local_id, voucher_type)
      );
      INSERT INTO sync_outbox_new
        (id, voucher_local_id, voucher_type, operation, status, created_at, updated_at, attempt_count)
        SELECT id, voucher_local_id, voucher_type, operation, status, created_at, updated_at, attempt_count
        FROM sync_outbox;
      DROP TABLE sync_outbox;
      ALTER TABLE sync_outbox_new RENAME TO sync_outbox;
      CREATE UNIQUE INDEX sync_outbox_one_create_per_voucher_idx
        ON sync_outbox (voucher_local_id, operation);
      CREATE INDEX sync_outbox_status_created_idx
        ON sync_outbox (status, created_at);
    `);
  },
};
