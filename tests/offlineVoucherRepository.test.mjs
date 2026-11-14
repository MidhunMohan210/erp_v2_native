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
  let failOutboxUpdate = false;
  let activeUser = "user-A";
  let database;
  let workQueue = Promise.resolve();

  function open(userId) {
    if (!files.has(userId)) files.set(userId, new DatabaseSync(userId === "user-A" && databasePath ? databasePath : ":memory:"));
    database = files.get(userId);
    database.exec("PRAGMA foreign_keys = ON");
    return database;
  }

  const migration = loadTypeScript("../src/offline/database/migrations/009_create_offline_vouchers.ts", {});
  const attemptMigration = loadTypeScript("../src/offline/database/migrations/010_track_outbox_attempts.ts", {});
  const cancellationMigration = loadTypeScript("../src/offline/database/migrations/011_add_voucher_cancellation.ts", {});
  const eligibility = loadTypeScript("../src/offline/vouchers/offlineSaleOrderEligibility.ts", {});
  async function migrate(userId) {
    open(userId);
    await migration.createOfflineVouchers.up({ execAsync: async (sql) => database.exec(sql) });
    await attemptMigration.trackOutboxAttempts.up({ execAsync: async (sql) => database.exec(sql) });
    await cancellationMigration.addVoucherCancellation.up({ execAsync: async (sql) => database.exec(sql) });
  }

  const repository = loadTypeScript("../src/offline/vouchers/offlineVoucherRepository.ts", {
    "@/offline/database/database": {
      withOfflineDatabase: (userId, work) => {
        const result = workQueue.then(async () => {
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
          getAllAsync: async (sql, ...values) => connection.prepare(sql).all(...values),
          runAsync: async (sql, ...values) => {
            if (failOutbox && sql.includes("INSERT INTO sync_outbox")) throw new Error("outbox failed");
            if (failOutboxUpdate && sql.includes("UPDATE sync_outbox")) throw new Error("outbox update failed");
            return connection.prepare(sql).run(...values);
          },
        });
        });
        workQueue = result.then(() => undefined, () => undefined);
        return result;
      },
    },
    "@/services/offlineAuthorization.service": {
      readOfflineAuthorization: async () => authorized ? { company: { _id: state.company.selectedCompany._id } } : null,
    },
    "@/store": { store: { getState: () => state } },
    "./offlineSaleOrderEligibility": eligibility,
  });
  return { files, state, migrate, open, repository, setActiveUser: (id) => { activeUser = id; },
    setAuthorized: (value) => { authorized = value; }, setFailOutbox: (value) => { failOutbox = value; },
    setFailOutboxUpdate: (value) => { failOutboxUpdate = value; } };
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

function editInput(db, overrides = {}) {
  const saved = db.prepare("SELECT updated_at FROM offline_vouchers").get();
  return voucher({
    expectedUpdatedAt: saved.updated_at,
    voucherDate: "2026-11-12",
    amount: 240,
    payloadJson: JSON.stringify({ request_id: "request-1", cmp_id: "company-A", cmpId: "company-A", items: [{ id: "p1", rate: 120, billedQty: 2 }] }),
    displaySnapshotJson: JSON.stringify({ party: { name: "Updated Acme" } }),
    ...overrides,
  });
}

function cancelInput(db, overrides = {}) {
  return {
    localId: voucher().localId, outboxId: voucher().outboxId,
    userId: "user-A", companyId: "company-A", voucherType: "sale_order",
    requestId: "request-1",
    expectedUpdatedAt: db.prepare("SELECT updated_at FROM offline_vouchers").get().updated_at,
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

test("cancellation migration preserves existing voucher and outbox rows", async () => {
  const db = new DatabaseSync(":memory:");
  const create = loadTypeScript("../src/offline/database/migrations/009_create_offline_vouchers.ts", {});
  const attempts = loadTypeScript("../src/offline/database/migrations/010_track_outbox_attempts.ts", {});
  const cancel = loadTypeScript("../src/offline/database/migrations/011_add_voucher_cancellation.ts", {});
  const connection = { execAsync: async (sql) => db.exec(sql) };
  await create.createOfflineVouchers.up(connection);
  await attempts.trackOutboxAttempts.up(connection);
  db.exec("PRAGMA foreign_keys = ON");
  db.prepare(`INSERT INTO offline_vouchers
    (local_id, user_id, company_id, voucher_type, request_id, voucher_date, amount,
     payload_json, display_snapshot_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    "local-1", "user-A", "company-A", "sale_order", "request-1", "2026-11-11", 123,
    '{"request_id":"request-1"}', '{"party":"Acme"}', "created", "updated",
  );
  db.prepare("INSERT INTO sync_outbox (id, voucher_local_id, voucher_type, created_at, updated_at, attempt_count) VALUES (?, ?, ?, ?, ?, ?)")
    .run("job-1", "local-1", "sale_order", "created", "updated", 2);
  await cancel.addVoucherCancellation.up(connection);
  assert.equal(db.prepare("SELECT voucher_status FROM offline_vouchers").get().voucher_status, "active");
  assert.deepEqual({ ...db.prepare("SELECT id, voucher_local_id, status, attempt_count, created_at FROM sync_outbox").get() },
    { id: "job-1", voucher_local_id: "local-1", status: "pending", attempt_count: 2, created_at: "created" });
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
  assert.throws(() => db.exec("UPDATE offline_vouchers SET voucher_status = 'unknown'"), /CHECK/);
  assert.throws(() => db.exec("UPDATE sync_outbox SET status = 'unknown'"), /CHECK/);
  db.close();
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

test("edit replaces the Create body and snapshot while preserving identities and one job", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(voucher());
  const db = env.open("user-A");
  const before = db.prepare("SELECT * FROM offline_vouchers").get();
  const oldJob = db.prepare("SELECT * FROM sync_outbox").get();
  const input = editInput(db);
  const updatedAt = await env.repository.updateUnattemptedOfflineSaleOrder(input);
  const after = db.prepare("SELECT * FROM offline_vouchers").get();
  const job = db.prepare("SELECT * FROM sync_outbox").get();
  assert.equal(after.local_id, before.local_id);
  assert.equal(after.request_id, before.request_id);
  assert.equal(after.voucher_type, before.voucher_type);
  assert.equal(after.created_at, before.created_at);
  assert.equal(after.payload_json, input.payloadJson);
  assert.equal(after.display_snapshot_json, input.displaySnapshotJson);
  assert.equal(after.voucher_date, input.voucherDate);
  assert.equal(after.amount, input.amount);
  assert.equal(after.updated_at, updatedAt);
  assert.notEqual(after.updated_at, before.updated_at);
  assert.equal(job.id, oldJob.id);
  assert.equal(job.created_at, oldJob.created_at);
  assert.equal(job.updated_at, updatedAt);
  assert.equal(job.attempt_count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sync_outbox").get().count, 1);
  assert.equal(JSON.parse(after.payload_json).items[0].rate, 120);
});

test("outbox update failure rolls back the edited voucher", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(voucher());
  const db = env.open("user-A");
  const before = db.prepare("SELECT * FROM offline_vouchers").get();
  const oldJob = db.prepare("SELECT * FROM sync_outbox").get();
  env.setFailOutboxUpdate(true);
  await assert.rejects(env.repository.updateUnattemptedOfflineSaleOrder(editInput(db)), /outbox update failed/);
  assert.deepEqual(db.prepare("SELECT * FROM offline_vouchers").get(), before);
  assert.deepEqual(db.prepare("SELECT * FROM sync_outbox").get(), oldJob);
});

test("only a never attempted pending Create job is editable", async () => {
  for (const mutation of [
    "UPDATE sync_outbox SET attempt_count = 1",
    "UPDATE sync_outbox SET status = 'syncing'",
    "UPDATE offline_vouchers SET sync_status = 'failed'",
    "DELETE FROM sync_outbox",
  ]) {
    const env = createEnvironment(); await env.migrate("user-A");
    await env.repository.queueOfflineVoucherCreate(voucher());
    const db = env.open("user-A");
    const input = editInput(db);
    db.exec(mutation);
    await assert.rejects(env.repository.updateUnattemptedOfflineSaleOrder(input), /no longer eligible/);
  }
});

test("stale and duplicate edits cannot overwrite a newer Create body", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(voucher());
  const db = env.open("user-A");
  const input = editInput(db);
  await env.repository.updateUnattemptedOfflineSaleOrder(input);
  await assert.rejects(env.repository.updateUnattemptedOfflineSaleOrder(input), /changed since editing began/);
  await assert.rejects(env.repository.updateUnattemptedOfflineSaleOrder(editInput(db, {
    outboxId: "00000000-0000-4000-8000-000000000099",
  })), /no longer eligible/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_vouchers").get().count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sync_outbox").get().count, 1);
});

test("concurrent edits with one version commit only one Create body", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(voucher());
  const db = env.open("user-A");
  const first = editInput(db);
  const second = editInput(db, {
    amount: 999,
    payloadJson: JSON.stringify({ request_id: "request-1", cmp_id: "company-A", items: [{ id: "p1", rate: 999 }] }),
  });
  const outcomes = await Promise.allSettled([
    env.repository.updateUnattemptedOfflineSaleOrder(first),
    env.repository.updateUnattemptedOfflineSaleOrder(second),
  ]);
  assert.equal(outcomes.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(outcomes.filter((result) => result.status === "rejected").length, 1);
  assert.equal(db.prepare("SELECT amount FROM offline_vouchers").get().amount, first.amount);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sync_outbox").get().count, 1);
});

test("edit enforces authorization, company, user, type, and payload identity", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(voucher());
  const db = env.open("user-A");
  const input = editInput(db);
  env.setAuthorized(false);
  await assert.rejects(env.repository.updateUnattemptedOfflineSaleOrder(input), /authorization is unavailable/);
  env.setAuthorized(true);
  env.state.appMode.mode = "online";
  await assert.rejects(env.repository.updateUnattemptedOfflineSaleOrder(input), /not authorized/);
  env.state.appMode.mode = "offline";
  await assert.rejects(env.repository.updateUnattemptedOfflineSaleOrder({ ...input, companyId: "company-B" }), /company does not match/);
  await assert.rejects(env.repository.updateUnattemptedOfflineSaleOrder({ ...input, userId: "user-B" }), /No offline database/);
  await assert.rejects(env.repository.updateUnattemptedOfflineSaleOrder({ ...input, voucherType: "receipt" }), /Only offline Sale Orders/);
  await assert.rejects(env.repository.updateUnattemptedOfflineSaleOrder({ ...input, requestId: "other" }), /request_id/);
  assert.equal(db.prepare("SELECT payload_json FROM offline_vouchers").get().payload_json, voucher().payloadJson);
});

test("cancel keeps the original voucher and Create job in local history", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(voucher());
  const db = env.open("user-A");
  const before = db.prepare("SELECT * FROM offline_vouchers").get();
  const oldJob = db.prepare("SELECT * FROM sync_outbox").get();
  const cancelledAt = await env.repository.cancelUnattemptedOfflineSaleOrder(cancelInput(db));
  const after = db.prepare("SELECT * FROM offline_vouchers").get();
  const job = db.prepare("SELECT * FROM sync_outbox").get();
  assert.deepEqual({ ...after, voucher_status: before.voucher_status, updated_at: before.updated_at }, { ...before });
  assert.deepEqual({ ...job, status: oldJob.status, updated_at: oldJob.updated_at }, { ...oldJob });
  assert.equal(after.voucher_status, "cancelled");
  assert.equal(job.status, "cancelled");
  assert.equal(after.updated_at, cancelledAt);
  assert.equal(job.updated_at, cancelledAt);
  assert.notEqual(cancelledAt, before.updated_at);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sync_outbox WHERE status = 'pending'").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sync_outbox").get().count, 1);
  await assert.rejects(env.repository.updateUnattemptedOfflineSaleOrder(editInput(db)), /no longer eligible/);
});

test("cancel rolls back the voucher if the outbox update fails", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(voucher());
  const db = env.open("user-A");
  const before = db.prepare("SELECT * FROM offline_vouchers").get();
  const job = db.prepare("SELECT * FROM sync_outbox").get();
  env.setFailOutboxUpdate(true);
  await assert.rejects(env.repository.cancelUnattemptedOfflineSaleOrder(cancelInput(db)), /outbox update failed/);
  assert.deepEqual(db.prepare("SELECT * FROM offline_vouchers").get(), before);
  assert.deepEqual(db.prepare("SELECT * FROM sync_outbox").get(), job);
});

test("duplicate and concurrent cancels allow only one transition", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(voucher());
  const db = env.open("user-A");
  const input = cancelInput(db);
  const results = await Promise.allSettled([
    env.repository.cancelUnattemptedOfflineSaleOrder(input),
    env.repository.cancelUnattemptedOfflineSaleOrder(input),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
  await assert.rejects(env.repository.cancelUnattemptedOfflineSaleOrder(input), /changed since it was loaded/);
  await assert.rejects(env.repository.cancelUnattemptedOfflineSaleOrder(cancelInput(db)), /no longer eligible/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_vouchers").get().count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sync_outbox").get().count, 1);
});

test("cancel rejects a stale detail version after an offline edit", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(voucher());
  const db = env.open("user-A");
  const oldCancel = cancelInput(db);
  await env.repository.updateUnattemptedOfflineSaleOrder(editInput(db));
  const before = db.prepare("SELECT * FROM offline_vouchers").get();
  await assert.rejects(env.repository.cancelUnattemptedOfflineSaleOrder(oldCancel), /changed since it was loaded/);
  assert.deepEqual(db.prepare("SELECT * FROM offline_vouchers").get(), before);
  assert.equal(db.prepare("SELECT status FROM sync_outbox").get().status, "pending");
});

test("attempted and synced orders cannot be cancelled", async () => {
  for (const mutation of [
    "UPDATE sync_outbox SET attempt_count = 1",
    "UPDATE sync_outbox SET status = 'syncing'",
    "UPDATE sync_outbox SET status = 'synced'",
    "UPDATE offline_vouchers SET sync_status = 'synced'",
    "UPDATE offline_vouchers SET server_id = 'server-1'",
    "DELETE FROM sync_outbox",
  ]) {
    const env = createEnvironment(); await env.migrate("user-A");
    await env.repository.queueOfflineVoucherCreate(voucher());
    const db = env.open("user-A");
    db.exec(mutation);
    const before = db.prepare("SELECT * FROM offline_vouchers").get();
    await assert.rejects(env.repository.cancelUnattemptedOfflineSaleOrder(cancelInput(db)), /no longer eligible/);
    assert.deepEqual(db.prepare("SELECT * FROM offline_vouchers").get(), before);
  }
});

test("cancel enforces user, company, Offline mode, authorization, and voucher type", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(voucher());
  const db = env.open("user-A");
  const input = cancelInput(db);
  env.setAuthorized(false);
  await assert.rejects(env.repository.cancelUnattemptedOfflineSaleOrder(input), /authorization is unavailable/);
  env.setAuthorized(true);
  env.state.appMode.mode = "online";
  await assert.rejects(env.repository.cancelUnattemptedOfflineSaleOrder(input), /not authorized/);
  env.state.appMode.mode = "offline";
  await assert.rejects(env.repository.cancelUnattemptedOfflineSaleOrder({ ...input, companyId: "company-B" }), /not authorized/);
  await assert.rejects(env.repository.cancelUnattemptedOfflineSaleOrder({ ...input, userId: "user-B" }), /No offline database/);
  await assert.rejects(env.repository.cancelUnattemptedOfflineSaleOrder({ ...input, voucherType: "receipt" }), /Only offline Sale Orders/);
  await assert.rejects(env.repository.cancelUnattemptedOfflineSaleOrder({ ...input, requestId: "other" }), /unavailable/);
  assert.equal(db.prepare("SELECT voucher_status FROM offline_vouchers").get().voucher_status, "active");
});
