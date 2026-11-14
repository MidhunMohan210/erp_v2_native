import type { SQLiteDatabase } from "expo-sqlite";

export const trackOutboxAttempts = {
  version: 10,
  name: "track_sync_outbox_attempts",
  async up(database: SQLiteDatabase): Promise<void> {
    // Status can return to pending after a failed attempt; this count cannot.
    await database.execAsync(`
      ALTER TABLE sync_outbox
        ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0);
    `);
  },
};
