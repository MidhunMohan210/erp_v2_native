import type { SQLiteDatabase } from "expo-sqlite";

export const createOfflineVouchers = {
  version: 9,
  name: "create_offline_vouchers_and_sync_outbox",
  async up(database: SQLiteDatabase): Promise<void> {
    await database.execAsync(`
      CREATE TABLE offline_vouchers (
        local_id TEXT PRIMARY KEY NOT NULL,
        user_id TEXT NOT NULL,
        company_id TEXT NOT NULL,
        voucher_type TEXT NOT NULL CHECK (voucher_type IN ('sale_order', 'sale', 'receipt')),
        request_id TEXT NOT NULL,
        voucher_date TEXT NOT NULL,
        amount REAL NOT NULL,
        payload_json TEXT NOT NULL,
        display_snapshot_json TEXT NOT NULL,
        sync_status TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('pending', 'syncing', 'synced', 'failed')),
        server_id TEXT,
        server_voucher_number TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (company_id, request_id),
        UNIQUE (local_id, voucher_type)
      );

      CREATE INDEX offline_vouchers_user_company_date_idx
        ON offline_vouchers (user_id, company_id, voucher_date DESC);
      CREATE INDEX offline_vouchers_user_company_status_idx
        ON offline_vouchers (user_id, company_id, sync_status, voucher_date DESC);

      CREATE TABLE sync_outbox (
        id TEXT PRIMARY KEY NOT NULL,
        voucher_local_id TEXT NOT NULL,
        voucher_type TEXT NOT NULL CHECK (voucher_type IN ('sale_order', 'sale', 'receipt')),
        operation TEXT NOT NULL DEFAULT 'create' CHECK (operation = 'create'),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'syncing', 'synced', 'failed')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (voucher_local_id, voucher_type)
          REFERENCES offline_vouchers (local_id, voucher_type)
      );

      CREATE UNIQUE INDEX sync_outbox_one_create_per_voucher_idx
        ON sync_outbox (voucher_local_id, operation);
      CREATE INDEX sync_outbox_status_created_idx
        ON sync_outbox (status, created_at);
    `);
  },
};
