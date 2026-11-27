import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const source = readFileSync(new URL("../src/config/rozeniteSqliteQueries.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function makeInspector() {
  let userId = "A";
  let generation = 1;
  let databaseCalls = 0;
  let readRows = async () => [{ id: 1 }];
  const modules = {
    "@rozenite/sqlite-plugin": {
      normalizeSingleStatementSql: (sql) => {
        const normalized = sql.trim().replace(/;$/, "").trim();
        if (normalized.includes(";")) throw new Error("Multiple statements are not allowed.");
        return normalized;
      },
      classifySqlStatement: (sql) => sql.startsWith("PRAGMA") ? "pragma" : "select",
      decodeSqliteBridgeValue: (value) => value,
    },
    "@/offline/database/database": {
      withOfflineDatabase: async (requestedUserId, work) => {
        databaseCalls += 1;
        assert.equal(requestedUserId, userId);
        return work({ getAllAsync: readRows });
      },
    },
    "@/services/authSessionGeneration": {
      getCurrentAuthGeneration: () => generation,
      isCurrentAuthGeneration: (expected) => expected === generation,
    },
    "@/store": {
      store: { getState: () => ({ auth: { user: userId ? { _id: userId } : null } }) },
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${compiled} })`)(
    (name) => {
      if (!(name in modules)) throw new Error(`Unexpected import: ${name}`);
      return modules[name];
    },
    module,
    module.exports,
  );
  return {
    inspect: module.exports.inspectOfflineDatabase,
    setUser: (next) => { userId = next; generation += 1; },
    setReadRows: (next) => { readRows = next; },
    getDatabaseCalls: () => databaseCalls,
  };
}

test("SQLite inspector uses the authenticated database lease for each read", async () => {
  const inspector = makeInspector();
  const statements = [{ sql: "SELECT id FROM offline_vouchers" }];
  const first = await inspector.inspect("A", statements);
  const second = await inspector.inspect("A", statements);

  assert.equal(first[0].rows[0].id, 1);
  assert.equal(second[0].metadata.statementType, "select");
  assert.equal(inspector.getDatabaseCalls(), 2);
});

test("SQLite inspector rejects writes and key PRAGMAs before a database lease", async () => {
  const inspector = makeInspector();
  for (const sql of [
    "DELETE FROM offline_vouchers",
    "PRAGMA key = 'secret'",
    "PRAGMA foreign_keys = OFF",
    "WITH deleted AS (DELETE FROM offline_vouchers) SELECT * FROM deleted",
    "SELECT 1; DELETE FROM offline_vouchers",
  ]) {
    await assert.rejects(inspector.inspect("A", [{ sql }]), /read-only|Multiple statements/);
  }
  assert.equal(inspector.getDatabaseCalls(), 0);
});

test("SQLite inspector allows schema reads without forwarding native SQLCipher errors", async () => {
  const inspector = makeInspector();
  const schema = await inspector.inspect("A", [
    { sql: "PRAGMA database_list" },
    { sql: "PRAGMA \"main\".table_xinfo('offline_vouchers')" },
  ]);
  assert.equal(schema.length, 2);

  inspector.setReadRows(async () => { throw new Error("PRAGMA key = secret-material"); });
  await assert.rejects(
    inspector.inspect("A", [{ sql: "SELECT 1" }]),
    (error) => error.message === "The offline database is unavailable or the query failed.",
  );
});

test("logout and user change revoke stale SQLite inspector requests", async () => {
  const inspector = makeInspector();
  let finishRead;
  inspector.setReadRows(() => new Promise((resolve) => { finishRead = resolve; }));
  const pending = inspector.inspect("A", [{ sql: "SELECT 1 AS id" }]);
  assert.equal(typeof finishRead, "function");

  inspector.setUser(null);
  finishRead([{ id: 1 }]);
  await assert.rejects(pending, /changed during inspection/);
  await assert.rejects(inspector.inspect("A", [{ sql: "SELECT 1" }]), /unavailable/);

  inspector.setUser("B");
  inspector.setReadRows(async () => [{ id: 2 }]);
  await assert.rejects(inspector.inspect("A", [{ sql: "SELECT 1" }]), /unavailable/);
  const current = await inspector.inspect("B", [{ sql: "SELECT 2 AS id" }]);
  assert.equal(current[0].rows[0].id, 2);
  assert.equal(inspector.getDatabaseCalls(), 2);
});
