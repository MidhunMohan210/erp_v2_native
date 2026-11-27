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
    auth: { user: { _id: "user-A" }, token: "token", isAuthenticated: true,
      isOfflineSession: false, offlineExpiresAt: Date.now() + 60_000 },
    company: { selectedCompany: { _id: "company-A" } },
    appMode: { mode: "offline", userId: "user-A", companyId: "company-A", isLoading: false },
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
  const syncTimeMigration = loadTypeScript("../src/offline/database/migrations/012_add_voucher_synced_at.ts", {});
  const uncertainMigration = loadTypeScript("../src/offline/database/migrations/013_add_voucher_uncertain_status.ts", {});
  const manualReviewMigration = loadTypeScript("../src/offline/database/migrations/014_add_voucher_manual_review.ts", {});
  const revisionsMigration = loadTypeScript("../src/offline/database/migrations/015_add_submission_revisions.ts", {});
  const correctedRevisionsMigration = loadTypeScript("../src/offline/database/migrations/016_support_corrected_submission_revisions.ts", {});
  const syncEventsMigration = loadTypeScript("../src/offline/database/migrations/017_add_sync_error_events.ts", {});
  const retryEligibilityMigration = loadTypeScript("../src/offline/database/migrations/018_add_sale_order_retry_eligibility.ts", {});
  const eligibility = loadTypeScript("../src/offline/vouchers/offlineSaleOrderEligibility.ts", {});
  const errorClassification = loadTypeScript("../src/offline/vouchers/saleOrderSyncErrorClassification.ts", {});
  async function migrate(userId) {
    open(userId);
    await migration.createOfflineVouchers.up({ execAsync: async (sql) => database.exec(sql) });
    await attemptMigration.trackOutboxAttempts.up({ execAsync: async (sql) => database.exec(sql) });
    await cancellationMigration.addVoucherCancellation.up({ execAsync: async (sql) => database.exec(sql) });
    await syncTimeMigration.addVoucherSyncedAt.up({ execAsync: async (sql) => database.exec(sql) });
    database.exec("BEGIN");
    try {
      await uncertainMigration.addVoucherUncertainStatus.up({ execAsync: async (sql) => database.exec(sql) });
      await manualReviewMigration.addVoucherManualReview.up({ execAsync: async (sql) => database.exec(sql) });
      await revisionsMigration.addSubmissionRevisions.up({ execAsync: async (sql) => database.exec(sql) });
      await correctedRevisionsMigration.supportCorrectedSubmissionRevisions.up({ execAsync: async (sql) => database.exec(sql) });
      await syncEventsMigration.addSyncErrorEvents.up({ execAsync: async (sql) => database.exec(sql) });
      await retryEligibilityMigration.addSaleOrderRetryEligibility.up({ execAsync: async (sql) => database.exec(sql) });
      database.exec("COMMIT");
    } catch (error) { database.exec("ROLLBACK"); throw error; }
  }

  let withTestDatabase;
  const repository = loadTypeScript("../src/offline/vouchers/offlineVoucherRepository.ts", {
    "@/offline/database/database": {
      withOfflineDatabase: withTestDatabase = (userId, work) => {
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
      withOfflineSyncRecoveryDatabase: (userId, work) => withTestDatabase(userId, work),
    },
    "@/services/offlineAuthorization.service": {
      readOfflineAuthorization: async () => authorized ? { company: { _id: state.company.selectedCompany._id } } : null,
    },
    "@/store": { store: { getState: () => state } },
    "./offlineSaleOrderEligibility": eligibility,
    "./saleOrderSyncErrorClassification": errorClassification,
  });
  return { files, state, migrate, open, repository, errorClassification,
    setActiveUser: (id) => { activeUser = id; },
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
  assert.equal(job.retry_eligibility, 0);
  assert.deepEqual({ ...db.prepare("SELECT outbox_id, request_id, payload_json, status, attempt_count, active FROM offline_submission_revisions").get() },
    { outbox_id: input.outboxId, request_id: input.requestId, payload_json: input.payloadJson,
      status: "pending", attempt_count: 0, active: 1 });
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM pragma_foreign_key_check").get().count, 0);
});

test("revision migration preserves an attempted legacy submission and its original payload", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const input = voucher();
  await env.repository.queueOfflineVoucherCreate(input);
  const db = env.open("user-A");
  db.prepare("UPDATE sync_outbox SET status = 'failed', attempt_count = 1, error_details = ? WHERE id = ?")
    .run('{"message":"rejected"}', input.outboxId);
  const prior = db.prepare("SELECT * FROM offline_submission_revisions").get();
  const migration = loadTypeScript("../src/offline/database/migrations/015_add_submission_revisions.ts", {});
  db.exec("DROP TRIGGER submission_revision_after_outbox_insert");
  db.exec("DROP TRIGGER submission_revision_after_outbox_update");
  db.exec("DROP TRIGGER submission_revision_after_voucher_update");
  db.exec("DROP TABLE offline_submission_attempts");
  db.exec("DROP TABLE offline_submission_revisions");
  await migration.addSubmissionRevisions.up({ execAsync: async (sql) => db.exec(sql) });
  const restored = db.prepare("SELECT * FROM offline_submission_revisions").get();
  assert.equal(restored.request_id, prior.request_id);
  assert.equal(restored.payload_json, input.payloadJson);
  assert.equal(restored.status, "failed");
  assert.equal(restored.attempt_count, 1);
  assert.deepEqual({ ...db.prepare("SELECT attempt_number, time_is_estimated FROM offline_submission_attempts").get() },
    { attempt_number: 1, time_is_estimated: 1 });
  assert.equal(restored.error_details, '{"message":"rejected"}');
  assert.equal(db.prepare("SELECT created_at FROM offline_vouchers").get().created_at, prior.created_at);
  assert.throws(() => db.prepare("INSERT INTO offline_submission_revisions SELECT * FROM offline_submission_revisions").run(), /UNIQUE/);
});

test("migrations 15 through 18 preserve a historical order without inventing events", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const migrations = [
    ["009_create_offline_vouchers.ts", "createOfflineVouchers"],
    ["010_track_outbox_attempts.ts", "trackOutboxAttempts"],
    ["011_add_voucher_cancellation.ts", "addVoucherCancellation"],
    ["012_add_voucher_synced_at.ts", "addVoucherSyncedAt"],
    ["013_add_voucher_uncertain_status.ts", "addVoucherUncertainStatus"],
    ["014_add_voucher_manual_review.ts", "addVoucherManualReview"],
  ];
  for (const [file, name] of migrations) {
    const migration = loadTypeScript(`../src/offline/database/migrations/${file}`, {});
    await migration[name].up({ execAsync: async (sql) => db.exec(sql) });
  }

  const requestId = "legacy-request-15-16";
  const payloadJson = JSON.stringify({
    request_id: requestId,
    cmp_id: "company-A",
    creation_source: "offline",
    offline_created_at: "2026-10-01T08:00:00.000Z",
    items: [{ id: "product-1", rate: 125 }],
  });
  const snapshotJson = JSON.stringify({
    party: { name: "Historical Customer" },
    items: [{ name: "Historical Product" }],
  });
  const errorDetails = JSON.stringify({ message: "Historical validation failure" });
  db.prepare(`INSERT INTO offline_vouchers
    (local_id, user_id, company_id, voucher_type, request_id, voucher_date, amount,
     payload_json, display_snapshot_json, sync_status, created_at, updated_at)
    VALUES (?, ?, ?, 'sale_order', ?, ?, ?, ?, ?, 'failed', ?, ?)`)
    .run("legacy-local-15-16", "user-A", "company-A", requestId, "2026-10-01", 125,
      payloadJson, snapshotJson, "2026-10-01T08:00:00.000Z", "2026-10-01T08:05:00.000Z");
  db.prepare(`INSERT INTO sync_outbox
    (id, voucher_local_id, voucher_type, operation, status, created_at, updated_at,
     attempt_count, error_details)
    VALUES (?, ?, 'sale_order', 'create', 'failed', ?, ?, 2, ?)`)
    .run("legacy-outbox-15-16", "legacy-local-15-16",
      "2026-10-01T08:00:00.000Z", "2026-10-01T08:05:00.000Z", errorDetails);

  const migration15 = loadTypeScript("../src/offline/database/migrations/015_add_submission_revisions.ts", {});
  const migration16 = loadTypeScript("../src/offline/database/migrations/016_support_corrected_submission_revisions.ts", {});
  const migration17 = loadTypeScript("../src/offline/database/migrations/017_add_sync_error_events.ts", {});
  const migration18 = loadTypeScript("../src/offline/database/migrations/018_add_sale_order_retry_eligibility.ts", {});
  await migration15.addSubmissionRevisions.up({ execAsync: async (sql) => db.exec(sql) });
  await migration16.supportCorrectedSubmissionRevisions.up({ execAsync: async (sql) => db.exec(sql) });
  await migration17.addSyncErrorEvents.up({ execAsync: async (sql) => db.exec(sql) });
  await migration18.addSaleOrderRetryEligibility.up({ execAsync: async (sql) => db.exec(sql) });

  const voucherRow = db.prepare(`SELECT request_id, payload_json, display_snapshot_json, sync_status,
    created_at, updated_at FROM offline_vouchers WHERE local_id = ?`).get("legacy-local-15-16");
  assert.deepEqual({ ...voucherRow }, {
    request_id: requestId,
    payload_json: payloadJson,
    display_snapshot_json: snapshotJson,
    sync_status: "failed",
    created_at: "2026-10-01T08:00:00.000Z",
    updated_at: "2026-10-01T08:05:00.000Z",
  });
  const outboxRow = db.prepare(`SELECT id, operation, status, attempt_count, error_details,
    created_at, updated_at FROM sync_outbox WHERE voucher_local_id = ?`).get("legacy-local-15-16");
  assert.deepEqual({ ...outboxRow }, {
    id: "legacy-outbox-15-16",
    operation: "create",
    status: "failed",
    attempt_count: 2,
    error_details: errorDetails,
    created_at: "2026-10-01T08:00:00.000Z",
    updated_at: "2026-10-01T08:05:00.000Z",
  });
  const revision = db.prepare(`SELECT outbox_id, request_id, payload_json, status, error_details,
    attempt_count, active, revision_number FROM offline_submission_revisions`).get();
  assert.deepEqual({ ...revision }, {
    outbox_id: "legacy-outbox-15-16",
    request_id: requestId,
    payload_json: payloadJson,
    status: "failed",
    error_details: errorDetails,
    attempt_count: 2,
    active: 1,
    revision_number: 1,
  });
  assert.deepEqual(db.prepare(`SELECT attempt_number, recorded_at, time_is_estimated
    FROM offline_submission_attempts ORDER BY attempt_number`).all().map((row) => ({ ...row })), [
    { attempt_number: 1, recorded_at: "2026-10-01T08:05:00.000Z", time_is_estimated: 1 },
    { attempt_number: 2, recorded_at: "2026-10-01T08:05:00.000Z", time_is_estimated: 1 },
  ]);
  assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM offline_submission_revisions
    WHERE voucher_local_id = ? AND active = 1`).get("legacy-local-15-16").count, 1);
  assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM sync_outbox
    WHERE voucher_local_id = ? AND operation = 'create'`).get("legacy-local-15-16").count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_sync_error_events").get().count, 0);
  assert.equal(db.prepare("SELECT retry_eligibility FROM sync_outbox").get().retry_eligibility, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM pragma_foreign_key_check").get().count, 0);
  db.close();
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
  await env.repository.recordSaleOrderSyncEvent({
    localId: voucher().localId, outboxId: voucher().outboxId,
    userId: "user-A", companyId: "company-A", requestId: "request-1",
    payloadJson: voucher().payloadJson, voucherStatus: "active",
    voucherSyncStatus: "pending", outboxStatus: "pending", attemptCount: 0,
  }, { eventType: "correction_saved", message: "Company A event." });
  env.setActiveUser("user-B");
  await env.migrate("user-B");
  assert.equal(env.open("user-B").prepare("SELECT COUNT(*) AS count FROM offline_vouchers").get().count, 0);
  assert.equal(env.open("user-B").prepare("SELECT COUNT(*) AS count FROM offline_sync_error_events").get().count, 0);
  env.setActiveUser("user-A");
  assert.equal(env.open("user-A"), original);
  assert.equal(env.open("user-A").prepare("SELECT COUNT(*) AS count FROM offline_vouchers").get().count, 1);
  env.state.company.selectedCompany._id = "company-B";
  env.state.appMode.companyId = "company-B";
  await assert.rejects(env.repository.queueOfflineVoucherCreate(voucher()), /not authorized/);
  await env.repository.queueOfflineVoucherCreate(voucher({
    localId: "00000000-0000-4000-8000-000000000003",
    outboxId: "00000000-0000-4000-8000-000000000004",
    companyId: "company-B", voucherType: "sale_order",
    payloadJson: '{"request_id":"request-1","cmp_id":"company-B"}',
  }));
  assert.equal(env.open("user-A").prepare("SELECT COUNT(*) AS count FROM offline_vouchers WHERE company_id = 'company-A'").get().count, 1);
  assert.equal(env.open("user-A").prepare("SELECT COUNT(*) AS count FROM offline_vouchers WHERE company_id = 'company-B'").get().count, 1);
  assert.equal(env.open("user-A").prepare(`SELECT COUNT(*) AS count
    FROM offline_sync_error_events e JOIN offline_vouchers v
      ON v.local_id = e.voucher_local_id AND v.voucher_type = e.voucher_type
    WHERE v.company_id = 'company-A'`).get().count, 1);
  assert.equal(env.open("user-A").prepare(`SELECT COUNT(*) AS count
    FROM offline_sync_error_events e JOIN offline_vouchers v
      ON v.local_id = e.voucher_local_id AND v.voucher_type = e.voucher_type
    WHERE v.company_id = 'company-B'`).get().count, 0);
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

function syncVoucher(requestId, localSuffix, outboxSuffix) {
  return voucher({
    localId: `00000000-0000-4000-8000-${localSuffix}`,
    outboxId: `00000000-0000-4000-8000-${outboxSuffix}`,
    requestId,
    payloadJson: JSON.stringify({ request_id: requestId, cmp_id: "company-A",
      cmpId: "company-A", creation_source: "offline",
      offline_created_at: "2026-11-11T10:00:00.000Z", items: [{ id: "p1" }] }),
  });
}

function loadSyncService(
  env,
  upload,
  verify = async () => { throw new Error("unexpected verify"); },
  diagnostics = { addBreadcrumb: () => {}, reportError: () => {} },
) {
  return loadTypeScript("../src/offline/vouchers/offlineSaleOrderSync.service.ts", {
    "@/services/authSessionGeneration": {
      beginSaleOrderSyncCleanup: () => () => {},
      getCurrentAuthGeneration: () => env.state.authGeneration ?? 0,
      isCurrentAuthGeneration: (generation) => generation === (env.state.authGeneration ?? 0),
    },
    "@/offline/vouchers/offlineVoucherRepository": env.repository,
    "@/offline/vouchers/saleOrderSyncErrorClassification": env.errorClassification,
    "@/services/saleOrder.service": { saleOrderService: {
      createSaleOrderForSync: upload, verifySaleOrderForSync: verify,
    } },
    "@/services/errorReporting": diagnostics,
  });
}

function confirmedResponse(payload, status = 201) {
  return { status, body: { success: true, idempotent_replay: status === 200,
    data: { saleOrder: { _id: `server-${payload.request_id}`,
      request_id: payload.request_id, cmp_id: payload.cmp_id,
      creation_source: "offline", offline_created_at: payload.offline_created_at,
      voucher_number: `SO-${payload.request_id}`,
      synced_at: "2026-11-17T12:00:00.000Z" } } } };
}

function structuredError(status, code, category, submissionOutcome, message = "Safe message") {
  return { response: { status, data: {
    success: false, code, category, submission_outcome: submissionOutcome, message,
  } } };
}

function preCreateAuthError() {
  const error = structuredError(401, "SALE_ORDER_ACCESS_REQUIRED", "access_required",
    "definite_rejection");
  error.response.data.pre_create_auth_rejected = true;
  return error;
}

test("only the structured backend pre-Create marker proves unused authentication retry", () => {
  const classify = loadTypeScript("../src/offline/vouchers/saleOrderSyncErrorClassification.ts", {});
  assert.equal(classify.isProvenPreCreateAuthRejection(preCreateAuthError()), true);
  for (const error of [
    { response: { status: 401, data: {} } },
    structuredError(401, "SALE_ORDER_ACCESS_REQUIRED", "access_required", "definite_rejection"),
    structuredError(403, "SALE_ORDER_ACCESS_REQUIRED", "access_required", "definite_rejection"),
    structuredError(401, "SALE_ORDER_UNKNOWN_FAILURE", "unknown_outcome", "unknown_outcome"),
  ]) {
    assert.equal(classify.isProvenPreCreateAuthRejection(error), false);
  }
});

test("structured Sale Order errors map every E1 category without message matching", () => {
  const classification = loadTypeScript(
    "../src/offline/vouchers/saleOrderSyncErrorClassification.ts", {},
  );
  const cases = [
    [structuredError(422, "SALE_ORDER_INVALID_VALUES", "user_correctable", "definite_rejection"), "failed", true],
    [structuredError(400, "SALE_ORDER_METADATA_INVALID", "manual_review", "definite_rejection"), "manual_review", false],
    [structuredError(403, "SALE_ORDER_ACCESS_REQUIRED", "access_required", "definite_rejection"), "access_required", false],
    [structuredError(403, "SALE_ORDER_OFFLINE_SYNC_DISABLED", "system_unavailable", "definite_rejection"), "system_unavailable", false],
    [structuredError(500, "SALE_ORDER_UNKNOWN_FAILURE", "unknown_outcome", "unknown_outcome"), "uncertain", false],
    [structuredError(500, "SALE_ORDER_INVALID_VALUES", "user_correctable", "definite_rejection"), "uncertain", false],
    [structuredError(409, "SALE_ORDER_REQUEST_ID_CONFLICT", "manual_review", "definite_rejection"), "reconcile", false],
    [structuredError(422, "SALE_ORDER_FUTURE_EDITABLE_ERROR", "user_correctable", "definite_rejection"), "manual_review", false],
  ];
  for (const [error, action, canCorrect] of cases) {
    const result = classification.classifySaleOrderCreateError(error);
    assert.equal(result.action, action);
    assert.equal(result.canCorrect, canCorrect);
  }
  assert.equal(classification.classifySaleOrderCreateError({ response: { status: 422 } }).action, "manual_review");
  assert.equal(classification.classifySaleOrderCreateError({ response: { status: 404 } }).action, "reconcile");
  assert.equal(classification.classifySaleOrderCreateError(new Error("timeout")).action, "uncertain");
});

test("sync uploads active Sale Orders FIFO, skips cancelled, and commits server identity", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const first = syncVoucher("first", "000000000001", "000000000002");
  const second = syncVoucher("second", "000000000003", "000000000004");
  const cancelled = syncVoucher("cancelled", "000000000005", "000000000006");
  for (const input of [first, second, cancelled]) await env.repository.queueOfflineVoucherCreate(input);
  const db = env.open("user-A");
  db.prepare("UPDATE sync_outbox SET created_at = ? WHERE id = ?").run("2026-11-10", first.outboxId);
  db.prepare("UPDATE sync_outbox SET created_at = ? WHERE id = ?").run("2026-11-11", second.outboxId);
  await env.repository.cancelUnattemptedOfflineSaleOrder({
    localId: cancelled.localId, outboxId: cancelled.outboxId,
    userId: "user-A", companyId: "company-A", voucherType: "sale_order",
    requestId: "cancelled",
    expectedUpdatedAt: db.prepare("SELECT updated_at FROM offline_vouchers WHERE local_id = ?").get(cancelled.localId).updated_at,
  });
  env.state.appMode.mode = "online";
  const calls = [];
  const service = loadSyncService(env, async (payload) => {
    const outbox = db.prepare("SELECT status, attempt_count FROM sync_outbox WHERE voucher_local_id = ?")
      .get(payload.request_id === "first" ? first.localId : second.localId);
    assert.equal(outbox.status, "syncing");
    assert.equal(outbox.attempt_count, 1);
    calls.push(payload.request_id);
    return confirmedResponse(payload);
  });
  assert.deepEqual(JSON.parse(JSON.stringify(await service.syncPendingSaleOrders("user-A", "company-A"))),
    { status: "complete", syncedCount: 2 });
  assert.deepEqual(calls, ["first", "second"]);
  for (const input of [first, second]) {
    const saved = db.prepare("SELECT * FROM offline_vouchers WHERE local_id = ?").get(input.localId);
    const job = db.prepare("SELECT * FROM sync_outbox WHERE id = ?").get(input.outboxId);
    assert.equal(saved.sync_status, "synced");
    assert.equal(job.status, "synced");
    assert.equal(job.attempt_count, 1);
    assert.equal(saved.server_id, `server-${input.requestId}`);
    assert.equal(saved.server_voucher_number, `SO-${input.requestId}`);
    assert.equal(saved.synced_at, "2026-11-17T12:00:00.000Z");
    assert.equal(job.synced_at, saved.synced_at);
    assert.equal(saved.payload_json, input.payloadJson);
  }
  assert.equal(db.prepare("SELECT voucher_status FROM offline_vouchers WHERE local_id = ?")
    .get(cancelled.localId).voucher_status, "cancelled");
});

test("Sales Order sync sends only approved diagnostic breadcrumbs", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(syncVoucher("diagnostics", "000000000021", "000000000022"));
  env.state.appMode.mode = "online";
  const breadcrumbs = [];
  const reported = [];
  const service = loadSyncService(
    env,
    async (payload) => confirmedResponse(payload),
    undefined,
    {
      addBreadcrumb: (message, context) => breadcrumbs.push({ message, context }),
      reportError: (error, context) => reported.push({ error, context }),
    },
  );

  await service.syncPendingSaleOrders("user-A", "company-A");

  assert.deepEqual(JSON.parse(JSON.stringify(breadcrumbs)), [
    {
      message: "Sale Order sync started",
      context: { module: "offline_sale_order_sync", operation: "sync", sync_status: "started" },
    },
    {
      message: "Sale Order sync upload started",
      context: { module: "offline_sale_order_sync", operation: "upload", sync_status: "syncing" },
    },
    {
      message: "Sale Order sync upload completed",
      context: { module: "offline_sale_order_sync", operation: "upload", sync_status: "synced" },
    },
  ]);
  assert.deepEqual(reported, []);
});

test("Sales Order sync does not report expected network, validation, or conflict outcomes", async () => {
  const cases = [
    {
      name: "network",
      upload: async () => { throw new Error("connection lost"); },
      verify: undefined,
    },
    {
      name: "validation",
      upload: async () => {
        throw structuredError(
          422,
          "SALE_ORDER_INVALID_VALUES",
          "user_correctable",
          "definite_rejection",
        );
      },
      verify: undefined,
    },
    {
      name: "conflict",
      upload: async () => {
        throw structuredError(
          409,
          "SALE_ORDER_REQUEST_ID_CONFLICT",
          "manual_review",
          "definite_rejection",
        );
      },
      verify: async () => ({
        status: 200,
        body: {
          success: true,
          data: { transaction_type: "sale_order", outcome: "conflicting" },
        },
      }),
    },
  ];

  for (const item of cases) {
    const env = createEnvironment(); await env.migrate("user-A");
    await env.repository.queueOfflineVoucherCreate(
      syncVoucher(item.name, `00000000003${cases.indexOf(item)}`, `00000000004${cases.indexOf(item)}`),
    );
    env.state.appMode.mode = "online";
    const reported = [];
    const service = loadSyncService(env, item.upload, item.verify, {
      addBreadcrumb: () => {},
      reportError: (error, context) => reported.push({ error, context }),
    });

    await service.syncPendingSaleOrders("user-A", "company-A");
    assert.deepEqual(reported, [], item.name);
  }
});

test("Sales Order sync records verification and idempotent recovery stages", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const voucher = syncVoucher("recovery", "000000000041", "000000000042");
  await env.repository.queueOfflineVoucherCreate(voucher);
  const db = env.open("user-A");
  db.prepare("UPDATE offline_vouchers SET sync_status = 'uncertain' WHERE local_id = ?")
    .run(voucher.localId);
  db.prepare("UPDATE sync_outbox SET status = 'uncertain', attempt_count = 1 WHERE id = ?")
    .run(voucher.outboxId);
  env.state.appMode.mode = "online";
  const breadcrumbs = [];
  const service = loadSyncService(
    env,
    async () => { throw new Error("Create should not run after a verification match"); },
    async (_requestId, payload) => ({
      status: 200,
      body: {
        success: true,
        data: {
          transaction_type: "sale_order",
          outcome: "matched",
          exists: true,
          id: "server-recovery",
          voucher_number: "SO-recovery",
          request_id: payload.request_id,
          creation_source: "offline",
          offline_created_at: payload.offline_created_at,
          synced_at: "2026-11-17T12:00:00.000Z",
        },
      },
    }),
    {
      addBreadcrumb: (message, context) => breadcrumbs.push({ message, context }),
      reportError: () => {},
    },
  );

  await service.syncPendingSaleOrders("user-A", "company-A");

  assert.deepEqual(JSON.parse(JSON.stringify(breadcrumbs)), [
    {
      message: "Sale Order sync started",
      context: { module: "offline_sale_order_sync", operation: "sync", sync_status: "started" },
    },
    {
      message: "Sale Order sync verification started",
      context: { module: "offline_sale_order_sync", operation: "verification", sync_status: "uncertain" },
    },
    {
      message: "Sale Order sync recovery completed",
      context: { module: "offline_sale_order_sync", operation: "recovery", sync_status: "synced" },
    },
  ]);
});

test("Sales Order sync reports unexpected server errors with safe diagnostics", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(syncVoucher("server-error", "000000000051", "000000000052"));
  env.state.appMode.mode = "online";
  const reported = [];
  const serverError = structuredError(
    503,
    "SALE_ORDER_UNKNOWN_FAILURE",
    "unknown_outcome",
    "unknown_outcome",
  );
  const service = loadSyncService(env, async () => { throw serverError; }, undefined, {
    addBreadcrumb: () => {},
    reportError: (error, context) => reported.push({ error, context }),
  });

  await service.syncPendingSaleOrders("user-A", "company-A");

  assert.deepEqual(JSON.parse(JSON.stringify(reported)), [
    {
      error: serverError,
      context: {
        module: "offline_sale_order_sync",
        operation: "upload",
        sync_status: "uncertain",
        http_status: 503,
        error_code: "SALE_ORDER_UNKNOWN_FAILURE",
      },
    },
  ]);
});

test("lost response leaves one claimed attempt and blocks later work without retry", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const first = syncVoucher("first", "000000000001", "000000000002");
  const second = syncVoucher("second", "000000000003", "000000000004");
  await env.repository.queueOfflineVoucherCreate(first);
  await env.repository.queueOfflineVoucherCreate(second);
  const db = env.open("user-A");
  env.state.appMode.mode = "online";
  let calls = 0;
  const service = loadSyncService(env, async () => { calls += 1; throw new Error("connection lost"); });
  assert.deepEqual(JSON.parse(JSON.stringify(await service.syncPendingSaleOrders("user-A", "company-A"))),
    { status: "stopped", syncedCount: 0, reason: "upload_uncertain" });
  assert.deepEqual(JSON.parse(JSON.stringify(await service.syncPendingSaleOrders("user-A", "company-A"))),
    { status: "stopped", syncedCount: 0, reason: "upload_uncertain" });
  assert.equal(calls, 1);
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers WHERE local_id = ?").get(first.localId).sync_status, "uncertain");
  assert.equal(db.prepare("SELECT attempt_count FROM sync_outbox WHERE id = ?").get(first.outboxId).attempt_count, 1);
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers WHERE local_id = ?").get(second.localId).sync_status, "pending");
});

test("concurrent sync calls share one execution and accept an idempotent 200", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(syncVoucher("first", "000000000001", "000000000002"));
  env.state.appMode.mode = "online";
  let release;
  let started;
  const entered = new Promise((resolve) => { started = resolve; });
  const hold = new Promise((resolve) => { release = resolve; });
  const service = loadSyncService(env, async (payload) => {
    started(); await hold; return confirmedResponse(payload, 200);
  });
  const firstRun = service.syncPendingSaleOrders("user-A", "company-A");
  await entered;
  assert.deepEqual(JSON.parse(JSON.stringify(await service.syncPendingSaleOrders("user-A", "company-A"))),
    { status: "busy", syncedCount: 0 });
  release();
  assert.deepEqual(JSON.parse(JSON.stringify(await firstRun)), { status: "complete", syncedCount: 1 });
});

test("authorization and malformed success responses stop before any unsafe continuation", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const input = syncVoucher("first", "000000000001", "000000000002");
  await env.repository.queueOfflineVoucherCreate(input);
  const db = env.open("user-A");
  let calls = 0;
  const service = loadSyncService(env, async (payload) => {
    calls += 1;
    return { ...confirmedResponse(payload), status: 202 };
  });
  assert.equal((await service.syncPendingSaleOrders("user-A", "company-A")).reason, "access_changed");
  env.state.appMode.mode = "online";
  env.setAuthorized(false);
  assert.equal((await service.syncPendingSaleOrders("user-A", "company-A")).reason, "access_changed");
  env.setAuthorized(true);
  assert.equal((await service.syncPendingSaleOrders("user-A", "company-A")).reason, "requires_recovery");
  assert.equal(calls, 1);
  assert.equal(db.prepare("SELECT status FROM sync_outbox").get().status, "uncertain");
  assert.equal(db.prepare("SELECT server_id FROM offline_vouchers").get().server_id, null);
});

test("failed local success commit rolls back both rows and requires recovery", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(syncVoucher("first", "000000000001", "000000000002"));
  const db = env.open("user-A");
  env.state.appMode.mode = "online";
  const service = loadSyncService(env, async (payload) => {
    env.setFailOutboxUpdate(true);
    return confirmedResponse(payload);
  });
  assert.equal((await service.syncPendingSaleOrders("user-A", "company-A")).reason, "commit_uncertain");
  assert.equal(db.prepare("SELECT sync_status, server_id FROM offline_vouchers").get().sync_status, "syncing");
  assert.equal(db.prepare("SELECT server_id FROM offline_vouchers").get().server_id, null);
  assert.equal(db.prepare("SELECT status, attempt_count FROM sync_outbox").get().attempt_count, 1);
});

test("failed claim or invalid frozen metadata never reaches the API", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(syncVoucher("first", "000000000001", "000000000002"));
  const db = env.open("user-A");
  env.state.appMode.mode = "online";
  let calls = 0;
  const service = loadSyncService(env, async () => { calls += 1; throw new Error("unexpected API call"); });
  env.setFailOutboxUpdate(true);
  const failedClaim = await service.syncPendingSaleOrders("user-A", "company-A");
  assert.equal(failedClaim.reason, "claim_failed");
  assert.equal(failedClaim.detail, "local_database_error");
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "pending");
  assert.equal(db.prepare("SELECT status, attempt_count FROM sync_outbox").get().attempt_count, 0);
  env.setFailOutboxUpdate(false);
  db.exec("UPDATE offline_vouchers SET payload_json = '{\"request_id\":\"first\",\"cmp_id\":\"company-A\"}'");
  const invalidPayload = await service.syncPendingSaleOrders("user-A", "company-A");
  assert.equal(invalidPayload.status, "complete");
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "manual_review");
  const reviewed = db.prepare("SELECT status, attempt_count, error_details FROM sync_outbox").get();
  assert.equal(reviewed.status, "manual_review");
  assert.equal(reviewed.attempt_count, 0);
  assert.equal(JSON.parse(reviewed.error_details).issue, "offline_source_missing");
  assert.equal(calls, 0);
});

test("invalid frozen first order needs review while a later order syncs", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const first = syncVoucher("first", "000000000001", "000000000002");
  const second = syncVoucher("second", "000000000003", "000000000004");
  await env.repository.queueOfflineVoucherCreate(first);
  await env.repository.queueOfflineVoucherCreate(second);
  const db = env.open("user-A");
  const damagedPayload = JSON.stringify({ ...JSON.parse(first.payloadJson), offline_created_at: null });
  db.prepare("UPDATE offline_vouchers SET payload_json = ? WHERE local_id = ?")
    .run(damagedPayload, first.localId);
  db.prepare("UPDATE sync_outbox SET created_at = ? WHERE id = ?")
    .run("2026-11-10", first.outboxId);
  env.state.appMode.mode = "online";
  const calls = [];
  const service = loadSyncService(env, async (payload) => {
    calls.push(payload.request_id);
    return confirmedResponse(payload);
  });
  const events = [];
  assert.deepEqual(JSON.parse(JSON.stringify(await service.syncPendingSaleOrders(
    "user-A", "company-A", (event) => events.push(event),
  ))), { status: "complete", syncedCount: 1 });
  assert.deepEqual(calls, ["second"]);
  const firstVoucher = db.prepare("SELECT payload_json, request_id, sync_status FROM offline_vouchers WHERE local_id = ?")
    .get(first.localId);
  assert.equal(firstVoucher.payload_json, damagedPayload);
  assert.equal(firstVoucher.request_id, first.requestId);
  assert.equal(firstVoucher.sync_status, "manual_review");
  const firstOutbox = db.prepare("SELECT status, attempt_count, error_details FROM sync_outbox WHERE id = ?")
    .get(first.outboxId);
  assert.equal(firstOutbox.status, "manual_review");
  assert.equal(firstOutbox.attempt_count, 0);
  assert.equal(JSON.parse(firstOutbox.error_details).issue, "offline_date_invalid");
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers WHERE local_id = ?")
    .get(second.localId).sync_status, "synced");
  assert.ok(events.some((event) => event.type === "manual_review" && event.localId === first.localId));
  assert.deepEqual(JSON.parse(JSON.stringify(await service.syncPendingSaleOrders("user-A", "company-A"))),
    { status: "complete", syncedCount: 0 });
  assert.deepEqual(calls, ["second"]);
  const rows = await env.repository.listSaleOrderSyncRows("user-A", "company-A");
  assert.equal(rows.find((row) => row.localId === first.localId).reason,
    "Saved offline creation date is missing or invalid.");
});

function verification(outcome, payload, overrides = {}) {
  return { status: 200, body: { success: true, data: {
    outcome, exists: outcome !== "not_found", transaction_type: "sale_order",
    request_id: payload.request_id, id: `server-${payload.request_id}`,
    voucher_number: `SO-${payload.request_id}`, creation_source: "offline",
    offline_created_at: payload.offline_created_at,
    synced_at: "2026-11-17T12:00:00.000Z", ...overrides,
  } } };
}

async function uncertainFixture(databasePath) {
  const env = createEnvironment(databasePath); await env.migrate("user-A");
  const input = syncVoucher("first", "000000000001", "000000000002");
  await env.repository.queueOfflineVoucherCreate(input);
  env.state.appMode.mode = "online";
  const lost = loadSyncService(env, async () => { throw new Error("timeout"); });
  assert.equal((await lost.syncPendingSaleOrders("user-A", "company-A")).reason, "upload_uncertain");
  return { env, input, db: env.open("user-A") };
}

test("lost response verified as match saves server identity without another upload", async () => {
  const { env, input, db } = await uncertainFixture();
  let uploads = 0;
  const service = loadSyncService(env, async () => { uploads++; throw new Error("unexpected"); },
    async (requestId, payload) => {
      assert.equal(requestId, input.requestId);
      assert.equal(JSON.stringify(payload), input.payloadJson);
      return verification("matched", payload);
    });
  assert.deepEqual(JSON.parse(JSON.stringify(await service.syncPendingSaleOrders("user-A", "company-A"))),
    { status: "complete", syncedCount: 1 });
  assert.equal(uploads, 0);
  assert.equal(db.prepare("SELECT sync_status, server_id, synced_at FROM offline_vouchers").get().server_id, "server-first");
  assert.equal(db.prepare("SELECT status, attempt_count FROM sync_outbox").get().attempt_count, 1);
  assert.equal(db.prepare("SELECT status FROM sync_outbox").get().status, "synced");
});

test("Uncertain to reconciliation match keeps an ordered persistent event history", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const input = syncVoucher("history", "000000000001", "000000000002");
  await env.repository.queueOfflineVoucherCreate(input);
  env.state.appMode.mode = "online";
  const firstRun = loadSyncService(env, async () => { throw new Error("lost response"); });
  assert.equal((await firstRun.syncPendingSaleOrders("user-A", "company-A")).reason,
    "upload_uncertain");
  const restarted = loadSyncService(env, async () => {
    throw new Error("reconciliation must not upload");
  }, async (_, payload) => verification("matched", payload));
  assert.equal((await restarted.syncPendingSaleOrders("user-A", "company-A")).syncedCount, 1);
  const db = env.open("user-A");
  const events = db.prepare(`SELECT event_type, revision_id, attempt_id, safe_message
    FROM offline_sync_error_events ORDER BY created_at DESC, rowid DESC`).all();
  assert.deepEqual(events.map((event) => event.event_type), [
    "sync_succeeded", "reconciliation_matched", "upload_uncertain",
  ]);
  assert.ok(events.every((event) => event.revision_id === input.outboxId));
  assert.ok(events.every((event) => event.attempt_id === `${input.outboxId}:1`));
  assert.ok(events.every((event) => !event.safe_message.includes("lost response")));
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_vouchers").get().count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM pragma_foreign_key_check").get().count, 0);
});

test("verified not_found retries identical request once and commits a 200 replay", async () => {
  const { env, input, db } = await uncertainFixture();
  let uploads = 0;
  const service = loadSyncService(env, async (payload) => {
    uploads++;
    assert.equal(JSON.stringify(payload), input.payloadJson);
    assert.equal(db.prepare("SELECT status, attempt_count FROM sync_outbox").get().attempt_count, 2);
    return confirmedResponse(payload, 200);
  }, async (_, payload) => verification("not_found", payload));
  assert.equal((await service.syncPendingSaleOrders("user-A", "company-A")).syncedCount, 1);
  assert.equal(uploads, 1);
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "synced");
  assert.equal(db.prepare("SELECT attempt_count FROM sync_outbox").get().attempt_count, 2);
  const saved = db.prepare("SELECT request_id, payload_json FROM offline_vouchers").get();
  assert.equal(saved.request_id, input.requestId);
  assert.equal(saved.payload_json, input.payloadJson);
});

test("conflict, unverifiable, and invalid matched identity persist manual review", async () => {
  for (const outcome of ["conflicting", "unverifiable", "matched"]) {
    const { env, db } = await uncertainFixture();
    let uploads = 0;
    const service = loadSyncService(env, async () => { uploads++; throw new Error("unexpected"); },
      async (_, payload) => verification(outcome, payload,
        outcome === "matched" ? { id: "" } : {}));
    const result = await service.syncPendingSaleOrders("user-A", "company-A");
    assert.equal(result.reason, outcome === "matched" ? "manual_review" : undefined);
    assert.equal(uploads, 0);
    assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "manual_review");
    assert.equal(db.prepare("SELECT status, attempt_count FROM sync_outbox").get().attempt_count, 1);
    const eventTypes = db.prepare("SELECT event_type FROM offline_sync_error_events ORDER BY rowid")
      .all().map((event) => event.event_type);
    assert.deepEqual(eventTypes, [
      "upload_uncertain",
      outcome === "conflicting" ? "reconciliation_conflict" : "reconciliation_unverifiable",
    ]);
  }
});

test("unverifiable reconciliation survives restart and repeated Sync All without another Create", async () => {
  const cases = [
    { name: "malformed response", verify: () => ({ status: 200, body: { success: true } }),
      event: "reconciliation_unverifiable", attempts: 1 },
    { name: "matched without server identity", verify: (_, payload) =>
      verification("matched", payload, { id: "" }),
      event: "reconciliation_unverifiable", attempts: 1 },
    { name: "not found after retry", verify: (_, payload) => verification("not_found", payload),
      event: "reconciliation_not_found", attempts: 2 },
  ];
  for (const scenario of cases) {
    const directory = mkdtempSync(join(tmpdir(), "sale-order-reconcile-"));
    const path = join(directory, "offline.sqlite");
    try {
      const { env, input, db } = await uncertainFixture(path);
      let creates = 1; // The fixture's first Create lost its response.
      let verifies = 0;
      const uiEvents = [];
      const service = loadSyncService(env, async () => {
        creates++;
        throw new Error("second response lost");
      }, (requestId, payload) => {
        verifies++;
        assert.equal(requestId, input.requestId);
        assert.equal(JSON.stringify(payload), input.payloadJson);
        return scenario.verify(requestId, payload);
      });
      if (scenario.attempts === 2) {
        assert.equal((await service.syncPendingSaleOrders("user-A", "company-A")).reason,
          "upload_uncertain");
      }
      const result = await service.syncPendingSaleOrders("user-A", "company-A",
        (event) => uiEvents.push(event.type));
      assert.equal(result.reason, "manual_review", scenario.name);
      assert.deepEqual(uiEvents, ["current", "manual_review"], scenario.name);
      assert.equal(creates, scenario.attempts, scenario.name);
      const saved = db.prepare("SELECT sync_status, request_id, payload_json, server_id FROM offline_vouchers").get();
      const outbox = db.prepare("SELECT status, attempt_count FROM sync_outbox").get();
      assert.equal(saved.sync_status, "manual_review", scenario.name);
      assert.equal(outbox.status, "manual_review", scenario.name);
      assert.equal(saved.server_id, null, scenario.name);
      assert.equal(saved.request_id, input.requestId, scenario.name);
      assert.equal(saved.payload_json, input.payloadJson, scenario.name);
      assert.equal(outbox.attempt_count, scenario.attempts, scenario.name);
      const [uiRow] = await env.repository.listSaleOrderSyncRows("user-A", "company-A");
      assert.equal(uiRow.status, "manual_review", scenario.name);
      assert.match(uiRow.reason, /Review|verify/i, scenario.name);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions").get().count, 1);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_submission_attempts").get().count,
        scenario.attempts);
      const before = db.prepare("SELECT event_type FROM offline_sync_error_events ORDER BY rowid")
        .all().map((event) => event.event_type);
      assert.equal(before.filter((event) => event === scenario.event).length,
        scenario.attempts === 2 ? 2 : 1, scenario.name);
      assert.equal(before.at(-1), scenario.event, scenario.name);
      const latestEvent = db.prepare(`SELECT safe_message FROM offline_sync_error_events
        ORDER BY rowid DESC LIMIT 1`).get();
      assert.match(latestEvent.safe_message, /support/i, scenario.name);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM pragma_foreign_key_check").get().count, 0);
      db.close();

      const restarted = createEnvironment(path);
      restarted.state.appMode.mode = "online";
      const afterRestart = loadSyncService(restarted, async () => {
        creates++; throw new Error("unexpected Create after restart");
      }, () => { verifies++; throw new Error("unexpected verify after restart"); });
      for (let run = 0; run < 2; run++) {
        assert.deepEqual(JSON.parse(JSON.stringify(await afterRestart.syncPendingSaleOrders(
          "user-A", "company-A"))), { status: "complete", syncedCount: 0 }, scenario.name);
      }
      const reopened = restarted.open("user-A");
      assert.equal(reopened.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status,
        "manual_review", scenario.name);
      assert.equal(reopened.prepare("SELECT status FROM sync_outbox").get().status,
        "manual_review", scenario.name);
      assert.deepEqual(reopened.prepare("SELECT event_type FROM offline_sync_error_events ORDER BY rowid")
        .all().map((event) => event.event_type), before, scenario.name);
      assert.equal(creates, scenario.attempts, scenario.name);
      assert.equal(verifies, scenario.attempts === 2 ? 2 : 1, scenario.name);
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

test("manual-review reconciliation rolls back status and event together on SQLite failure", async () => {
  const { env, db } = await uncertainFixture();
  const service = loadSyncService(env, async () => { throw new Error("unexpected Create"); },
    (_, payload) => verification("matched", payload, { id: " " }));
  const originalEvents = db.prepare("SELECT event_type FROM offline_sync_error_events ORDER BY rowid")
    .all().map((event) => event.event_type);
  env.setFailOutboxUpdate(true);
  assert.equal((await service.syncPendingSaleOrders("user-A", "company-A")).reason,
    "commit_uncertain");
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "uncertain");
  assert.equal(db.prepare("SELECT status FROM sync_outbox").get().status, "uncertain");
  assert.deepEqual(db.prepare("SELECT event_type FROM offline_sync_error_events ORDER BY rowid")
    .all().map((event) => event.event_type), originalEvents);
  env.setFailOutboxUpdate(false);
  assert.equal((await service.syncPendingSaleOrders("user-A", "company-A")).reason,
    "manual_review");
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "manual_review");
  assert.equal(db.prepare("SELECT status FROM sync_outbox").get().status, "manual_review");
  assert.deepEqual(db.prepare("SELECT event_type FROM offline_sync_error_events ORDER BY rowid")
    .all().map((event) => event.event_type), ["upload_uncertain", "reconciliation_unverifiable"]);
});

test("an interrupted claimed upload can move to manual review after verification", async () => {
  const { env, db } = await uncertainFixture();
  db.exec("UPDATE offline_vouchers SET sync_status = 'syncing'");
  db.exec("UPDATE sync_outbox SET status = 'syncing'");
  const service = loadSyncService(env, async () => { throw new Error("unexpected Create"); },
    async () => ({ status: 200, body: { success: true } }));
  assert.equal((await service.syncPendingSaleOrders("user-A", "company-A")).reason,
    "manual_review");
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "manual_review");
  assert.equal(db.prepare("SELECT status, attempt_count FROM sync_outbox").get().status,
    "manual_review");
  assert.deepEqual(db.prepare("SELECT event_type FROM offline_sync_error_events ORDER BY rowid")
    .all().map((event) => event.event_type), [
      "upload_uncertain", "upload_uncertain", "reconciliation_unverifiable",
    ]);
});

test("manual-review first order does not block an independent pending order", async () => {
  for (const outcome of ["conflicting", "unverifiable"]) {
    const { env, input: first, db } = await uncertainFixture();
    const second = syncVoucher("second", "000000000003", "000000000004");
    env.state.appMode.mode = "offline";
    await env.repository.queueOfflineVoucherCreate(second);
    env.state.appMode.mode = "online";
    db.prepare("UPDATE sync_outbox SET created_at = ? WHERE id = ?").run("2026-11-10", first.outboxId);
    db.prepare("UPDATE sync_outbox SET created_at = ? WHERE id = ?").run("2026-11-11", second.outboxId);
    const uploads = [];
    let verifies = 0;
    const service = loadSyncService(env, async (payload) => {
      uploads.push(payload.request_id);
      return confirmedResponse(payload);
    }, async (requestId, payload) => {
      verifies++;
      assert.equal(requestId, first.requestId);
      return verification(outcome, payload);
    });
    assert.deepEqual(JSON.parse(JSON.stringify(await service.syncPendingSaleOrders("user-A", "company-A"))),
      { status: "complete", syncedCount: 1 });
    assert.deepEqual(uploads, ["second"]);
    assert.equal(verifies, 1);
    const saved = db.prepare("SELECT request_id, payload_json, sync_status FROM offline_vouchers WHERE local_id = ?")
      .get(first.localId);
    const outbox = db.prepare("SELECT status, error_details, attempt_count FROM sync_outbox WHERE id = ?")
      .get(first.outboxId);
    assert.equal(saved.request_id, first.requestId);
    assert.equal(saved.payload_json, first.payloadJson);
    assert.equal(saved.sync_status, "manual_review");
    assert.equal(outbox.status, "manual_review");
    assert.equal(outbox.attempt_count, 1);
    assert.equal(JSON.parse(outbox.error_details).response.data.outcome, outcome);
    assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers WHERE local_id = ?")
      .get(second.localId).sync_status, "synced");
    assert.equal((await service.syncPendingSaleOrders("user-A", "company-A")).syncedCount, 0);
    assert.equal(verifies, 1);
    assert.deepEqual(uploads, ["second"]);
  }
});

test("definite validation rejection marks Failed and continues the next order", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const first = syncVoucher("first", "000000000001", "000000000002");
  const second = syncVoucher("second", "000000000003", "000000000004");
  await env.repository.queueOfflineVoucherCreate(first);
  await env.repository.queueOfflineVoucherCreate(second);
  const db = env.open("user-A");
  db.prepare("UPDATE sync_outbox SET created_at = ? WHERE id = ?").run("2026-11-10", first.outboxId);
  env.state.appMode.mode = "online";
  const service = loadSyncService(env, async (payload) => {
    if (payload.request_id === "first") throw structuredError(
      422, "SALE_ORDER_INVALID_VALUES", "user_correctable", "definite_rejection",
      "Check the editable values.",
    );
    return confirmedResponse(payload);
  });
  const events = [];
  assert.equal((await service.syncPendingSaleOrders("user-A", "company-A",
    (event) => events.push(JSON.parse(JSON.stringify(event))))).syncedCount, 1);
  assert.deepEqual(events.map((event) => event.type), ["current", "failed", "current", "synced"]);
  assert.equal(events[0].phase, "uploading");
  assert.equal(events[2].localId, second.localId);
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers WHERE local_id = ?").get(first.localId).sync_status, "failed");
  assert.equal(db.prepare("SELECT status FROM sync_outbox WHERE id = ?").get(first.outboxId).status, "failed");
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers WHERE local_id = ?").get(second.localId).sync_status, "synced");
  assert.equal(db.prepare("SELECT payload_json FROM offline_vouchers WHERE local_id = ?").get(first.localId).payload_json, first.payloadJson);
  const rejection = db.prepare(`SELECT event_type, error_code, error_category,
    submission_outcome, safe_message FROM offline_sync_error_events
    WHERE voucher_local_id = ?`).get(first.localId);
  assert.deepEqual({ ...rejection }, {
    event_type: "server_rejection",
    error_code: "SALE_ORDER_INVALID_VALUES",
    error_category: "user_correctable",
    submission_outcome: "definite_rejection",
    safe_message: "Check the editable values.",
  });
});

test("unknown 422 is Manual Review while access and system errors leave recoverable Uncertain jobs", async () => {
  const cases = [
    [{ response: { status: 422, data: { message: "Legacy validation" } } }, "manual_review", "complete", "Review this order before syncing again."],
    [structuredError(403, "SALE_ORDER_ACCESS_REQUIRED", "access_required", "definite_rejection"), "uncertain", "access_changed", "Sign in and confirm company access before syncing this order."],
    [structuredError(409, "SALE_ORDER_OFFLINE_SYNC_DISABLED", "system_unavailable", "definite_rejection"), "uncertain", "production_disabled", "Offline Sale Order sync is unavailable. Try again later."],
  ];
  for (const [error, expectedStatus, expectedReason, expectedRowReason] of cases) {
    const env = createEnvironment(); await env.migrate("user-A");
    const input = syncVoucher("classified", "000000000001", "000000000002");
    await env.repository.queueOfflineVoucherCreate(input);
    env.state.appMode.mode = "online";
    const service = loadSyncService(env, async () => { throw error; });
    const result = await service.syncPendingSaleOrders("user-A", "company-A");
    assert.equal(result.reason ?? "complete", expectedReason);
    const db = env.open("user-A");
    assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, expectedStatus);
    const outbox = db.prepare("SELECT status, error_details FROM sync_outbox").get();
    assert.equal(outbox.status, expectedStatus);
    assert.equal(JSON.parse(outbox.error_details).kind, "server_rejection");
    const rows = await env.repository.listSaleOrderSyncRows("user-A", "company-A");
    assert.equal(rows[0].reason, expectedRowReason);
  }
});

test("series replacement enters Failed while unsupported user-correctable codes enter Manual Review", async () => {
  for (const [code, expectedStatus] of [
    ["SALE_ORDER_SERIES_UNAVAILABLE", "failed"],
    ["SALE_ORDER_FUTURE_EDITABLE_ERROR", "manual_review"],
  ]) {
    const env = createEnvironment(); await env.migrate("user-A");
    const input = syncVoucher("classified", "000000000001", "000000000002");
    await env.repository.queueOfflineVoucherCreate(input);
    env.state.appMode.mode = "online";
    const service = loadSyncService(env, async () => { throw structuredError(
      422, code, "user_correctable", "definite_rejection",
    ); });
    await service.syncPendingSaleOrders("user-A", "company-A");
    const db = env.open("user-A");
    assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, expectedStatus);
    assert.equal(db.prepare("SELECT status FROM sync_outbox").get().status, expectedStatus);
    if (expectedStatus === "failed") {
      const revision = await env.repository.getFailedSaleOrderRevisionForCorrection(
        "user-A", "company-A", input.localId,
      );
      assert.equal(revision.localId, input.localId);
    } else {
      await assert.rejects(
        env.repository.getFailedSaleOrderRevisionForCorrection("user-A", "company-A", input.localId),
        /Only the latest active Failed Sale Order revision can be corrected/,
      );
    }
  }
});

test("authorization failure stops and an interrupted upload verifies after service restart", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const input = syncVoucher("first", "000000000001", "000000000002");
  await env.repository.queueOfflineVoucherCreate(input);
  env.state.appMode.mode = "online";
  const job = await env.repository.getNextSaleOrderSyncJob("user-A", "company-A");
  await env.repository.beginSaleOrderSyncAttempt(job);
  const db = env.open("user-A");
  let uploads = 0;
  const blocked = loadSyncService(env, async () => { uploads++; throw { response: { status: 401 } }; },
    async () => { throw { response: { status: 403 } }; });
  assert.equal((await blocked.syncPendingSaleOrders("user-A", "company-A")).reason, "access_changed");
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "uncertain");
  assert.equal(uploads, 0);
  const restarted = loadSyncService(env, async () => { uploads++; throw new Error("unexpected"); },
    async (_, payload) => verification("matched", payload));
  assert.equal((await restarted.syncPendingSaleOrders("user-A", "company-A")).syncedCount, 1);
  assert.equal(uploads, 0);
});

test("an access change after a committed claim cannot leave the job in syncing", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const input = syncVoucher("first", "000000000001", "000000000002");
  await env.repository.queueOfflineVoucherCreate(input);
  env.state.appMode.mode = "online";
  const job = await env.repository.getNextSaleOrderSyncJob("user-A", "company-A");
  await env.repository.beginSaleOrderSyncAttempt(job);
  await env.repository.recoverClaimedSaleOrderAfterAccessChange(
    job, JSON.stringify({ kind: "access_required" }),
  );
  const db = env.open("user-A");
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "uncertain");
  assert.equal(db.prepare("SELECT status FROM sync_outbox").get().status, "uncertain");
  assert.equal(db.prepare("SELECT attempt_count FROM sync_outbox").get().attempt_count, 1);
  assert.equal(db.prepare("SELECT status FROM offline_submission_revisions").get().status, "uncertain");
});

test("access and system blocks survive restart, reconcile first, and preserve the frozen identity", async () => {
  const cases = [
    [structuredError(401, "SALE_ORDER_ACCESS_REQUIRED", "access_required", "definite_rejection"), "access_changed"],
    [structuredError(403, "SALE_ORDER_OFFLINE_SYNC_DISABLED", "system_unavailable", "definite_rejection"), "production_disabled"],
  ];
  for (const [blockedError, firstReason] of cases) {
    const env = createEnvironment(); await env.migrate("user-A");
    const input = syncVoucher("blocked", "000000000001", "000000000002");
    await env.repository.queueOfflineVoucherCreate(input);
    env.state.appMode.mode = "online";
    const db = env.open("user-A");
    const original = db.prepare(`SELECT v.request_id, v.payload_json, o.id AS outbox_id,
      r.revision_number FROM offline_vouchers v JOIN sync_outbox o
      ON o.voucher_local_id = v.local_id JOIN offline_submission_revisions r
      ON r.outbox_id = o.id AND r.active = 1`).get();

    const firstRun = loadSyncService(env, async () => { throw blockedError; });
    assert.equal((await firstRun.syncPendingSaleOrders("user-A", "company-A")).reason, firstReason);
    assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "uncertain");

    // A newly loaded service represents an app restart. A continuing access
    // block must stop at verification and cannot submit the Create again.
    let blockedUploads = 0;
    const restartedBlocked = loadSyncService(env, async () => {
      blockedUploads += 1;
      throw new Error("blocked job was uploaded without reconciliation");
    }, async () => { throw { response: { status: 403 } }; });
    assert.equal((await restartedBlocked.syncPendingSaleOrders("user-A", "company-A")).reason,
      "access_changed");
    assert.equal(blockedUploads, 0);
    assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "uncertain");

    const sequence = [];
    const restored = loadSyncService(env, async (payload) => {
      sequence.push("upload");
      assert.equal(JSON.stringify(payload), input.payloadJson);
      return confirmedResponse(payload);
    }, async (requestId, payload) => {
      sequence.push("verify");
      assert.equal(requestId, input.requestId);
      assert.equal(JSON.stringify(payload), input.payloadJson);
      return verification("not_found", payload);
    });
    assert.equal((await restored.syncPendingSaleOrders("user-A", "company-A")).syncedCount, 1);
    assert.deepEqual(sequence, ["verify", "upload"]);
    const saved = db.prepare(`SELECT v.request_id, v.payload_json, v.sync_status,
      o.id AS outbox_id, r.revision_number FROM offline_vouchers v JOIN sync_outbox o
      ON o.voucher_local_id = v.local_id JOIN offline_submission_revisions r
      ON r.outbox_id = o.id AND r.active = 1`).get();
    assert.equal(saved.request_id, original.request_id);
    assert.equal(saved.payload_json, original.payload_json);
    assert.equal(saved.outbox_id, original.outbox_id);
    assert.equal(saved.revision_number, original.revision_number);
    assert.equal(saved.sync_status, "synced");
  }
});

test("interrupted 401 cleanup leaves syncing recoverable without another Create", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const input = syncVoucher("interrupted-401", "000000000001", "000000000002");
  await env.repository.queueOfflineVoucherCreate(input);
  env.state.appMode.mode = "online";
  let creates = 0;
  const first = loadSyncService(env, async () => {
    creates++;
    env.setFailOutboxUpdate(true);
    throw structuredError(401, "SALE_ORDER_ACCESS_REQUIRED", "access_required", "definite_rejection");
  });
  assert.equal((await first.syncPendingSaleOrders("user-A", "company-A")).reason,
    "commit_uncertain");
  const db = env.open("user-A");
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "syncing");
  assert.equal(db.prepare("SELECT status FROM sync_outbox").get().status, "syncing");
  assert.equal(db.prepare("SELECT attempt_count FROM sync_outbox").get().attempt_count, 1);
  env.setFailOutboxUpdate(false);
  const restarted = loadSyncService(env, async () => { creates++; throw new Error("duplicate Create"); },
    (_, payload) => verification("matched", payload));
  assert.equal((await restarted.syncPendingSaleOrders("user-A", "company-A")).syncedCount, 1);
  assert.equal(creates, 1);
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "synced");
  assert.deepEqual(db.prepare("SELECT event_type FROM offline_sync_error_events ORDER BY rowid")
    .all().map((event) => event.event_type), [
      "upload_uncertain", "reconciliation_matched", "sync_succeeded",
    ]);
});

test("logout during a network failure leaves Uncertain and reconciles after sign-in", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const input = syncVoucher("logout-race", "000000000001", "000000000002");
  await env.repository.queueOfflineVoucherCreate(input);
  env.state.appMode.mode = "online";
  let creates = 0;
  const first = loadSyncService(env, async () => {
    creates++;
    env.state.authGeneration = 1;
    throw new Error("connection lost during logout");
  });
  assert.equal((await first.syncPendingSaleOrders("user-A", "company-A")).reason,
    "access_changed");
  const db = env.open("user-A");
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "uncertain");
  assert.equal(db.prepare("SELECT status FROM sync_outbox").get().status, "uncertain");
  assert.deepEqual(db.prepare("SELECT event_type FROM offline_sync_error_events").all()
    .map((event) => event.event_type), ["access_failure"]);
  const restarted = loadSyncService(env, async () => { creates++; throw new Error("duplicate Create"); },
    (_, payload) => verification("matched", payload));
  assert.equal((await restarted.syncPendingSaleOrders("user-A", "company-A")).syncedCount, 1);
  assert.equal(creates, 1);
});

test("company switch during Create leaves a claimed job for later reconciliation", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const input = syncVoucher("company-race", "000000000001", "000000000002");
  await env.repository.queueOfflineVoucherCreate(input);
  env.state.appMode.mode = "online";
  let creates = 0;
  const first = loadSyncService(env, async (payload) => {
    creates++;
    env.state.company.selectedCompany._id = "company-B";
    return confirmedResponse(payload);
  });
  assert.equal((await first.syncPendingSaleOrders("user-A", "company-A")).reason,
    "commit_uncertain");
  const db = env.open("user-A");
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "syncing");
  env.state.company.selectedCompany._id = "company-A";
  const restarted = loadSyncService(env, async () => { creates++; throw new Error("duplicate Create"); },
    (_, payload) => verification("matched", payload));
  assert.equal((await restarted.syncPendingSaleOrders("user-A", "company-A")).syncedCount, 1);
  assert.equal(creates, 1);
});

test("one logical voucher retains multiple safe failure and recovery events", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const input = syncVoucher("multi-error", "000000000001", "000000000002");
  await env.repository.queueOfflineVoucherCreate(input);
  env.state.appMode.mode = "online";
  const accessBlocked = loadSyncService(env, async () => { throw structuredError(
    401, "SALE_ORDER_ACCESS_REQUIRED", "access_required", "definite_rejection",
    "Sign in and check access to this company.",
  ); });
  await accessBlocked.syncPendingSaleOrders("user-A", "company-A");

  const systemBlocked = loadSyncService(env, async () => { throw structuredError(
    403, "SALE_ORDER_OFFLINE_SYNC_DISABLED", "system_unavailable", "definite_rejection",
    "Offline Sale Order sync is not enabled.",
  ); }, async (_, payload) => verification("not_found", payload));
  await systemBlocked.syncPendingSaleOrders("user-A", "company-A");

  const db = env.open("user-A");
  const events = db.prepare(`SELECT event_type, error_code, error_category, submission_outcome,
    safe_message FROM offline_sync_error_events ORDER BY rowid`).all();
  assert.deepEqual(events.map((event) => event.event_type), [
    "access_failure", "reconciliation_not_found", "system_failure",
  ]);
  assert.equal(events[0].error_code, "SALE_ORDER_ACCESS_REQUIRED");
  assert.equal(events[0].error_category, "access_required");
  assert.equal(events[2].error_code, "SALE_ORDER_OFFLINE_SYNC_DISABLED");
  assert.equal(events[2].error_category, "system_unavailable");
  assert.ok(events.every((event) => event.safe_message && !event.safe_message.includes("Error:")));
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_vouchers").get().count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions").get().count, 1);
  assert.equal((await env.repository.listSaleOrderSyncRows("user-A", "company-A")).length, 1);
});

test("a second lost response cannot trigger a third upload", async () => {
  const { env, db } = await uncertainFixture();
  let uploads = 0;
  const service = loadSyncService(env, async () => { uploads++; throw new Error("lost again"); },
    async (_, payload) => verification("not_found", payload));
  assert.equal((await service.syncPendingSaleOrders("user-A", "company-A")).reason, "upload_uncertain");
  assert.equal((await service.syncPendingSaleOrders("user-A", "company-A")).reason, "manual_review");
  assert.equal(uploads, 1);
  assert.equal(db.prepare("SELECT status, attempt_count FROM sync_outbox").get().attempt_count, 2);
  assert.equal(db.prepare("SELECT status FROM sync_outbox").get().status, "manual_review");
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "manual_review");
  assert.deepEqual(db.prepare("SELECT event_type FROM offline_sync_error_events ORDER BY rowid").all()
    .map((event) => event.event_type), [
      "upload_uncertain", "reconciliation_not_found", "upload_uncertain", "reconciliation_not_found",
    ]);
});

test("marked first and second Create 401s survive restart and preserve one identity", async () => {
  const directory = mkdtempSync(join(tmpdir(), "sale-order-auth-retry-"));
  try {
    const env = createEnvironment(join(directory, "offline.sqlite"));
    await env.migrate("user-A");
    const input = syncVoucher("auth-retry", "000000000001", "000000000002");
    await env.repository.queueOfflineVoucherCreate(input);
    env.state.appMode.mode = "online";
    const db = env.open("user-A");
    let uploads = 0;
    const first = loadSyncService(env, async () => { uploads++; throw preCreateAuthError(); });
    assert.equal((await first.syncPendingSaleOrders("user-A", "company-A")).reason, "access_changed");
    assert.deepEqual({ ...db.prepare("SELECT attempt_count, retry_eligibility FROM sync_outbox").get() },
      { attempt_count: 1, retry_eligibility: 1 });

    const second = loadSyncService(env, async (payload) => {
      uploads++;
      assert.equal(JSON.stringify(payload), input.payloadJson);
      throw preCreateAuthError();
    }, async (_, payload) => verification("not_found", payload,
      { request_may_be_in_flight: true }));
    assert.equal((await second.syncPendingSaleOrders("user-A", "company-A")).reason, "access_changed");
    assert.deepEqual({ ...db.prepare("SELECT attempt_count, retry_eligibility FROM sync_outbox").get() },
      { attempt_count: 2, retry_eligibility: 1 });

    db.close();
    env.files.delete("user-A");
    const reopened = env.open("user-A");

    const resumed = loadSyncService(env, async (payload) => {
      uploads++;
      assert.equal(JSON.stringify(payload), input.payloadJson);
      return confirmedResponse(payload);
    }, async (_, payload) => verification("not_found", payload,
      { request_may_be_in_flight: true }));
    assert.equal((await resumed.syncPendingSaleOrders("user-A", "company-A")).syncedCount, 1);
    assert.equal(uploads, 3);
    assert.deepEqual({ ...reopened.prepare("SELECT status, attempt_count, retry_eligibility FROM sync_outbox").get() },
      { status: "synced", attempt_count: 3, retry_eligibility: 0 });
    assert.equal(reopened.prepare("SELECT request_id, payload_json FROM offline_vouchers").get().request_id,
      input.requestId);
    assert.equal(reopened.prepare("SELECT payload_json FROM offline_vouchers").get().payload_json,
      input.payloadJson);
    assert.equal(reopened.prepare("SELECT COUNT(*) AS count FROM offline_submission_attempts").get().count, 3);
    assert.equal(reopened.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions").get().count, 1);
    assert.equal(reopened.prepare("SELECT COUNT(*) AS count FROM offline_vouchers").get().count, 1);
    assert.deepEqual(reopened.prepare("SELECT event_type FROM offline_sync_error_events ORDER BY rowid").all()
      .map((event) => event.event_type), [
        "access_failure", "reconciliation_not_found", "access_failure",
        "reconciliation_not_found", "sync_succeeded",
      ]);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("repeated proven 401s retain eligibility but a generic second 401 exhausts it", async () => {
  for (const genericSecond of [false, true]) {
    const env = createEnvironment(); await env.migrate("user-A");
    await env.repository.queueOfflineVoucherCreate(syncVoucher("cycles", "000000000001", "000000000002"));
    env.state.appMode.mode = "online";
    const db = env.open("user-A");
    let uploads = 0;
    const first = loadSyncService(env, async () => { uploads++; throw preCreateAuthError(); });
    await first.syncPendingSaleOrders("user-A", "company-A");
    const rejected = loadSyncService(env, async () => {
      uploads++;
      throw genericSecond ? structuredError(401, "SALE_ORDER_ACCESS_REQUIRED",
        "access_required", "definite_rejection") : preCreateAuthError();
    }, async (_, payload) => verification("not_found", payload));
    await rejected.syncPendingSaleOrders("user-A", "company-A");
    const third = loadSyncService(env, async (payload) => {
      uploads++;
      if (genericSecond) throw new Error("untrusted retry was dispatched");
      throw preCreateAuthError();
    }, async (_, payload) => verification("not_found", payload));
    const result = await third.syncPendingSaleOrders("user-A", "company-A");
    assert.equal(result.reason, genericSecond ? "manual_review" : "access_changed");
    assert.equal(uploads, genericSecond ? 2 : 3);
    assert.deepEqual({ ...db.prepare("SELECT attempt_count, retry_eligibility FROM sync_outbox").get() },
      genericSecond ? { attempt_count: 2, retry_eligibility: 0 }
        : { attempt_count: 3, retry_eligibility: 1 });
  }
});

test("eligible retry claim consumes eligibility atomically and crash cannot regrant it", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(syncVoucher("claim", "000000000001", "000000000002"));
  env.state.appMode.mode = "online";
  await loadSyncService(env, async () => { throw preCreateAuthError(); })
    .syncPendingSaleOrders("user-A", "company-A");
  const db = env.open("user-A");
  const job = await env.repository.getNextSaleOrderSyncJob("user-A", "company-A");
  env.setFailOutboxUpdate(true);
  await assert.rejects(env.repository.beginSaleOrderSyncAttempt(job, true), /outbox update failed/);
  env.setFailOutboxUpdate(false);
  assert.deepEqual({ ...db.prepare("SELECT status, attempt_count, retry_eligibility FROM sync_outbox").get() },
    { status: "uncertain", attempt_count: 1, retry_eligibility: 1 });
  await env.repository.beginSaleOrderSyncAttempt(job, true);
  assert.deepEqual({ ...db.prepare("SELECT status, attempt_count, retry_eligibility FROM sync_outbox").get() },
    { status: "syncing", attempt_count: 2, retry_eligibility: 0 });
  let uploads = 0;
  const restarted = loadSyncService(env, async () => { uploads++; },
    async (_, payload) => verification("not_found", payload));
  assert.equal((await restarted.syncPendingSaleOrders("user-A", "company-A")).reason, "manual_review");
  assert.equal(uploads, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_submission_attempts").get().count, 2);
});

test("marked auth rejection still resolves matched, conflict, and unverifiable before Create", async () => {
  for (const outcome of ["matched", "conflicting", "unverifiable"]) {
    const env = createEnvironment(); await env.migrate("user-A");
    await env.repository.queueOfflineVoucherCreate(syncVoucher(outcome, "000000000001", "000000000002"));
    env.state.appMode.mode = "online";
    await loadSyncService(env, async () => { throw preCreateAuthError(); })
      .syncPendingSaleOrders("user-A", "company-A");
    let uploads = 0;
    const resumed = loadSyncService(env, async () => { uploads++; },
      async (_, payload) => verification(outcome, payload));
    await resumed.syncPendingSaleOrders("user-A", "company-A");
    assert.equal(uploads, 0);
    const db = env.open("user-A");
    assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status,
      outcome === "matched" ? "synced" : "manual_review");
    assert.equal(db.prepare("SELECT attempt_count FROM sync_outbox").get().attempt_count, 1);
    assert.equal(db.prepare("SELECT retry_eligibility FROM sync_outbox").get().retry_eligibility, 0);
  }
});

test("post-claim access loss before dispatch is recoverable after reconciliation", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(syncVoucher("local-auth", "000000000001", "000000000002"));
  env.state.appMode.mode = "online";
  const originalClaim = env.repository.beginSaleOrderSyncAttempt;
  env.repository.beginSaleOrderSyncAttempt = async (...args) => {
    await originalClaim(...args);
    env.state.company.selectedCompany._id = "company-B";
    env.state.authGeneration = 1;
  };
  let uploads = 0;
  const blocked = loadSyncService(env, async () => { uploads++; });
  assert.equal((await blocked.syncPendingSaleOrders("user-A", "company-A")).reason, "access_changed");
  assert.equal(uploads, 0);
  env.repository.beginSaleOrderSyncAttempt = originalClaim;
  env.state.company.selectedCompany._id = "company-A";
  env.state.authGeneration = 2;
  const db = env.open("user-A");
  assert.deepEqual({ ...db.prepare("SELECT attempt_count, retry_eligibility FROM sync_outbox").get() },
    { attempt_count: 1, retry_eligibility: 1 });
  const resumed = loadSyncService(env, async (payload) => {
    uploads++; return confirmedResponse(payload);
  }, async (_, payload) => verification("not_found", payload));
  assert.equal((await resumed.syncPendingSaleOrders("user-A", "company-A")).syncedCount, 1);
  assert.equal(uploads, 1);
});

test("access loss before claim does not create an attempt or an eligibility flag", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  await env.repository.queueOfflineVoucherCreate(syncVoucher("preclaim", "000000000001", "000000000002"));
  env.state.appMode.mode = "online";
  const originalNext = env.repository.getNextSaleOrderSyncJob;
  env.repository.getNextSaleOrderSyncJob = async (...args) => {
    const job = await originalNext(...args);
    env.state.company.selectedCompany._id = "company-B";
    return job;
  };
  let uploads = 0;
  const service = loadSyncService(env, async () => { uploads++; });
  assert.equal((await service.syncPendingSaleOrders("user-A", "company-A")).reason, "access_changed");
  assert.equal(uploads, 0);
  const db = env.open("user-A");
  assert.deepEqual({ ...db.prepare("SELECT status, attempt_count, retry_eligibility FROM sync_outbox").get() },
    { status: "pending", attempt_count: 0, retry_eligibility: 0 });
});

test("offline voucher collision reconciles identity before moving to manual review", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const input = syncVoucher("collision", "000000000001", "000000000002");
  await env.repository.queueOfflineVoucherCreate(input);
  env.state.appMode.mode = "online";
  const service = loadSyncService(env, async () => { throw structuredError(
    409, "SALE_ORDER_OFFLINE_VOUCHER_CONFLICT", "manual_review", "definite_rejection",
  ); }, async (_, payload) => verification("conflicting", payload));
  assert.deepEqual(JSON.parse(JSON.stringify(await service.syncPendingSaleOrders("user-A", "company-A"))),
    { status: "complete", syncedCount: 0 });
  const db = env.open("user-A");
  const revision = db.prepare("SELECT * FROM offline_submission_revisions").get();
  assert.equal(revision.status, "manual_review");
  assert.equal(revision.request_id, input.requestId);
  assert.equal(revision.payload_json, input.payloadJson);
  assert.equal(revision.attempt_count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_submission_attempts").get().count, 1);
  assert.equal((await env.repository.getNextSaleOrderSyncJob("user-A", "company-A")), null);
});

test("401 upload and 409 response preserve the claimed request for verification", async () => {
  for (const status of [401, 409]) {
    const env = createEnvironment(); await env.migrate("user-A");
    const input = syncVoucher("first", "000000000001", "000000000002");
    await env.repository.queueOfflineVoucherCreate(input);
    env.state.appMode.mode = "online";
    const service = loadSyncService(env, async () => { throw { response: { status } }; });
    assert.equal((await service.syncPendingSaleOrders("user-A", "company-A")).reason,
      status === 401 ? "access_changed" : "upload_uncertain");
    const db = env.open("user-A");
    assert.equal(db.prepare("SELECT attempt_count FROM sync_outbox").get().attempt_count, 1);
    assert.equal(db.prepare("SELECT payload_json FROM offline_vouchers").get().payload_json, input.payloadJson);
    assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status,
      "uncertain");
  }
});

test("uncertain migration retains populated voucher, outbox, keys, and indexes", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const migrations = [
    ["009_create_offline_vouchers.ts", "createOfflineVouchers"],
    ["010_track_outbox_attempts.ts", "trackOutboxAttempts"],
    ["011_add_voucher_cancellation.ts", "addVoucherCancellation"],
    ["012_add_voucher_synced_at.ts", "addVoucherSyncedAt"],
  ];
  for (const [file, name] of migrations) {
    const migration = loadTypeScript(`../src/offline/database/migrations/${file}`, {});
    await migration[name].up({ execAsync: async (sql) => db.exec(sql) });
  }
  const input = syncVoucher("legacy", "000000000001", "000000000002");
  db.prepare(`INSERT INTO offline_vouchers
    (local_id,user_id,company_id,voucher_type,request_id,voucher_date,amount,
     payload_json,display_snapshot_json,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(input.localId, input.userId, input.companyId,
      input.voucherType, input.requestId, input.voucherDate, input.amount,
      input.payloadJson, input.displaySnapshotJson, "2026-11-11", "2026-11-11");
  db.prepare(`INSERT INTO sync_outbox
    (id,voucher_local_id,voucher_type,operation,created_at,updated_at)
    VALUES (?,?,?,'create',?,?)`).run(input.outboxId, input.localId, input.voucherType,
      "2026-11-11", "2026-11-11");
  db.exec("BEGIN");
  const upgrade = loadTypeScript("../src/offline/database/migrations/013_add_voucher_uncertain_status.ts", {});
  await upgrade.addVoucherUncertainStatus.up({ execAsync: async (sql) => db.exec(sql) });
  db.exec("UPDATE offline_vouchers SET sync_status = 'uncertain'");
  db.exec("UPDATE sync_outbox SET status = 'uncertain', attempt_count = 1");
  const reviewUpgrade = loadTypeScript("../src/offline/database/migrations/014_add_voucher_manual_review.ts", {});
  await reviewUpgrade.addVoucherManualReview.up({ execAsync: async (sql) => db.exec(sql) });
  db.exec("COMMIT");
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
  assert.equal(db.prepare("SELECT payload_json FROM offline_vouchers").get().payload_json, input.payloadJson);
  assert.equal(db.prepare("SELECT attempt_count FROM sync_outbox").get().attempt_count, 1);
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "uncertain");
  db.exec("UPDATE offline_vouchers SET sync_status = 'uncertain'");
  db.exec("UPDATE sync_outbox SET status = 'uncertain'");
  db.exec("UPDATE offline_vouchers SET sync_status = 'manual_review'");
  db.exec("UPDATE sync_outbox SET status = 'manual_review', error_details = '{\"outcome\":\"conflict\"}'");
  assert.throws(() => db.prepare(`INSERT INTO sync_outbox
    (id,voucher_local_id,voucher_type,operation,created_at,updated_at)
    VALUES (?,?,?,'create',?,?)`).run("duplicate", input.localId, input.voucherType,
      "2026-11-11", "2026-11-11"));
  db.close();
});

test("read-only sync summary and order rows stay scoped to the selected company", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const inputs = [
    syncVoucher("pending", "000000000001", "000000000002"),
    syncVoucher("synced", "000000000003", "000000000004"),
    syncVoucher("uncertain", "000000000005", "000000000006"),
    syncVoucher("failed", "000000000007", "000000000008"),
    syncVoucher("review", "000000000009", "000000000010"),
    syncVoucher("cancelled", "000000000011", "000000000012"),
  ];
  for (const input of inputs) await env.repository.queueOfflineVoucherCreate(input);
  const db = env.open("user-A");
  db.exec("UPDATE offline_vouchers SET sync_status = 'synced', server_voucher_number = 'SO-42' WHERE request_id = 'synced'");
  db.exec("UPDATE sync_outbox SET status = 'synced' WHERE voucher_local_id = (SELECT local_id FROM offline_vouchers WHERE request_id = 'synced')");
  db.exec("UPDATE offline_vouchers SET sync_status = 'syncing' WHERE request_id = 'uncertain'");
  db.exec("UPDATE sync_outbox SET status = 'syncing', attempt_count = 1 WHERE voucher_local_id = (SELECT local_id FROM offline_vouchers WHERE request_id = 'uncertain')");
  db.exec("UPDATE offline_vouchers SET sync_status = 'failed' WHERE request_id = 'failed'");
  db.exec("UPDATE sync_outbox SET status = 'failed' WHERE voucher_local_id = (SELECT local_id FROM offline_vouchers WHERE request_id = 'failed')");
  db.exec("UPDATE offline_vouchers SET sync_status = 'manual_review' WHERE request_id = 'review'");
  db.prepare("UPDATE sync_outbox SET status = 'manual_review', error_details = ? WHERE voucher_local_id = ?")
    .run(JSON.stringify({ response: { data: { outcome: "conflict" } } }), inputs[4].localId);
  db.exec("UPDATE offline_vouchers SET voucher_status = 'cancelled' WHERE request_id = 'cancelled'");
  db.exec("UPDATE sync_outbox SET status = 'cancelled' WHERE voucher_local_id = (SELECT local_id FROM offline_vouchers WHERE request_id = 'cancelled')");
  env.state.appMode.mode = "online";
  const summary = await env.repository.getTransactionSyncSummary("user-A", "company-A");
  assert.deepEqual(JSON.parse(JSON.stringify(summary)), {
    pending: 1, synced: 1, uncertain: 1, needsAttention: 2, saleOrderCount: 6,
  });
  const rows = await env.repository.listSaleOrderSyncRows("user-A", "company-A");
  assert.equal(rows.length, 6);
  const byId = new Map(rows.map((row) => [row.localId, row]));
  assert.equal(byId.get(inputs[1].localId).voucherNumber, "SO-42");
  assert.equal(byId.get(inputs[2].localId).status, "uncertain");
  assert.equal(byId.get(inputs[3].localId).reason, "Server rejected this order. Review its details.");
  assert.equal(byId.get(inputs[4].localId).reason, "Server request conflicts with this saved order.");
  assert.equal(byId.get(inputs[5].localId).status, "cancelled");
  db.prepare("UPDATE sync_outbox SET error_details = ? WHERE voucher_local_id = ?")
    .run(JSON.stringify({ response: { data: { outcome: "unverifiable" } } }), inputs[4].localId);
  const revisedRows = await env.repository.listSaleOrderSyncRows("user-A", "company-A");
  assert.equal(revisedRows.find((row) => row.localId === inputs[4].localId)?.reason,
    "Server could not verify this saved order.");
  env.state.appMode.mode = "offline";
  assert.equal((await env.repository.getTransactionSyncSummary("user-A", "company-A")).saleOrderCount, 6);
  assert.equal((await env.repository.listSaleOrderSyncRows("user-A", "company-A")).length, 6);
  env.state.appMode.mode = "online";
  env.state.company.selectedCompany._id = "company-B";
  env.state.appMode.companyId = "company-B";
  assert.equal((await env.repository.getTransactionSyncSummary("user-A", "company-B")).saleOrderCount, 0);
  assert.equal((await env.repository.listSaleOrderSyncRows("user-A", "company-B")).length, 0);
  await assert.rejects(env.repository.listSaleOrderSyncRows("user-A", "company-A"), /not authorized/);
  await assert.rejects(env.repository.getTransactionSyncSummary("user-B", "company-B"), /No offline database/);
});

function correctionService(repository, verify, uuids, createSaleOrder = async () => {
  throw new Error("Unexpected Sale Order Create request.");
}) {
  let uuidIndex = 0;
  return loadTypeScript("../src/offline/vouchers/offlineSaleOrderCorrection.service.ts", {
    "expo-crypto": { randomUUID: () => uuids[uuidIndex++] },
    "@/offline/vouchers/offlineVoucherRepository": repository,
    "@/offline/vouchers/offlineSaleOrderCreate.service": {
      prepareOfflineSaleOrderAttempt: (userId, companyId, draft, localId, outboxId, offlineCreatedAt) => ({
        localId, outboxId, userId, companyId, voucherType: "sale_order", requestId: draft.requestId,
        voucherDate: draft.transactionDate ?? "2026-11-12",
        amount: draft.additionalChargeTotals?.finalAmount ?? 240,
        payloadJson: JSON.stringify({ request_id: draft.requestId, cmp_id: companyId, cmpId: companyId,
          offline_voucher_id: localId, creation_source: "offline", offline_created_at: offlineCreatedAt,
          series_id: draft.selectedSeries?._id, selectedSeries: draft.selectedSeries,
          items: draft.items ?? [], additionalCharges: draft.additionalCharges ?? [],
          finalAmount: draft.additionalChargeTotals?.finalAmount }),
        displaySnapshotJson: JSON.stringify({ corrected: true }),
      }),
    },
    "@/offline/vouchers/offlineSaleOrderRead.service": {
      getOfflineSaleOrderDetail: async () => ({ saleOrder: {}, requestId: "request-1" }),
    },
    "@/offline/vouchers/saleOrderSyncErrorClassification": {
      storedSaleOrderErrorMetadata: (details) => {
        try { return { code: JSON.parse(details ?? "null")?.classification?.code ?? null }; }
        catch { return { code: null }; }
      },
    },
    "@/services/saleOrder.service": { saleOrderService: {
      verifySaleOrderForSync: verify,
      createSaleOrder,
    } },
  });
}

async function failedCorrectionFixture(overrides = {}, databasePath) {
  const env = createEnvironment(databasePath); await env.migrate("user-A");
  const input = voucher({
    payloadJson: JSON.stringify({ request_id: "request-1", cmp_id: "company-A", cmpId: "company-A",
      offline_voucher_id: "00000000-0000-4000-8000-000000000001", creation_source: "offline",
      offline_created_at: "2026-11-11T10:00:00.000Z", items: [] }),
    ...overrides,
  });
  await env.repository.queueOfflineVoucherCreate(input);
  env.state.appMode.mode = "online";
  const db = env.open("user-A");
  db.prepare("UPDATE offline_vouchers SET created_at = ?, sync_status = 'failed' WHERE local_id = ?")
    .run("2026-11-11T10:00:00.001Z", input.localId);
  const errorDetails = env.errorClassification.serializeSaleOrderSyncError(
    env.errorClassification.classifySaleOrderCreateError(structuredError(
      422, "SALE_ORDER_INVALID_VALUES", "user_correctable", "definite_rejection",
    )),
    structuredError(422, "SALE_ORDER_INVALID_VALUES", "user_correctable", "definite_rejection"),
  );
  db.prepare("UPDATE sync_outbox SET status = 'failed', attempt_count = 1, error_details = ? WHERE id = ?")
    .run(errorDetails, input.outboxId);
  return { env, input, db };
}

test("cross-user and switched-company access cannot read, sync, or correct another scoped order", async () => {
  const { env, input, db } = await failedCorrectionFixture();
  const originalVoucher = db.prepare(`SELECT request_id, payload_json, sync_status
    FROM offline_vouchers WHERE local_id = ?`).get(input.localId);
  const originalRevisionCount = db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions").get().count;
  const originalOutboxCount = db.prepare("SELECT COUNT(*) AS count FROM sync_outbox").get().count;
  let verificationCalls = 0;
  let uploadCalls = 0;
  const service = correctionService(env.repository, async () => {
    verificationCalls += 1;
    throw new Error("Cross-scope correction reached reconciliation.");
  }, []);
  const syncService = loadSyncService(env, async () => {
    uploadCalls += 1;
    throw new Error("Cross-scope sync reached upload.");
  });

  env.setActiveUser("user-B");
  await env.migrate("user-B");
  env.state.auth.user._id = "user-B";
  env.state.appMode.userId = "user-B";
  assert.equal((await env.repository.listSaleOrderSyncRows("user-B", "company-A")).length, 0);
  assert.deepEqual(
    JSON.parse(JSON.stringify(await syncService.syncPendingSaleOrders("user-B", "company-A"))),
    { status: "complete", syncedCount: 0 },
  );
  await assert.rejects(
    service.correctFailedOfflineSaleOrder("user-B", "company-A", input.localId, { items: [], additionalCharges: [] }),
    /Only the latest active Failed Sale Order revision can be corrected/,
  );

  env.setActiveUser("user-A");
  env.state.auth.user._id = "user-A";
  env.state.appMode.userId = "user-A";
  env.state.company.selectedCompany._id = "company-B";
  env.state.appMode.companyId = "company-B";
  assert.equal((await env.repository.listSaleOrderSyncRows("user-A", "company-B")).length, 0);
  assert.deepEqual(
    JSON.parse(JSON.stringify(await syncService.syncPendingSaleOrders("user-A", "company-B"))),
    { status: "complete", syncedCount: 0 },
  );
  await assert.rejects(
    service.correctFailedOfflineSaleOrder("user-A", "company-B", input.localId, { items: [], additionalCharges: [] }),
    /Only the latest active Failed Sale Order revision can be corrected/,
  );

  assert.equal(verificationCalls, 0);
  assert.equal(uploadCalls, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions").get().count, originalRevisionCount);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sync_outbox").get().count, originalOutboxCount);
  assert.deepEqual({ ...db.prepare(`SELECT request_id, payload_json, sync_status
    FROM offline_vouchers WHERE local_id = ?`).get(input.localId) }, { ...originalVoucher });

  env.state.company.selectedCompany._id = "company-A";
  env.state.appMode.companyId = "company-A";
  const allowed = await service.getFailedOfflineSaleOrderForCorrection(
    "user-A", "company-A", input.localId,
  );
  assert.equal(allowed.requestId, input.requestId);
});

test("one corrected voucher keeps a stable total through Failed, Pending, Uncertain, and Synced", async () => {
  const { env, input, db } = await failedCorrectionFixture();
  const summary = () => env.repository.getTransactionSyncSummary("user-A", "company-A");
  assert.deepEqual(JSON.parse(JSON.stringify(await summary())), {
    pending: 0,
    synced: 0,
    uncertain: 0,
    needsAttention: 1,
    saleOrderCount: 1,
  });

  const correction = correctionService(env.repository, async () => ({ status: 200, body: {
    success: true, data: { outcome: "not_found", exists: false, transaction_type: "sale_order" },
  } }), ["00000000-0000-4000-8000-000000000701", "00000000-0000-4000-8000-000000000702"]);
  assert.equal((await correction.correctFailedOfflineSaleOrder(
    "user-A", "company-A", input.localId, { items: [], additionalCharges: [] },
  )).status, "corrected");
  assert.deepEqual(JSON.parse(JSON.stringify(await summary())), {
    pending: 1,
    synced: 0,
    uncertain: 0,
    needsAttention: 0,
    saleOrderCount: 1,
  });
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions").get().count, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sync_outbox").get().count, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sync_outbox WHERE operation = 'create'").get().count, 1);

  const lost = loadSyncService(env, async () => { throw new Error("response lost"); });
  assert.equal((await lost.syncPendingSaleOrders("user-A", "company-A")).reason, "upload_uncertain");
  assert.deepEqual(JSON.parse(JSON.stringify(await summary())), {
    pending: 0,
    synced: 0,
    uncertain: 1,
    needsAttention: 0,
    saleOrderCount: 1,
  });
  assert.equal((await env.repository.listSaleOrderSyncRows("user-A", "company-A"))[0].status, "uncertain");

  const recovered = loadSyncService(env, async () => { throw new Error("unexpected upload"); },
    async (_, payload) => verification("matched", payload, {
      offline_voucher_id: input.localId,
    }));
  assert.equal((await recovered.syncPendingSaleOrders("user-A", "company-A")).syncedCount, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(await summary())), {
    pending: 0,
    synced: 1,
    uncertain: 0,
    needsAttention: 0,
    saleOrderCount: 1,
  });
  assert.equal((await env.repository.listSaleOrderSyncRows("user-A", "company-A"))[0].status, "synced");
});

test("correction reconciles not_found then atomically supersedes the failed revision", async () => {
  const { env, input, db } = await failedCorrectionFixture();
  const service = correctionService(env.repository, async () => ({ status: 200,
    body: { success: true, data: { outcome: "not_found", exists: false, transaction_type: "sale_order",
      request_may_be_in_flight: true } },
  }), ["00000000-0000-4000-8000-000000000101", "00000000-0000-4000-8000-000000000102"]);
  const result = await service.correctFailedOfflineSaleOrder("user-A", "company-A", input.localId, { items: [], additionalCharges: [] });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    status: "corrected", requestId: "00000000-0000-4000-8000-000000000101", revisionNumber: 2,
  });
  const revisions = db.prepare(`SELECT outbox_id, request_id, status, active, revision_number
    FROM offline_submission_revisions ORDER BY revision_number`).all();
  assert.deepEqual(JSON.parse(JSON.stringify(revisions)), [
    { outbox_id: input.outboxId, request_id: "request-1", status: "failed", active: 0, revision_number: 1 },
    { outbox_id: "00000000-0000-4000-8000-000000000102", request_id: "00000000-0000-4000-8000-000000000101", status: "pending", active: 1, revision_number: 2 },
  ]);
  assert.equal(db.prepare("SELECT operation FROM sync_outbox WHERE id = ?").get(input.outboxId).operation, "superseded");
  const current = db.prepare("SELECT request_id, sync_status, created_at FROM offline_vouchers WHERE local_id = ?").get(input.localId);
  assert.equal(current.request_id, result.requestId);
  assert.equal(current.sync_status, "pending");
  assert.equal(current.created_at, "2026-11-11T10:00:00.001Z");
  assert.equal(JSON.parse(db.prepare("SELECT payload_json FROM offline_vouchers WHERE local_id = ?").get(input.localId).payload_json)
    .offline_created_at, "2026-11-11T10:00:00.000Z");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sync_outbox WHERE voucher_local_id = ? AND operation = 'create'")
    .get(input.localId).count, 1);
});

test("series and charge correction freezes the selected masters and recalculated amount", async () => {
  const { env, input, db } = await failedCorrectionFixture();
  const service = correctionService(env.repository, async () => ({ status: 200,
    body: { success: true, data: {
      outcome: "not_found", exists: false, transaction_type: "sale_order",
    } },
  }), ["00000000-0000-4000-8000-000000000801", "00000000-0000-4000-8000-000000000802"]);
  const draft = {
    transactionDate: "2026-11-20",
    selectedSeries: { _id: "replacement-series", seriesName: "Replacement" },
    items: [{ id: "product-1", _id: "local-row", billedQty: 1, rate: 200 }],
    additionalCharges: [{
      additionalChargeId: "replacement-charge", _id: "saved-row", option: "New Freight",
      value: "25", finalValue: 29.5,
    }],
    additionalChargeTotals: { finalAmount: 229.5 },
  };
  const result = await service.correctFailedOfflineSaleOrder(
    "user-A", "company-A", input.localId, draft,
  );
  assert.equal(result.status, "corrected");
  const voucher = db.prepare(`SELECT local_id, request_id, payload_json, amount, sync_status
    FROM offline_vouchers WHERE local_id = ?`).get(input.localId);
  const payload = JSON.parse(voucher.payload_json);
  assert.equal(voucher.local_id, input.localId);
  assert.equal(voucher.request_id, "00000000-0000-4000-8000-000000000801");
  assert.equal(voucher.amount, 229.5);
  assert.equal(voucher.sync_status, "pending");
  assert.equal(payload.series_id, "replacement-series");
  assert.equal(payload.additionalCharges.length, 1);
  assert.equal(payload.additionalCharges[0].additionalChargeId, "replacement-charge");
  assert.equal(payload.additionalCharges[0]._id, "replacement-charge");
  assert.equal(payload.finalAmount, 229.5);
  assert.equal(payload.offline_voucher_id, input.localId);
  assert.equal(payload.offline_created_at, "2026-11-11T10:00:00.000Z");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_vouchers").get().count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions").get().count, 2);
});

test("valid product replacement moves Failed to Pending to Synced without duplicate Create", async () => {
  const { env, input, db } = await failedCorrectionFixture();
  const correction = correctionService(env.repository, async () => ({ status: 200,
    body: { success: true, data: {
      outcome: "not_found", exists: false, transaction_type: "sale_order",
    } },
  }), ["00000000-0000-4000-8000-000000000901", "00000000-0000-4000-8000-000000000902"]);
  const result = await correction.correctFailedOfflineSaleOrder(
    "user-A", "company-A", input.localId,
    {
      transactionDate: "2026-11-20",
      selectedSeries: { _id: "series-1", seriesName: "SO" },
      items: [{ id: "replacement-product", name: "Replacement Product", billedQty: 1, rate: 200 }],
      additionalCharges: [],
      additionalChargeTotals: { finalAmount: 200 },
    },
  );
  assert.equal(result.status, "corrected");
  assert.equal(db.prepare("SELECT sync_status FROM offline_vouchers WHERE local_id = ?")
    .get(input.localId).sync_status, "pending");

  const uploadedRequestIds = [];
  const sync = loadSyncService(env, async (payload) => {
    uploadedRequestIds.push(payload.request_id);
    const response = confirmedResponse(payload);
    response.body.data.saleOrder.offline_voucher_id = payload.offline_voucher_id;
    return response;
  });
  assert.equal((await sync.syncPendingSaleOrders("user-A", "company-A")).syncedCount, 1);
  assert.equal((await sync.syncPendingSaleOrders("user-A", "company-A")).syncedCount, 0);
  assert.deepEqual(uploadedRequestIds, ["00000000-0000-4000-8000-000000000901"]);
  const saved = db.prepare(`SELECT local_id, sync_status, request_id, payload_json
    FROM offline_vouchers WHERE local_id = ?`).get(input.localId);
  assert.equal(saved.local_id, input.localId);
  assert.equal(saved.sync_status, "synced");
  assert.equal(saved.request_id, "00000000-0000-4000-8000-000000000901");
  assert.equal(JSON.parse(saved.payload_json).items[0].id, "replacement-product");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_vouchers").get().count, 1);
  assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM sync_outbox
    WHERE voucher_local_id = ? AND operation = 'create'`).get(input.localId).count, 1);
});

test("multiple corrections retain frozen revisions and associate attempts with the correct revision", async () => {
  const { env, input, db } = await failedCorrectionFixture();
  const firstCorrection = correctionService(env.repository, async () => ({ status: 200, body: {
    success: true, data: { outcome: "not_found", exists: false, transaction_type: "sale_order" },
  } }), ["00000000-0000-4000-8000-000000000501", "00000000-0000-4000-8000-000000000502"]);
  const firstResult = await firstCorrection.correctFailedOfflineSaleOrder(
    "user-A", "company-A", input.localId, { items: [], additionalCharges: [] },
  );
  assert.deepEqual(JSON.parse(JSON.stringify(firstResult)), {
    status: "corrected",
    requestId: "00000000-0000-4000-8000-000000000501",
    revisionNumber: 2,
  });

  db.prepare("UPDATE offline_vouchers SET sync_status = 'failed' WHERE local_id = ?")
    .run(input.localId);
  db.prepare(`UPDATE sync_outbox SET status = 'failed', attempt_count = 1,
    error_details = ? WHERE id = ?`)
    .run(env.errorClassification.serializeSaleOrderSyncError(
      env.errorClassification.classifySaleOrderCreateError(structuredError(
        422, "SALE_ORDER_INVALID_VALUES", "user_correctable", "definite_rejection",
      )),
      structuredError(422, "SALE_ORDER_INVALID_VALUES", "user_correctable", "definite_rejection"),
    ), "00000000-0000-4000-8000-000000000502");
  const frozenBeforeSecondCorrection = db.prepare(`SELECT revision_number, payload_json
    FROM offline_submission_revisions ORDER BY revision_number`).all().map((row) => ({ ...row }));

  const secondCorrection = correctionService(env.repository, async () => ({ status: 200, body: {
    success: true, data: { outcome: "not_found", exists: false, transaction_type: "sale_order" },
  } }), ["00000000-0000-4000-8000-000000000503", "00000000-0000-4000-8000-000000000504"]);
  const secondResult = await secondCorrection.correctFailedOfflineSaleOrder(
    "user-A", "company-A", input.localId, { items: [], additionalCharges: [] },
  );
  assert.deepEqual(JSON.parse(JSON.stringify(secondResult)), {
    status: "corrected",
    requestId: "00000000-0000-4000-8000-000000000503",
    revisionNumber: 3,
  });

  const revisions = db.prepare(`SELECT outbox_id, voucher_local_id, request_id, payload_json,
    status, attempt_count, active, revision_number
    FROM offline_submission_revisions ORDER BY revision_number`).all().map((row) => ({ ...row }));
  assert.equal(revisions.length, 3);
  assert.deepEqual(revisions.map((revision) => revision.request_id), [
    input.requestId,
    "00000000-0000-4000-8000-000000000501",
    "00000000-0000-4000-8000-000000000503",
  ]);
  assert.equal(new Set(revisions.map((revision) => revision.request_id)).size, 3);
  assert.equal(revisions[0].payload_json, input.payloadJson);
  assert.deepEqual(revisions.map((revision) => revision.voucher_local_id), [
    input.localId, input.localId, input.localId,
  ]);
  for (const revision of revisions) {
    const payload = JSON.parse(revision.payload_json);
    assert.equal(payload.offline_voucher_id, input.localId);
    assert.equal(payload.offline_created_at, "2026-11-11T10:00:00.000Z");
  }
  assert.deepEqual(revisions.slice(0, 2).map((revision) => ({
    revision_number: revision.revision_number,
    payload_json: revision.payload_json,
  })), frozenBeforeSecondCorrection);
  assert.deepEqual(revisions.map((revision) => revision.active), [0, 0, 1]);
  assert.deepEqual(revisions.map((revision) => revision.attempt_count), [1, 1, 0]);

  const outboxes = db.prepare(`SELECT id, operation, status FROM sync_outbox
    WHERE voucher_local_id = ? ORDER BY created_at, id`).all(input.localId).map((row) => ({ ...row }));
  assert.equal(outboxes.length, 3);
  assert.equal(outboxes.filter((outbox) => outbox.operation === "create").length, 1);
  assert.deepEqual(outboxes.filter((outbox) => outbox.operation === "superseded").map((outbox) => outbox.status),
    ["superseded", "superseded"]);

  const attempts = db.prepare(`SELECT r.revision_number, a.attempt_number, a.time_is_estimated
    FROM offline_submission_revisions r
    JOIN offline_submission_attempts a ON a.outbox_id = r.outbox_id
    ORDER BY r.revision_number, a.attempt_number`).all().map((row) => ({ ...row }));
  assert.deepEqual(attempts, [
    { revision_number: 1, attempt_number: 1, time_is_estimated: 0 },
    { revision_number: 2, attempt_number: 1, time_is_estimated: 0 },
  ]);

  const uploadedRequestIds = [];
  const syncService = loadSyncService(env, async (payload) => {
    uploadedRequestIds.push(payload.request_id);
    const response = confirmedResponse(payload);
    response.body.data.saleOrder.offline_voucher_id = payload.offline_voucher_id;
    return response;
  });
  assert.deepEqual(
    JSON.parse(JSON.stringify(await syncService.syncPendingSaleOrders("user-A", "company-A"))),
    { status: "complete", syncedCount: 1 },
  );
  assert.deepEqual(uploadedRequestIds, ["00000000-0000-4000-8000-000000000503"]);
  const attemptsAfterSync = db.prepare(`SELECT r.revision_number, a.attempt_number
    FROM offline_submission_revisions r
    JOIN offline_submission_attempts a ON a.outbox_id = r.outbox_id
    ORDER BY r.revision_number, a.attempt_number`).all().map((row) => ({ ...row }));
  assert.deepEqual(attemptsAfterSync, [
    { revision_number: 1, attempt_number: 1 },
    { revision_number: 2, attempt_number: 1 },
    { revision_number: 3, attempt_number: 1 },
  ]);
  const history = db.prepare(`SELECT event_type, revision_id, attempt_id
    FROM offline_sync_error_events ORDER BY rowid`).all().map((row) => ({ ...row }));
  assert.deepEqual(history, [
    { event_type: "reconciliation_not_found", revision_id: input.outboxId,
      attempt_id: `${input.outboxId}:1` },
    { event_type: "correction_saved", revision_id: "00000000-0000-4000-8000-000000000502",
      attempt_id: null },
    { event_type: "reconciliation_not_found", revision_id: "00000000-0000-4000-8000-000000000502",
      attempt_id: "00000000-0000-4000-8000-000000000502:1" },
    { event_type: "correction_saved", revision_id: "00000000-0000-4000-8000-000000000504",
      attempt_id: null },
    { event_type: "sync_succeeded", revision_id: "00000000-0000-4000-8000-000000000504",
      attempt_id: "00000000-0000-4000-8000-000000000504:1" },
  ]);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions WHERE active = 1").get().count, 1);
  assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM sync_outbox
    WHERE voucher_local_id = ? AND operation = 'create'`).get(input.localId).count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM pragma_foreign_key_check").get().count, 0);
});

test("migration 17 is additive, append-only, and does not invent historical events", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const input = voucher();
  await env.repository.queueOfflineVoucherCreate(input);
  const db = env.open("user-A");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_sync_error_events").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_vouchers").get().count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions").get().count, 1);
  assert.throws(() => db.prepare(`INSERT INTO offline_sync_error_events
    (event_id, voucher_local_id, event_type, safe_message, created_at)
    VALUES ('orphan', 'missing-voucher', 'upload_uncertain', 'Safe message', '2026-11-20')`).run(),
  /FOREIGN KEY/);
  db.prepare(`INSERT INTO offline_sync_error_events
    (event_id, voucher_local_id, revision_id, event_type, safe_message, created_at)
    VALUES ('event-1', ?, ?, 'correction_saved', 'Correction saved.', '2026-11-20')`)
    .run(input.localId, input.outboxId);
  assert.throws(() => db.prepare("UPDATE offline_sync_error_events SET safe_message = 'Changed'").run(),
    /append-only/);
  assert.throws(() => db.prepare("DELETE FROM offline_sync_error_events").run(), /append-only/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM pragma_foreign_key_check").get().count, 0);
});

test("failed correction activation rolls back every revision, voucher, and outbox change", async () => {
  const { env, input, db } = await failedCorrectionFixture();
  const before = {
    vouchers: db.prepare("SELECT * FROM offline_vouchers ORDER BY local_id").all().map((row) => ({ ...row })),
    outboxes: db.prepare("SELECT * FROM sync_outbox ORDER BY id").all().map((row) => ({ ...row })),
    revisions: db.prepare("SELECT * FROM offline_submission_revisions ORDER BY outbox_id").all().map((row) => ({ ...row })),
    attempts: db.prepare("SELECT * FROM offline_submission_attempts ORDER BY outbox_id, attempt_number").all().map((row) => ({ ...row })),
  };
  env.setFailOutboxUpdate(true);
  const service = correctionService(env.repository, async () => ({ status: 200, body: {
    success: true, data: { outcome: "not_found", exists: false, transaction_type: "sale_order" },
  } }), ["00000000-0000-4000-8000-000000000601", "00000000-0000-4000-8000-000000000602"]);

  await assert.rejects(
    service.correctFailedOfflineSaleOrder(
      "user-A", "company-A", input.localId, { items: [], additionalCharges: [] },
    ),
    /outbox update failed/,
  );

  const after = {
    vouchers: db.prepare("SELECT * FROM offline_vouchers ORDER BY local_id").all().map((row) => ({ ...row })),
    outboxes: db.prepare("SELECT * FROM sync_outbox ORDER BY id").all().map((row) => ({ ...row })),
    revisions: db.prepare("SELECT * FROM offline_submission_revisions ORDER BY outbox_id").all().map((row) => ({ ...row })),
    attempts: db.prepare("SELECT * FROM offline_submission_attempts ORDER BY outbox_id, attempt_number").all().map((row) => ({ ...row })),
  };
  assert.deepEqual(after, before);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions WHERE active = 1").get().count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sync_outbox WHERE operation = 'create'").get().count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM pragma_foreign_key_check").get().count, 0);
});

test("matched original submission becomes Synced without a new revision, identity, outbox job, or Create request", async () => {
  const matched = await failedCorrectionFixture();
  const originalVoucher = matched.db.prepare("SELECT * FROM offline_vouchers WHERE local_id = ?")
    .get(matched.input.localId);
  const originalOutbox = matched.db.prepare("SELECT * FROM sync_outbox WHERE id = ?")
    .get(matched.input.outboxId);
  const originalRevision = matched.db.prepare("SELECT * FROM offline_submission_revisions WHERE outbox_id = ?")
    .get(matched.input.outboxId);
  const verifyCalls = [];
  let createCalls = 0;
  const matchedService = correctionService(matched.env.repository, async (requestId, payload) => {
    verifyCalls.push({ requestId, payload: JSON.parse(JSON.stringify(payload)) });
    return { status: 200, body: {
      success: true, data: { outcome: "matched", exists: true, transaction_type: "sale_order", id: "server-1",
        voucher_number: "SO-1", request_id: "request-1", offline_voucher_id: matched.input.localId,
        creation_source: "offline", offline_created_at: "2026-11-11T10:00:00.000Z", synced_at: "2026-11-12T10:00:00.000Z" },
    } };
  }, [], async () => { createCalls += 1; });

  const result = await matchedService.correctFailedOfflineSaleOrder(
    "user-A", "company-A", matched.input.localId, { items: [], additionalCharges: [] },
  );

  assert.deepEqual(JSON.parse(JSON.stringify(result)), { status: "synced" });
  assert.deepEqual(verifyCalls, [{
    requestId: originalVoucher.request_id,
    payload: JSON.parse(originalVoucher.payload_json),
  }]);
  assert.equal(createCalls, 0);

  const savedVoucher = matched.db.prepare(`SELECT local_id, request_id, payload_json, sync_status,
      server_id, server_voucher_number, synced_at
    FROM offline_vouchers WHERE local_id = ?`).get(matched.input.localId);
  assert.deepEqual(JSON.parse(JSON.stringify(savedVoucher)), {
    local_id: originalVoucher.local_id,
    request_id: originalVoucher.request_id,
    payload_json: originalVoucher.payload_json,
    sync_status: "synced",
    server_id: "server-1",
    server_voucher_number: "SO-1",
    synced_at: "2026-11-12T10:00:00.000Z",
  });
  assert.equal(matched.db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions WHERE voucher_local_id = ?")
    .get(matched.input.localId).count, 1);
  assert.equal(matched.db.prepare("SELECT COUNT(*) AS count FROM sync_outbox WHERE voucher_local_id = ?")
    .get(matched.input.localId).count, 1);

  const savedRevision = matched.db.prepare("SELECT * FROM offline_submission_revisions WHERE outbox_id = ?")
    .get(matched.input.outboxId);
  assert.equal(savedRevision.outbox_id, originalRevision.outbox_id);
  assert.equal(savedRevision.request_id, originalRevision.request_id);
  assert.equal(savedRevision.revision_number, originalRevision.revision_number);
  assert.equal(savedRevision.active, originalRevision.active);
  const savedOutbox = matched.db.prepare("SELECT id, voucher_local_id, operation, status, attempt_count FROM sync_outbox WHERE id = ?")
    .get(matched.input.outboxId);
  assert.deepEqual(JSON.parse(JSON.stringify(savedOutbox)), {
    id: originalOutbox.id,
    voucher_local_id: originalOutbox.voucher_local_id,
    operation: originalOutbox.operation,
    status: "synced",
    attempt_count: originalOutbox.attempt_count,
  });
});

test("correction keeps conflicting failed revisions safe without creating a new job", async () => {

  const conflicting = await failedCorrectionFixture();
  const conflictService = correctionService(conflicting.env.repository, async () => ({ status: 200, body: {
    success: true, data: { outcome: "conflicting", exists: true, transaction_type: "sale_order" },
  } }), []);
  assert.equal((await conflictService.correctFailedOfflineSaleOrder("user-A", "company-A", conflicting.input.localId, { items: [], additionalCharges: [] })).status, "manual_review");
  assert.equal(conflicting.db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "manual_review");
});

test("legacy Failed correction preserves its frozen identity and cannot create a corrected revision", async () => {
  const legacy = await failedCorrectionFixture({ payloadJson: JSON.stringify({ request_id: "request-1", cmp_id: "company-A",
    creation_source: "offline", offline_created_at: "2026-11-11T10:00:00.000Z", items: [] }) });
  const originalVoucher = legacy.db.prepare("SELECT request_id, payload_json FROM offline_vouchers").get();
  const originalRevision = legacy.db.prepare(`SELECT outbox_id, request_id, payload_json,
    revision_number FROM offline_submission_revisions`).get();
  const legacyService = correctionService(legacy.env.repository, async () => ({ status: 200, body: {
    success: true, data: { outcome: "not_found", exists: false, transaction_type: "sale_order" },
  } }), []);
  const legacyResult = await legacyService.correctFailedOfflineSaleOrder("user-A", "company-A", legacy.input.localId, { items: [], additionalCharges: [] });
  assert.deepEqual(JSON.parse(JSON.stringify(legacyResult)), { status: "manual_review", reason: "legacy_identity" });
  const savedVoucher = legacy.db.prepare("SELECT request_id, payload_json, sync_status FROM offline_vouchers").get();
  assert.deepEqual({ ...savedVoucher }, {
    request_id: originalVoucher.request_id,
    payload_json: originalVoucher.payload_json,
    sync_status: "manual_review",
  });
  const savedRevision = legacy.db.prepare(`SELECT outbox_id, request_id, payload_json, status,
    active, revision_number FROM offline_submission_revisions`).get();
  assert.deepEqual({ ...savedRevision }, {
    outbox_id: originalRevision.outbox_id,
    request_id: originalRevision.request_id,
    payload_json: originalRevision.payload_json,
    status: "manual_review",
    active: 1,
    revision_number: originalRevision.revision_number,
  });
  assert.equal(legacy.db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions").get().count, 1);
  assert.equal(legacy.db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions WHERE active = 1").get().count, 1);
  assert.equal(legacy.db.prepare("SELECT COUNT(*) AS count FROM sync_outbox").get().count, 1);
  assert.equal(legacy.db.prepare("SELECT COUNT(*) AS count FROM sync_outbox WHERE operation = 'create'").get().count, 1);
});

test("correction blocks network failures and duplicate stale correction attempts", async () => {
  const network = await failedCorrectionFixture();
  const failingService = correctionService(network.env.repository, async () => { throw new Error("offline"); }, []);
  await assert.rejects(failingService.correctFailedOfflineSaleOrder("user-A", "company-A", network.input.localId, { items: [], additionalCharges: [] }), /offline/);
  assert.equal(network.db.prepare("SELECT sync_status FROM offline_vouchers").get().sync_status, "failed");

  const concurrent = await failedCorrectionFixture();
  const service = correctionService(concurrent.env.repository, async () => ({ status: 200, body: {
    success: true, data: { outcome: "not_found", exists: false, transaction_type: "sale_order" },
  } }), ["00000000-0000-4000-8000-000000000201", "00000000-0000-4000-8000-000000000202",
    "00000000-0000-4000-8000-000000000203", "00000000-0000-4000-8000-000000000204"]);
  const outcomes = await Promise.allSettled([
    service.correctFailedOfflineSaleOrder("user-A", "company-A", concurrent.input.localId, { items: [], additionalCharges: [] }),
    service.correctFailedOfflineSaleOrder("user-A", "company-A", concurrent.input.localId, { items: [], additionalCharges: [] }),
  ]);
  assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1);
  assert.equal(concurrent.db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions WHERE active = 1").get().count, 1);
  assert.equal(concurrent.db.prepare("SELECT COUNT(*) AS count FROM sync_outbox WHERE operation = 'create'").get().count, 1);
});

test("corrected active revision survives an app restart without reviving the superseded job", async () => {
  const directory = mkdtempSync(join(tmpdir(), "offline-correction-test-"));
  const path = join(directory, "user.db");
  let reopened;
  try {
    const { env, input, db } = await failedCorrectionFixture({}, path);
    const service = correctionService(env.repository, async () => ({ status: 200, body: {
      success: true, data: { outcome: "not_found", exists: false, transaction_type: "sale_order" },
    } }), ["00000000-0000-4000-8000-000000000301", "00000000-0000-4000-8000-000000000302"]);
    await service.correctFailedOfflineSaleOrder("user-A", "company-A", input.localId, { items: [], additionalCharges: [] });
    db.close();
    reopened = new DatabaseSync(path);
    assert.equal(reopened.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions WHERE active = 1").get().count, 1);
    assert.equal(reopened.prepare("SELECT operation FROM sync_outbox WHERE id = ?").get(input.outboxId).operation, "superseded");
    assert.equal(reopened.prepare("SELECT COUNT(*) AS count FROM offline_sync_error_events").get().count, 2);
    assert.deepEqual(reopened.prepare("SELECT event_type FROM offline_sync_error_events ORDER BY rowid").all()
      .map((row) => row.event_type), ["reconciliation_not_found", "correction_saved"]);
  } finally {
    reopened?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("sync rows expose a safe stored rejection message and retain the legacy fallback", async () => {
  const env = createEnvironment(); await env.migrate("user-A");
  const detailed = voucher({ localId: "00000000-0000-4000-8000-000000000401", outboxId: "00000000-0000-4000-8000-000000000402", requestId: "failed-message" });
  const legacy = voucher({ localId: "00000000-0000-4000-8000-000000000403", outboxId: "00000000-0000-4000-8000-000000000404", requestId: "failed-legacy" });
  await env.repository.queueOfflineVoucherCreate(detailed);
  await env.repository.queueOfflineVoucherCreate(legacy);
  const db = env.open("user-A");
  db.prepare("UPDATE offline_vouchers SET sync_status = 'failed' WHERE local_id = ?").run(detailed.localId);
  db.prepare("UPDATE sync_outbox SET status = 'failed', error_details = ? WHERE id = ?").run(
    JSON.stringify({ kind: "server_rejection", response: { message: "Customer has been deleted. Choose an active customer." } }), detailed.outboxId,
  );
  db.prepare("UPDATE offline_vouchers SET sync_status = 'failed' WHERE local_id = ?").run(legacy.localId);
  db.prepare("UPDATE sync_outbox SET status = 'failed' WHERE id = ?").run(legacy.outboxId);
  env.state.appMode.mode = "online";
  const rows = await env.repository.listSaleOrderSyncRows("user-A", "company-A");
  const detailedRow = rows.find((row) => row.localId === detailed.localId);
  const legacyRow = rows.find((row) => row.localId === legacy.localId);
  assert.equal(detailedRow?.failureReason, "Customer has been deleted. Choose an active customer.");
  assert.equal(detailedRow?.reason, "Customer has been deleted. Choose an active customer.");
  assert.equal(legacyRow?.failureReason, null);
  assert.equal(legacyRow?.reason, "Server rejected this order. Review its details.");
});

test("changed production tax has a specific Manual Review reason", () => {
  const env = createEnvironment();
  const details = JSON.stringify({
    kind: "server_rejection",
    classification: { code: "SALE_ORDER_OFFLINE_TAX_CHANGED", category: "manual_review" },
  });
  assert.equal(env.repository.getSaleOrderManualReviewReason(details),
    "Saved tax differs from current records. Ask an administrator to review this order.");
});

test("fresh correction customer validation blocks deleted and inactive customers", async () => {
  let partyResponse = { _id: "party-1", cmp_id: "company-A" };
  let partyError = null;
  const validation = loadTypeScript("../src/offline/vouchers/offlineSaleOrderCorrectionValidation.service.ts", {
    axios: { isAxiosError: (error) => Boolean(error?.isAxiosError) },
    "@/services/party.service": { partyService: { getPartyById: async () => {
      if (partyError) throw partyError;
      return partyResponse;
    } } },
    "@/services/product.service": { productService: {} },
    "@/utils/additionalCharge": {
      chargeMatchesMaster: (charge, master) => charge.additionalChargeId === master._id ||
        charge._id === master._id || charge.option.trim().toLowerCase() === master.name.trim().toLowerCase(),
    },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(await validation.checkCorrectionCustomer("company-A", "party-1"))),
    { isValid: true, message: null });
  partyError = { isAxiosError: true, response: { status: 404 } };
  assert.deepEqual(JSON.parse(JSON.stringify(await validation.checkCorrectionCustomer("company-A", "party-1"))),
    { isValid: false, message: "This customer is no longer available. Please select another customer." });
  partyError = null;
  partyResponse = { _id: "party-1", cmp_id: "company-A", isActive: false };
  await assert.rejects(
    validation.validateCorrectionCustomerBeforeSubmit("company-A", { selectedParty: { _id: "party-1" } }),
    /This customer is no longer available/,
  );
  const failed = await failedCorrectionFixture();
  const revisionsBefore = failed.db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions").get().count;
  const jobsBefore = failed.db.prepare("SELECT COUNT(*) AS count FROM sync_outbox").get().count;
  await assert.rejects(
    validation.validateCorrectionCustomerBeforeSubmit("company-A", { selectedParty: { _id: "party-1" } }),
    /This customer is no longer available/,
  );
  assert.equal(failed.db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions").get().count, revisionsBefore);
  assert.equal(failed.db.prepare("SELECT COUNT(*) AS count FROM sync_outbox").get().count, jobsBefore);
  partyResponse = { _id: "party-1", cmp_id: "company-B" };
  assert.deepEqual(JSON.parse(JSON.stringify(await validation.checkCorrectionCustomer("company-A", "party-1"))),
    { isValid: false, message: "This customer is no longer available. Please select another customer." });
  partyError = new Error("network");
  await assert.rejects(
    validation.validateCorrectionCustomerBeforeSubmit("company-A", { selectedParty: { _id: "party-1" } }),
    /couldn't validate this customer/,
  );
});

test("fresh correction product validation detects, removes, and replaces unavailable products", async () => {
  const responses = new Map([
    ["valid-1", { _id: "valid-1", product_source: "manual" }],
    ["replacement-1", { _id: "replacement-1", product_source: "tally" }],
    ["imported-legacy", { _id: "imported-legacy", product_source: "legacy" }],
    ["inactive-1", { _id: "inactive-1", product_source: "manual", status: "Inactive" }],
  ]);
  let connectivityFailure = false;
  const requests = [];
  const validation = loadTypeScript("../src/offline/vouchers/offlineSaleOrderCorrectionValidation.service.ts", {
    axios: { isAxiosError: (error) => Boolean(error?.isAxiosError) },
    "@/services/party.service": { partyService: {} },
    "@/services/product.service": { productService: { getProductById: async (id, options) => {
      requests.push({ id, options });
      if (connectivityFailure) throw new Error("network");
      if (!responses.has(id)) throw { isAxiosError: true, response: { status: 404 } };
      return responses.get(id);
    } } },
    "@/utils/additionalCharge": { chargeMatchesMaster: () => false },
  });
  const item = (id, name) => ({ id, name });
  const selected = [
    item("valid-1", "Current Product"),
    item("deleted-1", "Deleted Product"),
    item("inactive-1", "Inactive Product"),
  ];

  const checked = await validation.checkCorrectionProducts("company-A", selected);
  assert.deepEqual(JSON.parse(JSON.stringify(checked.unavailableItems)), [
    { id: "deleted-1", name: "Deleted Product" },
    { id: "inactive-1", name: "Inactive Product" },
  ]);
  assert.ok(requests.every((request) => request.options.cmp_id === "company-A"));
  await assert.rejects(
    validation.validateCorrectionProductsBeforeSubmit("company-A", selected),
    /Deleted Product, Inactive Product/,
  );

  const failed = await failedCorrectionFixture();
  const revisionsBefore = failed.db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions").get().count;
  const jobsBefore = failed.db.prepare("SELECT COUNT(*) AS count FROM sync_outbox").get().count;
  await assert.rejects(
    validation.validateCorrectionProductsBeforeSubmit("company-A", selected),
    /Product no longer available/,
  );
  assert.equal(failed.db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions").get().count, revisionsBefore);
  assert.equal(failed.db.prepare("SELECT COUNT(*) AS count FROM sync_outbox").get().count, jobsBefore);

  await assert.doesNotReject(validation.validateCorrectionProductsBeforeSubmit("company-A", [
    item("valid-1", "Current Product"),
    item("replacement-1", "Replacement Product"),
  ]));
  await assert.doesNotReject(validation.validateCorrectionProductsBeforeSubmit("company-A", [
    item("valid-1", "Current Product"),
  ]));
  // Product source is not a rejection rule. The backend supports imported
  // Product documents when their company-scoped identity still resolves.
  await assert.doesNotReject(validation.validateCorrectionProductsBeforeSubmit("company-A", [
    item("imported-legacy", "Imported Product"),
  ]));

  connectivityFailure = true;
  await assert.rejects(
    validation.validateCorrectionProductsBeforeSubmit("company-A", [item("valid-1", "Current Product")]),
    /couldn't validate selected products/,
  );
  assert.equal(failed.db.prepare("SELECT COUNT(*) AS count FROM offline_submission_revisions").get().count, revisionsBefore);
  assert.equal(failed.db.prepare("SELECT COUNT(*) AS count FROM sync_outbox").get().count, jobsBefore);
});

test("correction master validation requires explicit series replacement and charge removal", () => {
  const validation = loadTypeScript("../src/offline/vouchers/offlineSaleOrderCorrectionValidation.service.ts", {
    axios: { isAxiosError: () => false },
    "@/services/party.service": { partyService: {} },
    "@/services/product.service": { productService: {} },
    "@/utils/additionalCharge": {
      chargeMatchesMaster: (charge, master) => charge.additionalChargeId === master._id ||
        charge._id === master._id || charge.option.trim().toLowerCase() === master.name.trim().toLowerCase(),
    },
  });
  const unavailable = (id, name) => ({
    additionalChargeId: id, _id: `row-${id}`, option: name, value: "10",
  });
  const draft = {
    selectedSeries: { _id: "deleted-series", seriesName: "Deleted" },
    additionalCharges: [unavailable("deleted-1", "Old Freight"), unavailable("deleted-2", "Old Packing")],
  };
  const series = [{ _id: "series-2", seriesName: "Current" }];
  const charges = [{ _id: "charge-2", name: "Current Freight" }];
  assert.deepEqual(
    validation.getUnavailableCorrectionCharges(draft, charges).map((charge) => charge.additionalChargeId),
    ["deleted-1", "deleted-2"],
  );
  assert.throws(() => validation.validateCorrectionMastersBeforeSubmit(draft, series, charges),
    /voucher series is no longer available/);

  draft.selectedSeries = series[0];
  assert.throws(() => validation.validateCorrectionMastersBeforeSubmit(draft, series, charges),
    /Remove or replace every unavailable additional charge/);
  draft.additionalCharges = [{ ...unavailable("charge-2", "Current Freight") }];
  assert.doesNotThrow(() => validation.validateCorrectionMastersBeforeSubmit(draft, series, charges));
  draft.additionalCharges = [];
  assert.doesNotThrow(() => validation.validateCorrectionMastersBeforeSubmit(draft, series, charges));
});

test("correction form allows unavailable series replacement and organizes current issues", () => {
  const editSource = readFileSync(new URL("../src/app/sale-order-edit.tsx", import.meta.url), "utf8");
  const chargeSource = readFileSync(new URL(
    "../src/components/sale-order-create/AdditionalChargesSection.tsx", import.meta.url,
  ), "utf8");
  assert.match(editSource, /correctionFailureCode === "SALE_ORDER_SERIES_UNAVAILABLE"/);
  assert.match(editSource, /voucherType|"saleOrder"/);
  assert.match(editSource, /validateCorrectionMastersBeforeSubmit/);
  assert.match(editSource, /validateCorrectionProductsBeforeSubmit/);
  assert.match(editSource, /unavailableCorrectionProductIds/);
  assert.match(editSource, /SaleOrderIssuesCard/);
  assert.match(editSource, /buildCorrectionIssues/);
  const itemSource = readFileSync(new URL(
    "../src/components/sale-order-create/SaleOrderItemsSection.tsx", import.meta.url,
  ), "utf8");
  assert.match(itemSource, /needs replacement/);
  assert.match(itemSource, /unavailableItemIds/);
  assert.match(chargeSource, /<UnavailableBadge \/>/);
  assert.match(chargeSource, /Remove unavailable charge/);
});

test("correction loader exposes the active structured failure code", async () => {
  const { env, input, db } = await failedCorrectionFixture();
  const seriesError = structuredError(
    422, "SALE_ORDER_SERIES_UNAVAILABLE", "user_correctable", "definite_rejection",
  );
  db.prepare("UPDATE sync_outbox SET error_details = ? WHERE id = ?").run(
    env.errorClassification.serializeSaleOrderSyncError(
      env.errorClassification.classifySaleOrderCreateError(seriesError), seriesError,
    ),
    input.outboxId,
  );
  const service = correctionService(env.repository, async () => {
    throw new Error("Correction loader must not call verification.");
  }, []);
  const loaded = await service.getFailedOfflineSaleOrderForCorrection(
    "user-A", "company-A", input.localId,
  );
  assert.equal(loaded.failureCode, "SALE_ORDER_SERIES_UNAVAILABLE");
});

test("correction reachability uses the authenticated endpoint and distinguishes failures", async () => {
  let failure = null;
  let requestCount = 0;
  let lastRequest = null;
  let releaseRequest = null;
  const connectivity = loadTypeScript("../src/offline/vouchers/offlineSaleOrderCorrectionConnectivity.service.ts", {
    axios: { isAxiosError: (error) => Boolean(error?.isAxiosError) },
    "@/services/api": { default: { get: async (path, options) => {
      requestCount += 1;
      lastRequest = { path, options };
      if (failure) throw failure;
      if (releaseRequest) await new Promise((resolve) => { releaseRequest = resolve; });
      return { status: 204 };
    } } },
  });
  assert.equal(await connectivity.checkCorrectionBackendReachability("company-A"), "available");
  assert.deepEqual(JSON.parse(JSON.stringify(lastRequest)), {
    path: "/api/system/reachability",
    options: { params: { cmp_id: "company-A" }, timeout: 5000 },
  });
  failure = new Error("offline");
  assert.equal(await connectivity.checkCorrectionBackendReachability("company-A"), "network");
  failure = { isAxiosError: true, response: { status: 503 } };
  assert.equal(await connectivity.checkCorrectionBackendReachability("company-A"), "backend");
  failure = { isAxiosError: true, response: { status: 401 } };
  assert.equal(await connectivity.checkCorrectionBackendReachability("company-A"), "access");
  await assert.rejects(connectivity.requireCorrectionBackendReachability("company-A"), /session no longer has access/);
  failure = { isAxiosError: true, response: { status: 403 } };
  assert.equal(await connectivity.checkCorrectionBackendReachability("company-A"), "access");

  failure = null;
  releaseRequest = () => undefined;
  const first = connectivity.checkCorrectionBackendReachability("company-B");
  const second = connectivity.checkCorrectionBackendReachability("company-B");
  assert.equal(requestCount, 7);
  releaseRequest();
  assert.deepEqual(await Promise.all([first, second]), ["available", "available"]);
});

test("correction feedback only confirms the SQLite outcome", () => {
  const feedback = loadTypeScript("../src/offline/vouchers/offlineSaleOrderCorrectionFeedback.service.ts", {});
  assert.deepEqual(JSON.parse(JSON.stringify(feedback.getCorrectionSyncToast("synced"))), {
    type: "success", message: "Sale Order saved on server.",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(feedback.getCorrectionSyncToast("pending"))), {
    type: "success", message: "Changes saved. Your order is waiting to be sent.",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(feedback.getCorrectionSyncToast("failed"))), {
    type: "error", message: "Order couldn't be saved. Please check the highlighted details.",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(feedback.getCorrectionSyncToast("uncertain"))), {
    type: "error",
    message: "We couldn't confirm whether your order was saved. Please check its status.",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(feedback.getCorrectionSyncToast("manual_review"))), {
    type: "error", message: "We couldn't verify this order. Please contact support.",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(feedback.getCorrectionSyncToast(null))), {
    type: "error",
    message: "We couldn't confirm whether your order was saved. Please check its status.",
  });
});

test("correction UI shows the already-saved message for a matched original submission", () => {
  const feedback = loadTypeScript("../src/offline/vouchers/offlineSaleOrderCorrectionFeedback.service.ts", {});
  const editSource = readFileSync(new URL("../src/app/sale-order-edit.tsx", import.meta.url), "utf8");

  assert.equal(
    feedback.correctionToastMessages.alreadySaved,
    "This order is already saved on the server.",
  );
  assert.match(editSource, /if \(correction\.status === "synced"\) \{\s*feedback = \{\s*type: "success" as const,\s*message: correctionToastMessages\.alreadySaved\s*\};/);
});

test("every correction outcome invalidates Sync and dashboard query data", () => {
  const editSource = readFileSync(new URL("../src/app/sale-order-edit.tsx", import.meta.url), "utf8");
  const correctionStart = editSource.indexOf("if (isCorrection) {");
  const correctionEnd = editSource.indexOf("if (isOffline) {", correctionStart);
  const correctionBlock = editSource.slice(correctionStart, correctionEnd);

  assert.match(correctionBlock, /correctFailedOfflineSaleOrder\(/);
  assert.match(correctionBlock, /invalidateQueries\(\{ queryKey: \["offline-vouchers"\] \}\)/);
  assert.match(correctionBlock, /invalidateQueries\(\{ queryKey: \["transaction-sync"\] \}\)/);
  assert.match(correctionBlock, /invalidateTodayTransactions\(queryClient, companyId\)/);
  assert.ok(correctionBlock.indexOf("correctFailedOfflineSaleOrder(") <
    correctionBlock.indexOf('queryKey: ["transaction-sync"]'));
});
