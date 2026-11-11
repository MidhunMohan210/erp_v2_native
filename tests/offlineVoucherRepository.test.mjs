import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");

function loadTypeScript(path, imports) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${code} })`)(
    (name) => {
      if (!(name in imports)) throw new Error(`Unexpected import: ${name}`);
      return imports[name];
    }, module, module.exports,
  );
  return module.exports;
}

function createEnvironment(databasePath) {
  const files = new Map();
  const state = {
    auth: { user: { _id: "user-A" }, token: "token", offlineExpiresAt: Date.now() + 60_000 },
    company: { selectedCompany: { _id: "company-A" } },
    appMode: { mode: "offline", userId: "user-A", companyId: "company-A" },
  };
  let authorized = true;
  let failOutbox = false;
  let activeUser = "user-A";
  let database;

  function open(userId) {
    if (!files.has(userId)) files.set(userId, new DatabaseSync(userId === "user-A" && databasePath ? databasePath : ":memory:"));
    database = files.get(userId);
    database.exec("PRAGMA foreign_keys = ON");
    return database;
  }

  const migration = loadTypeScript("../src/offline/database/migrations/009_create_offline_vouchers.ts", {});
  async function migrate(userId) {
    open(userId);
    await migration.createOfflineVouchers.up({ execAsync: async (sql) => database.exec(sql) });
  }

  const repository = loadTypeScript("../src/offline/vouchers/offlineVoucherRepository.ts", {
    "@/offline/database/database": {
      withOfflineDatabase: async (userId, work) => {
        if (userId !== activeUser) throw new Error("No offline database is ready for the authenticated user.");
        if (!state.auth.token) throw new Error("Authentication is required.");
        if (Date.now() >= state.auth.offlineExpiresAt) throw new Error("Offline authorization has expired.");
        const connection = open(userId);
        return work({
          // SQLCipher unlocks this connection only. A separate exclusive
          // connection would fail with "file is not a database" on device.
          withExclusiveTransactionAsync: async () => { throw new Error("unkeyed connection used"); },
          withTransactionAsync: async (callback) => {
            connection.exec("BEGIN");
            try {
              await callback();
              connection.exec("COMMIT");
            } catch (error) {
              connection.exec("ROLLBACK");
              throw error;
            }
          },
          getFirstAsync: async (sql, ...values) => connection.prepare(sql).get(...values) ?? null,
          runAsync: async (sql, ...values) => {
            if (failOutbox && sql.includes("INSERT INTO sync_outbox")) throw new Error("outbox failed");
            connection.prepare(sql).run(...values);
          },
        });
      },
    },
    "@/services/offlineAuthorization.service": {
      readOfflineAuthorization: async () => authorized ? { company: { _id: state.company.selectedCompany._id } } : null,
    },
    "@/store": { store: { getState: () => state } },
  });
  return { files, state, migrate, open, repository, setActiveUser: (id) => { activeUser = id; },
    setAuthorized: (value) => { authorized = value; }, setFailOutbox: (value) => { failOutbox = value; } };
}

function voucher(overrides = {}) {
  const requestId = overrides.requestId ?? "request-1";
  return {
    localId: "00000000-0000-4000-8000-000000000001",
    outboxId: "00000000-0000-4000-8000-000000000002",
    userId: "user-A", companyId: "company-A", voucherType: "sale_order",
    requestId, voucherDate: "2026-11-11", amount: 123.45,
    payloadJson: JSON.stringify({ request_id: requestId, cmp_id: "company-A", items: [{ id: "p1" }] }),
    displaySnapshotJson: JSON.stringify({ party: "Acme" }),
    ...overrides,
  };
}

test("migration and atomic insert preserve payload and defaults", async () => {
  const env = createEnvironment();
  await env.migrate("user-A");
  const input = voucher();
  await env.repository.queueOfflineVoucherCreate(input);
  const db = env.open("user-A");
  const saved = db.prepare("SELECT * FROM offline_vouchers").get();
  const job = db.prepare("SELECT * FROM sync_outbox").get();
  assert.equal(saved.payload_json, input.payloadJson);
  assert.equal(saved.request_id, input.requestId);
  assert.equal(saved.sync_status, "pending");
  assert.equal(saved.server_id, null);
  assert.equal(job.voucher_type, input.voucherType);
  assert.equal(job.operation, "create");
  assert.equal(job.status, "pending");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM pragma_foreign_key_check").get().count, 0);
});

test("outbox failure rolls back the voucher", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  env.setFailOutbox(true);
  await assert.rejects(env.repository.queueOfflineVoucherCreate(voucher()), /outbox failed/);
  assert.equal(env.open("user-A").prepare("SELECT COUNT(*) AS count FROM offline_vouchers").get().count, 0);
});

test("duplicate request and duplicate create job are rejected", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const input = voucher();
  await env.repository.queueOfflineVoucherCreate(input);
  await env.repository.queueOfflineVoucherCreate(input); // Exact retry is safe.
  await assert.rejects(env.repository.queueOfflineVoucherCreate(voucher({
    localId: "00000000-0000-4000-8000-000000000003",
    outboxId: "00000000-0000-4000-8000-000000000004",
  })), /different offline voucher/);
  const db = env.open("user-A");
  assert.throws(() => db.prepare("INSERT INTO sync_outbox (id, voucher_local_id, voucher_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .run("another", input.localId, input.voucherType, "now", "now"), /UNIQUE/);
  db.prepare("INSERT INTO offline_vouchers (local_id, user_id, company_id, voucher_type, request_id, voucher_date, amount, payload_json, display_snapshot_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run("other-voucher", "user-A", "company-A", "receipt", "other-request", "2026-11-11", 1, "{}", "{}", "now", "now");
  assert.throws(() => db.prepare("INSERT INTO sync_outbox (id, voucher_local_id, voucher_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .run("wrong-type", "other-voucher", "sale_order", "now", "now"), /FOREIGN KEY/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sync_outbox").get().count, 1);
});

test("authorization, context, and payload mismatch reject before insertion", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  env.setAuthorized(false);
  await assert.rejects(env.repository.queueOfflineVoucherCreate(voucher()), /authorization is unavailable/);
  env.setAuthorized(true);
  env.state.company.selectedCompany._id = "company-B";
  await assert.rejects(env.repository.queueOfflineVoucherCreate(voucher()), /not authorized/);
  env.state.company.selectedCompany._id = "company-A";
  env.state.auth.offlineExpiresAt = Date.now() - 1;
  await assert.rejects(env.repository.queueOfflineVoucherCreate(voucher()), /expired/);
  env.state.auth.offlineExpiresAt = Date.now() + 60_000;
  await assert.rejects(env.repository.queueOfflineVoucherCreate(voucher({ payloadJson: '{"request_id":"different"}' })), /request_id/);
  assert.equal(env.open("user-A").prepare("SELECT COUNT(*) AS count FROM offline_vouchers").get().count, 0);
});

test("user databases and company contexts remain isolated", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(voucher());
  const original = env.open("user-A");
  env.setActiveUser("user-B");
  await env.migrate("user-B");
  assert.equal(env.open("user-B").prepare("SELECT COUNT(*) AS count FROM offline_vouchers").get().count, 0);
  env.setActiveUser("user-A");
  assert.equal(env.open("user-A"), original);
  assert.equal(env.open("user-A").prepare("SELECT COUNT(*) AS count FROM offline_vouchers").get().count, 1);
  env.state.company.selectedCompany._id = "company-B";
  env.state.appMode.companyId = "company-B";
  await assert.rejects(env.repository.queueOfflineVoucherCreate(voucher()), /not authorized/);
  await env.repository.queueOfflineVoucherCreate(voucher({
    localId: "00000000-0000-4000-8000-000000000003",
    outboxId: "00000000-0000-4000-8000-000000000004",
    companyId: "company-B", voucherType: "receipt",
    payloadJson: '{"request_id":"request-1","cmp_id":"company-B"}',
  }));
  assert.equal(env.open("user-A").prepare("SELECT COUNT(*) AS count FROM offline_vouchers WHERE company_id = 'company-A'").get().count, 1);
  assert.equal(env.open("user-A").prepare("SELECT COUNT(*) AS count FROM offline_vouchers WHERE company_id = 'company-B'").get().count, 1);
});

test("SQLite rows survive closing and reopening the database file", async () => {
  const directory = mkdtempSync(join(tmpdir(), "offline-voucher-test-"));
  const path = join(directory, "user.db");
  let db;
  try {
    const env = createEnvironment(path);
    await env.migrate("user-A");
    await env.repository.queueOfflineVoucherCreate(voucher());
    db = env.open("user-A");
    db.close();
    db = new DatabaseSync(path);
    assert.equal(db.prepare("SELECT request_id FROM offline_vouchers").get().request_id, "request-1");
    assert.equal(db.prepare("SELECT status FROM sync_outbox").get().status, "pending");
  } finally {
    db?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
