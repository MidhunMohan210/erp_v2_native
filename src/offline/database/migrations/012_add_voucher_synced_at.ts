import type { SQLiteDatabase } from "expo-sqlite";

export const addVoucherSyncedAt = {
  version: 12,
  name: "add_voucher_sync_timestamps",
  async up(database: SQLiteDatabase): Promise<void> {
    await database.execAsync(`
      ALTER TABLE offline_vouchers ADD COLUMN synced_at TEXT;
      ALTER TABLE sync_outbox ADD COLUMN synced_at TEXT;
    `);
  },
};
