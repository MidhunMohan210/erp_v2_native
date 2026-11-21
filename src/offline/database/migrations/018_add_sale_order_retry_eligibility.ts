import type { SQLiteDatabase } from "expo-sqlite";

export const addSaleOrderRetryEligibility = {
  version: 18,
  name: "add_sale_order_retry_eligibility",
  async up(database: SQLiteDatabase): Promise<void> {
    // This flag belongs to the existing scoped outbox row, not to an E3 event.
    await database.execAsync(`
      ALTER TABLE sync_outbox ADD COLUMN retry_eligibility INTEGER NOT NULL DEFAULT 0
        CHECK (retry_eligibility IN (0, 1));
    `);
  },
};
