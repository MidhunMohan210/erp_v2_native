import type { SQLiteDatabase } from "expo-sqlite";

export const addVoucherUncertainStatus = {
  version: 13,
  name: "add_voucher_uncertain_status",
  async up(database: SQLiteDatabase): Promise<void> {
    // SQLite cannot extend CHECK constraints; copy both tables with their keys intact.
    await database.execAsync(`
      PRAGMA defer_foreign_keys = ON;
      CREATE TABLE offline_vouchers_new (
        local_id TEXT PRIMARY KEY NOT NULL,
        user_id TEXT NOT NULL, company_id TEXT NOT NULL,
        voucher_type TEXT NOT NULL CHECK (voucher_type IN ('sale_order', 'sale', 'receipt')),
        request_id TEXT NOT NULL, voucher_date TEXT NOT NULL, amount REAL NOT NULL,
        payload_json TEXT NOT NULL, display_snapshot_json TEXT NOT NULL,
        sync_status TEXT NOT NULL DEFAULT 'pending'
          CHECK (sync_status IN ('pending', 'syncing', 'uncertain', 'synced', 'failed')),
        server_id TEXT, server_voucher_number TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        voucher_status TEXT NOT NULL DEFAULT 'active'
          CHECK (voucher_status IN ('active', 'cancelled')),
        synced_at TEXT,
        UNIQUE (company_id, request_id), UNIQUE (local_id, voucher_type)
      );
      INSERT INTO offline_vouchers_new SELECT * FROM offline_vouchers;
      CREATE TABLE sync_outbox_new (
        id TEXT PRIMARY KEY NOT NULL, voucher_local_id TEXT NOT NULL,
        voucher_type TEXT NOT NULL CHECK (voucher_type IN ('sale_order', 'sale', 'receipt')),
        operation TEXT NOT NULL DEFAULT 'create' CHECK (operation = 'create'),
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'syncing', 'uncertain', 'synced', 'failed', 'cancelled')),
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
        synced_at TEXT,
        FOREIGN KEY (voucher_local_id, voucher_type)
          REFERENCES offline_vouchers_new (local_id, voucher_type)
      );
      INSERT INTO sync_outbox_new SELECT * FROM sync_outbox;
      DROP TABLE sync_outbox;
      DROP TABLE offline_vouchers;
      ALTER TABLE offline_vouchers_new RENAME TO offline_vouchers;
      ALTER TABLE sync_outbox_new RENAME TO sync_outbox;
      CREATE INDEX offline_vouchers_user_company_date_idx
        ON offline_vouchers (user_id, company_id, voucher_date DESC);
      CREATE INDEX offline_vouchers_user_company_status_idx
        ON offline_vouchers (user_id, company_id, sync_status, voucher_date DESC);
      CREATE UNIQUE INDEX sync_outbox_one_create_per_voucher_idx
        ON sync_outbox (voucher_local_id, operation);
      CREATE INDEX sync_outbox_status_created_idx ON sync_outbox (status, created_at);
    `);
  },
};
