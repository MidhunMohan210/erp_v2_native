import type { SQLiteBindParams } from "expo-sqlite";
import type { SqliteQueryResult, SqliteStatementInput } from "@rozenite/sqlite-plugin";
import {
  classifySqlStatement,
  decodeSqliteBridgeValue,
  normalizeSingleStatementSql,
} from "@rozenite/sqlite-plugin";

import { withOfflineDatabase } from "@/offline/database/database";
import { getCurrentAuthGeneration, isCurrentAuthGeneration } from "@/services/authSessionGeneration";
import { store } from "@/store";

// Permit the panel's schema queries and SELECTs, but never a write or key PRAGMA.
function isInspectionQuery(sql: string): boolean {
  return /^SELECT\b/i.test(sql) ||
    /^PRAGMA\s+(?:database_list|foreign_keys)$/i.test(sql) ||
    /^PRAGMA\s+"main"\.(?:table_xinfo|foreign_key_list|index_list|index_info)\('(?:[^']|'')*'\)$/i.test(sql);
}

export async function inspectOfflineDatabase(
  userId: string,
  statements: SqliteStatementInput[],
): Promise<SqliteQueryResult[]> {
  if (store.getState().auth.user?._id !== userId) {
    throw new Error("The authenticated offline database is unavailable.");
  }

  const queries = statements.map((statement) => ({
    ...statement,
    sql: normalizeSingleStatementSql(statement.sql),
  }));
  if (queries.some((query) => !isInspectionQuery(query.sql))) {
    throw new Error("SQLite Inspector allows read-only queries only.");
  }

  const generation = getCurrentAuthGeneration();
  let results: SqliteQueryResult[];
  try {
    // The database manager serializes this work with login, logout and sync.
    results = await withOfflineDatabase(userId, async (database) => {
      const rowsByQuery: SqliteQueryResult[] = [];
      for (const query of queries) {
        const startedAt = Date.now();
        const params = query.params === undefined
          ? undefined
          : decodeSqliteBridgeValue(query.params) as SQLiteBindParams;
        const rows = params === undefined
          ? await database.getAllAsync<Record<string, unknown>>(query.sql)
          : await database.getAllAsync<Record<string, unknown>>(query.sql, params);
        rowsByQuery.push({
          rows: rows.map((row) => Object.fromEntries(
            Object.entries(row).map(([key, value]) => [
              key,
              value instanceof Uint8Array ? Array.from(value) : value,
            ]),
          )),
          columns: Object.keys(rows[0] ?? {}),
          metadata: {
            statementType: classifySqlStatement(query.sql),
            rowCount: rows.length,
            changes: null,
            lastInsertRowId: null,
            durationMs: Date.now() - startedAt,
          },
        });
      }
      return rowsByQuery;
    });
  } catch {
    // Native errors may contain SQLCipher details; never forward them to DevTools.
    throw new Error("The offline database is unavailable or the query failed.");
  }

  if (!isCurrentAuthGeneration(generation) ||
      store.getState().auth.user?._id !== userId) {
    throw new Error("The authenticated offline database changed during inspection.");
  }
  return results;
}
