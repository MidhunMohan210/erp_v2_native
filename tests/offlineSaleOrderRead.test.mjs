import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");

function load(path, imports) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${code} })`)(
    (name) => {
      if (!(name in imports)) throw new Error(`Unexpected import ${name}`);
      return imports[name];
    }, module, module.exports,
  );
  return module.exports;
}

function createEnvironment() {
  const db = new DatabaseSync(":memory:");
  let allowed = true;
  const migration = load("../src/offline/database/migrations/009_create_offline_vouchers.ts", {});
  const attemptMigration = load("../src/offline/database/migrations/010_track_outbox_attempts.ts", {});
  const cancellationMigration = load("../src/offline/database/migrations/011_add_voucher_cancellation.ts", {});
  const syncedAtMigration = load("../src/offline/database/migrations/012_add_voucher_synced_at.ts", {});
  const uncertainMigration = load("../src/offline/database/migrations/013_add_voucher_uncertain_status.ts", {});
  const manualReviewMigration = load("../src/offline/database/migrations/014_add_voucher_manual_review.ts", {});
  const revisionsMigration = load("../src/offline/database/migrations/015_add_submission_revisions.ts", {});
  const correctedRevisionsMigration = load("../src/offline/database/migrations/016_support_corrected_submission_revisions.ts", {});
  const syncEventsMigration = load("../src/offline/database/migrations/017_add_sync_error_events.ts", {});
  const ready = migration.createOfflineVouchers.up({ execAsync: async (sql) => db.exec(sql) })
    .then(() => attemptMigration.trackOutboxAttempts.up({ execAsync: async (sql) => db.exec(sql) }))
    .then(() => cancellationMigration.addVoucherCancellation.up({ execAsync: async (sql) => db.exec(sql) }))
    .then(() => syncedAtMigration.addVoucherSyncedAt.up({ execAsync: async (sql) => db.exec(sql) }))
    .then(() => uncertainMigration.addVoucherUncertainStatus.up({ execAsync: async (sql) => db.exec(sql) }))
    .then(() => manualReviewMigration.addVoucherManualReview.up({ execAsync: async (sql) => db.exec(sql) }))
    .then(() => revisionsMigration.addSubmissionRevisions.up({ execAsync: async (sql) => db.exec(sql) }))
    .then(() => correctedRevisionsMigration.supportCorrectedSubmissionRevisions.up({ execAsync: async (sql) => db.exec(sql) }))
    .then(() => syncEventsMigration.addSyncErrorEvents.up({ execAsync: async (sql) => db.exec(sql) }));
  const eligibility = load("../src/offline/vouchers/offlineSaleOrderEligibility.ts", {});
  const errorClassification = load("../src/offline/vouchers/saleOrderSyncErrorClassification.ts", {});
  const service = load("../src/offline/vouchers/offlineSaleOrderRead.service.ts", {
    "@/offline/vouchers/offlineSaleOrderEligibility": eligibility,
    "@/offline/vouchers/saleOrderSyncErrorClassification": errorClassification,
    "@/offline/database/database": { withOfflineDatabase: async (userId, work) => {
      assert.equal(userId, "user-A");
      return work({
        getFirstAsync: async (sql, ...values) => db.prepare(sql).get(...values) ?? null,
        getAllAsync: async (sql, ...values) => db.prepare(sql).all(...values),
      });
    } },
    "@/offline/vouchers/offlineVoucherRepository": {
      assertOnlineSaleOrderSyncAccess: async () => undefined,
      getSaleOrderManualReviewReason: (errorDetails) => {
        const details = JSON.parse(errorDetails || "null");
        return details?.response?.data?.outcome === "conflicting"
          ? "Server request conflicts with this saved order."
          : "Review this order before syncing again.";
      },
      assertOfflineVoucherAccess: async (userId, companyId) => {
        if (!allowed || userId !== "user-A" || companyId !== "company-A") {
          throw new Error("Offline authorization is unavailable for this company.");
        }
      },
    },
  });
  return { db, ready, service, errorClassification,
    setAllowed: (value) => { allowed = value; } };
}

function payload(requestId, companyId) {
  return {
    request_id: requestId, cmp_id: companyId, series_id: "series-1",
    selectedSeries: { seriesName: "SO" },
    narration: "Deliver before noon",
    party: { _id: "party-1", partyName: "Original Customer", mobileNumber: "12345", gstNo: "GST1" },
    selectedPriceLevel: { _id: "level-1", name: "Retail" },
    tax_type: "igst",
    items: [{ id: "product-1", name: "Original Product", hsn: "1001", base_unit: "Nos",
      selected_unit: "Nos", alternate_unit: null, base_denominator: null, alt_conversion: null,
      alternate_actual_qty: null, alternate_billed_qty: null, actualQty: 3, billedQty: 3,
      rate: 100, taxRate: 18, cessRate: 0, addlCessRate: 0, taxInclusive: false,
      discountType: "amount", discountPercentage: 0, discountAmount: 10,
      basePrice: 300, taxableAmount: 290, igstAmount: 52.2, cgstAmount: 0,
      sgstAmount: 0, taxAmount: 52.2, cessAmount: 0, addlCessAmount: 0,
      totalAmount: 342.2, price_level_id: "level-1", initial_price_source: "priceLevel",
      description: "Saved description" }],
    additionalCharges: [{ additionalChargeId: "charge-1", option: "Delivery", value: 10,
      action: "add", igst: 0, cgst: 0, sgst: 0, cess: 0, addl_cess: 0,
      state_cess: 0, hsn: "", igstAmount: 0, cgstAmount: 0, sgstAmount: 0,
      taxAmount: 0, cessAmount: 0, addlCessAmount: 0, stateCessAmount: 0, finalValue: 10 }],
    despatchDetails: { vehicleNo: "TRUCK-1", challanNo: "", containerNo: "",
      despatchThrough: "", destination: "", orderNo: "", termsOfPay: "", termsOfDelivery: "" },
    subTotal: 300, totalDiscount: 10, taxableAmount: 290, totalTaxAmount: 52.2,
    total_igst_amt: 52.2, total_cgst_amt: 0, total_sgst_amt: 0, total_cess_amt: 0,
    total_addl_cess_amt: 0, item_total: 342.2, totalAdditionalCharge: 10,
    totalAdditionalChargeTaxAmount: 0, totalAdditionalChargeIgstAmt: 0,
    totalAdditionalChargeCgstAmt: 0, totalAdditionalChargeSgstAmt: 0,
    totalAdditionalChargeCessAmt: 0, totalAdditionalChargeAddlCessAmt: 0,
    totalAdditionalChargeStateCessAmt: 0, amountWithAdditionalCharge: 352.2,
    finalAmount: 352.2,
  };
}

function insert(db, id, userId, companyId, date) {
  const requestId = `request-${id}`;
  db.prepare(`INSERT INTO offline_vouchers
    (local_id, user_id, company_id, voucher_type, request_id, voucher_date,
     amount, payload_json, display_snapshot_json, created_at, updated_at)
    VALUES (?, ?, ?, 'sale_order', ?, ?, ?, ?, ?, ?, ?)`).run(
    id, userId, companyId, requestId, date, 352.2,
    JSON.stringify(payload(requestId, companyId)),
    JSON.stringify({ party: { name: "Snapshot Customer" }, series: { name: "Snapshot SO" },
      items: [{ name: "Snapshot Product" }] }),
    `2026-11-11T00:00:${id.padStart(2, "0")}Z`, "now",
  );
}

test("date, user, company and page scopes select local Sale Orders only", async () => {
  const env = createEnvironment(); await env.ready;
  insert(env.db, "1", "user-A", "company-A", "2026-11-10");
  insert(env.db, "2", "user-A", "company-A", "2026-11-11");
  insert(env.db, "3", "user-A", "company-A", "2026-11-11");
  insert(env.db, "4", "user-B", "company-A", "2026-11-11");
  insert(env.db, "5", "user-A", "company-B", "2026-11-11");
  const first = await env.service.listOfflineSaleOrders("user-A", "company-A", "2026-11-11", "2026-11-11", 1, 1);
  const second = await env.service.listOfflineSaleOrders("user-A", "company-A", "2026-11-11", "2026-11-11", 2, 1);
  assert.equal(first.count, 2);
  assert.equal(first.hasMore, true);
  assert.equal(second.hasMore, false);
  assert.notEqual(first.vouchers[0]._id, second.vouchers[0]._id);
  assert.equal(first.vouchers[0].status, "Pending Sync");
  assert.equal(first.vouchers[0].voucher_number, "Number Pending");
  assert.match(first.vouchers[0].local_reference, /^Local /);
  assert.equal((await env.service.listOfflineSaleOrders("user-A", "company-A", "2026-11-10", "2026-11-11")).count, 3);
});

test("detail maps saved payload and snapshot without a backend call", async () => {
  const env = createEnvironment(); await env.ready;
  insert(env.db, "local-1", "user-A", "company-A", "2026-11-11");
  const result = await env.service.getOfflineSaleOrderDetail("user-A", "company-A", "local-1");
  assert.equal(result.saleOrder.party_snapshot.name, "Snapshot Customer");
  assert.equal(result.saleOrder.items[0].item_name, "Snapshot Product");
  assert.equal(result.saleOrder.items[0].rate, 100);
  assert.equal(result.saleOrder.items[0].discount_amount, 10);
  assert.equal(result.saleOrder.items[0].igst_amount, 52.2);
  assert.equal(result.saleOrder.additional_charges[0].final_value, 10);
  assert.equal(result.saleOrder.totals.final_amount, 352.2);
  assert.equal(result.saleOrder.despatch_details.vehicle_no, "TRUCK-1");
  assert.equal(result.saleOrder.narration, "Deliver before noon");
  assert.equal(result.saleOrder.voucher_number, "Number Pending");
  assert.equal(result.localReference, "Local LOCAL-1");
});

test("detail rejects another company, user, and revoked authorization", async () => {
  const env = createEnvironment(); await env.ready;
  insert(env.db, "local-1", "user-A", "company-A", "2026-11-11");
  insert(env.db, "local-2", "user-B", "company-A", "2026-11-11");
  await assert.rejects(env.service.getOfflineSaleOrderDetail("user-A", "company-A", "local-2"), /unavailable/);
  await assert.rejects(env.service.getOfflineSaleOrderDetail("user-A", "company-B", "local-1"), /authorization/);
  env.setAllowed(false);
  await assert.rejects(env.service.listOfflineSaleOrders("user-A", "company-A", "2026-11-11", "2026-11-11"), /authorization/);
});

test("offline Detail Edit eligibility follows the actual Create job", async () => {
  const env = createEnvironment(); await env.ready;
  insert(env.db, "local-1", "user-A", "company-A", "2026-11-11");
  const read = () => env.service.getOfflineSaleOrderDetail("user-A", "company-A", "local-1");
  assert.equal((await read()).canEdit, false); // No Create job.
  assert.equal((await read()).canCancel, false);
  env.db.prepare(`INSERT INTO sync_outbox
    (id, voucher_local_id, voucher_type, created_at, updated_at)
    VALUES ('job-1', 'local-1', 'sale_order', 'now', 'now')`).run();
  assert.equal((await read()).canEdit, true);
  assert.equal((await read()).canCancel, true);
  assert.equal((await read()).outboxId, "job-1");
  assert.equal((await read()).updatedAt, "now");
  env.db.exec("UPDATE sync_outbox SET attempt_count = 1");
  assert.equal((await read()).canEdit, false); // Pending after an attempt is still ineligible.
  assert.equal((await read()).canCancel, false);
  env.db.exec("UPDATE sync_outbox SET attempt_count = 0, status = 'syncing'");
  assert.equal((await read()).canEdit, false);
  env.db.exec("UPDATE sync_outbox SET status = 'failed'");
  assert.equal((await read()).canEdit, false);
  env.db.exec("UPDATE sync_outbox SET status = 'synced'");
  assert.equal((await read()).canEdit, false);
  env.db.exec("UPDATE sync_outbox SET status = 'pending'");
  env.db.exec("UPDATE offline_vouchers SET sync_status = 'synced', server_id = 'server-1'");
  assert.equal((await read()).canEdit, false);
  assert.equal((await read()).canCancel, false);
});

test("Edit & Correct requires a structured correctable code and current editor capability", async () => {
  const env = createEnvironment(); await env.ready;
  insert(env.db, "local-1", "user-A", "company-A", "2026-11-11");
  env.db.exec(`INSERT INTO sync_outbox
    (id, voucher_local_id, voucher_type, status, created_at, updated_at)
    VALUES ('job-1', 'local-1', 'sale_order', 'failed', 'now', 'now')`);
  env.db.exec("UPDATE offline_vouchers SET sync_status = 'failed' WHERE local_id = 'local-1'");
  const read = () => env.service.getOfflineSaleOrderDetail("user-A", "company-A", "local-1");

  assert.equal((await read()).canCorrect, false); // Historical row has no structured code.
  const correctable = {
    kind: "server_rejection",
    classification: {
      code: "SALE_ORDER_SERIES_UNAVAILABLE",
      category: "user_correctable",
      submission_outcome: "definite_rejection",
      message: "Select another series.",
    },
  };
  env.db.prepare("UPDATE sync_outbox SET error_details = ? WHERE id = 'job-1'")
    .run(JSON.stringify(correctable));
  const supported = await read();
  assert.equal(supported.canCorrect, true);
  assert.equal(supported.failureReason, "Select another series.");

  correctable.classification.code = "SALE_ORDER_FUTURE_EDITABLE_ERROR";
  env.db.prepare("UPDATE sync_outbox SET error_details = ? WHERE id = 'job-1'")
    .run(JSON.stringify(correctable));
  assert.equal((await read()).canCorrect, false);
});

test("Detail shows newest event history first and refreshes never create duplicates", async () => {
  const env = createEnvironment(); await env.ready;
  insert(env.db, "local-1", "user-A", "company-A", "2026-11-11");
  env.db.exec(`INSERT INTO sync_outbox
    (id, voucher_local_id, voucher_type, created_at, updated_at)
    VALUES ('job-1', 'local-1', 'sale_order', 'now', 'now')`);
  env.db.prepare(`INSERT INTO offline_sync_error_events
    (event_id, voucher_local_id, revision_id, event_type, safe_message, created_at)
    VALUES (?, 'local-1', 'job-1', ?, ?, ?)`).run(
    "event-old", "upload_uncertain", "The upload needs verification.", "2026-11-20T10:00:00.000Z",
  );
  env.db.prepare(`INSERT INTO offline_sync_error_events
    (event_id, voucher_local_id, revision_id, event_type, safe_message, created_at)
    VALUES (?, 'local-1', 'job-1', ?, ?, ?)`).run(
    "event-new", "correction_saved", "A correction was saved.", "2026-11-20T11:00:00.000Z",
  );
  const first = await env.service.getOfflineSaleOrderDetail("user-A", "company-A", "local-1");
  const second = await env.service.getOfflineSaleOrderDetail("user-A", "company-A", "local-1");
  assert.deepEqual(first.syncEvents.map((event) => event.eventId), ["event-new", "event-old"]);
  assert.deepEqual(second.syncEvents.map((event) => event.eventId), ["event-new", "event-old"]);
  assert.equal(env.db.prepare("SELECT COUNT(*) AS count FROM offline_sync_error_events").get().count, 2);
  assert.equal(env.db.prepare("SELECT COUNT(*) AS count FROM offline_vouchers").get().count, 1);
});

test("Manual Review detail keeps the original order and complete history read-only", async () => {
  const env = createEnvironment(); await env.ready;
  insert(env.db, "local-review", "user-A", "company-A", "2026-11-11");
  env.db.prepare(`INSERT INTO sync_outbox
    (id, voucher_local_id, voucher_type, status, error_details, created_at, updated_at)
    VALUES ('job-review', 'local-review', 'sale_order', 'manual_review', ?, 'now', 'now')`)
    .run(JSON.stringify({ response: { data: { outcome: "conflicting" } } }));
  env.db.exec("UPDATE offline_vouchers SET sync_status = 'manual_review' WHERE local_id = 'local-review'");
  for (const [id, type, message, time] of [
    ["event-1", "server_rejection", "The request could not be accepted.", "2026-11-20T10:00:00.000Z"],
    ["event-2", "reconciliation_conflict", "The saved order needs support.", "2026-11-20T11:00:00.000Z"],
  ]) {
    env.db.prepare(`INSERT INTO offline_sync_error_events
      (event_id, voucher_local_id, event_type, safe_message, created_at)
      VALUES (?, 'local-review', ?, ?, ?)`).run(id, type, message, time);
  }
  const detail = await env.service.getOfflineSaleOrderDetail("user-A", "company-A", "local-review", true);
  assert.equal(detail.syncStatus, "manual_review");
  assert.equal(detail.manualReviewReason, "Server request conflicts with this saved order.");
  assert.equal(detail.saleOrder.party_snapshot.name, "Snapshot Customer");
  assert.equal(detail.saleOrder.items[0].item_name, "Snapshot Product");
  assert.equal(detail.saleOrder.items[0].rate, 100);
  assert.deepEqual(detail.syncEvents.map((event) => event.eventId), ["event-2", "event-1"]);
  assert.equal(detail.canEdit, false);
  assert.equal(detail.canCorrect, false);
  assert.equal(detail.canCancel, false);
  assert.equal(detail.outboxId, null);
  await env.service.getOfflineSaleOrderDetail("user-A", "company-A", "local-review", true);
  assert.equal(env.db.prepare("SELECT COUNT(*) AS count FROM offline_sync_error_events").get().count, 2);
});

test("Manual Review Sync row opens the existing read-only local detail route", () => {
  const list = readFileSync(new URL("../src/app/sale-order-sync.tsx", import.meta.url), "utf8");
  const detail = readFileSync(new URL("../src/app/sale-order-detail.tsx", import.meta.url), "utf8");
  assert.match(list, /canOpenDetails = failed \|\| order\.status === "manual_review"/);
  assert.match(list, /order\.status !== "failed" && order\.status !== "manual_review"/);
  assert.match(list, /pathname: "\/sale-order-detail", params: \{ id: order\.localId, local: "1" \}/);
  assert.match(detail, /offlineQuery\.data\.syncStatus === "manual_review"/);
  assert.match(detail, /status=\{displayedStatus\}/);
  assert.match(detail, /offlineQuery\.data\.manualReviewReason/);
  assert.match(detail, /offlineQuery\.data\.syncEvents\.map/);
  assert.match(detail, /isOffline && offlineQuery\.data\?\.canCorrect/);
  assert.match(detail, /!offlineQuery\.data\?\.canEdit/);
  assert.match(detail, /!offlineQuery\.data\?\.canCancel/);
  assert.match(detail, /disabled=\{isOffline\}/);
});

test("cancelled Sale Orders remain in list history and show Cancelled in detail", async () => {
  const env = createEnvironment(); await env.ready;
  insert(env.db, "local-1", "user-A", "company-A", "2026-11-11");
  env.db.exec("UPDATE offline_vouchers SET voucher_status = 'cancelled' WHERE local_id = 'local-1'");
  const list = await env.service.listOfflineSaleOrders("user-A", "company-A", "2026-11-11", "2026-11-11");
  assert.equal(list.count, 1);
  assert.equal(list.vouchers[0].status, "cancelled");
  const detail = await env.service.getOfflineSaleOrderDetail("user-A", "company-A", "local-1");
  assert.equal(detail.saleOrder.status, "cancelled");
  assert.equal(detail.canEdit, false);
  assert.equal(detail.canCancel, false);
  assert.equal(detail.outboxId, null);
});

test("local lists and detail use saved sync state and official voucher number", async () => {
  const env = createEnvironment(); await env.ready;
  for (const id of ["pending", "synced", "uncertain", "review", "failed"]) {
    insert(env.db, id, "user-A", "company-A", "2026-11-11");
  }
  for (const [id, state] of [["synced", "synced"], ["uncertain", "uncertain"],
    ["review", "manual_review"], ["failed", "failed"]]) {
    env.db.prepare("UPDATE offline_vouchers SET sync_status = ? WHERE local_id = ?").run(state, id);
  }
  env.db.prepare("UPDATE offline_vouchers SET server_id = ?, server_voucher_number = ? WHERE local_id = ?")
    .run("server-1", "SO-42", "synced");
  const rows = await env.service.listOfflineSaleOrders("user-A", "company-A", "2026-11-11", "2026-11-11");
  const byId = Object.fromEntries(rows.vouchers.map((row) => [row._id, row]));
  assert.equal(byId.pending.status, "Pending Sync");
  assert.equal(byId.synced.status, "Synced");
  assert.equal(byId.synced.voucher_number, "SO-42");
  assert.equal(byId.uncertain.status, "Uncertain");
  assert.equal(byId.review.status, "Needs Attention");
  assert.equal(byId.failed.status, "Failed");
  assert.equal((await env.service.getOfflineSaleOrderDetail("user-A", "company-A", "synced"))
    .saleOrder.voucher_number, "SO-42");
});

test("a fresh local Detail read shows updated payload and snapshot values", async () => {
  const env = createEnvironment(); await env.ready;
  insert(env.db, "local-1", "user-A", "company-A", "2026-11-11");
  const before = await env.service.getOfflineSaleOrderDetail("user-A", "company-A", "local-1");
  const saved = env.db.prepare("SELECT payload_json FROM offline_vouchers WHERE local_id = 'local-1'").get();
  const nextPayload = JSON.parse(saved.payload_json);
  nextPayload.items[0].rate = 80;
  nextPayload.items[0].basePrice = 240;
  nextPayload.items[0].totalAmount = 280;
  nextPayload.finalAmount = 290;
  env.db.prepare(`UPDATE offline_vouchers SET payload_json = ?, display_snapshot_json = ?,
    voucher_date = '2026-11-12', amount = 290 WHERE local_id = 'local-1'`).run(
    JSON.stringify(nextPayload), JSON.stringify({ party: { name: "Updated Customer" }, series: { name: "SO" } }),
  );
  const after = await env.service.getOfflineSaleOrderDetail("user-A", "company-A", "local-1");
  assert.equal(before.saleOrder.items[0].rate, 100);
  assert.equal(after.saleOrder.items[0].rate, 80);
  assert.equal(after.saleOrder.totals.final_amount, 290);
  assert.equal(after.saleOrder.party_snapshot.name, "Updated Customer");
  assert.equal(after.saleOrder.date, "2026-11-12");
});

test("Detail action wiring confirms eligible Offline cancellation and keeps Online and Print paths", () => {
  const source = readFileSync(new URL("../src/app/sale-order-detail.tsx", import.meta.url), "utf8");
  const sheet = readFileSync(new URL("../src/components/vouchers/VoucherCancellationSheet.tsx", import.meta.url), "utf8");
  assert.match(source, /disabled=\{isOffline\s*\? !offlineQuery\.data\?\.canEdit \|\| offlineQuery\.isFetching/);
  assert.match(source, /const latest = await offlineQuery\.refetch\(\)/);
  assert.match(source, /params: \{ id: saleOrderId, local: "1" \}/);
  assert.match(source, /!offlineQuery\.data\?\.canCancel \|\| offlineQuery\.isFetching/);
  assert.match(source, /onPress=\{\(\) => cancellationSheetRef\.current\?\.present\(\)\}/);
  assert.match(source, /onConfirm=\{\(\) => void handleCancelSaleOrder\(\)\}/);
  assert.match(source, /const latest = await offlineQuery\.refetch\(\)/);
  assert.match(source, /expectedUpdatedAt: latest\.data\.updatedAt/);
  assert.match(source, /cancelUnattemptedOfflineSaleOrder\(input\)/);
  assert.match(source, /queryKey: \["offline-vouchers"\]/);
  assert.match(source, /query\.queryKey\[2\] === userId && query\.queryKey\[3\] === companyId/);
  assert.match(source, /toast\.success\("Sale order cancelled"\)/);
  assert.match(source, /toast\.error\(getCancellationErrorMessage\(error\)\)/);
  assert.match(source, /if \(!latest\.data\?\.canCancel\) cancellationSheetRef\.current\?\.dismiss\(\)/);
  assert.match(source, /offlineCancelInProgress\.current/);
  assert.match(sheet, /accessibilityLabel=\{`Keep \$\{voucherLabel\}`\}/);
  assert.match(sheet, /onPress=\{handleDismiss\}/);
  assert.match(sheet, /const handleDismiss = \(\) => \{\s*sheetRef\.current\?\.dismiss\(\);\s*\}/);
  assert.match(source, /accessibilityLabel="Print sale order"[\s\S]*?disabled=\{isOffline\}/);
  assert.match(source, /onPress=\{isOffline \? undefined : \(\) => setIsPrintFormatSheetVisible\(true\)\}/);
  assert.match(source, /const latest = await saleOrderQuery\.refetch\(\)/);
  assert.match(source, /saleOrderService\.cancelSaleOrder/);
  assert.match(source, /if \(isOffline\) \{[\s\S]*?return;\s*\}\s*if \(cancelSaleOrderMutation\.isPending\)/);
});

test("local history surfaces use Cancelled status without enabling Offline Print", () => {
  const detail = readFileSync(new URL("../src/app/sale-order-detail.tsx", import.meta.url), "utf8");
  const daybook = readFileSync(new URL("../src/app/daybook.tsx", import.meta.url), "utf8");
  const list = readFileSync(new URL("../src/app/voucher-list.tsx", import.meta.url), "utf8");
  const today = readFileSync(new URL("../src/components/home/TodayTransactions.tsx", import.meta.url), "utf8");
  assert.match(detail, /getOfflineSaleOrderSyncLabel\(offlineQuery\.data\.syncStatus, saleOrder\.status\)/);
  assert.match(detail, /disabled=\{isOffline\}/);
  assert.match(daybook, /isCancelled \? "Cancelled" : item\.status/);
  assert.match(list, /item\.is_offline_local && item\.status === "cancelled" \? "Cancelled"/);
  assert.match(today, /transaction\.status === "cancelled" \? "Cancelled" : transaction\.status/);
});

test("successful Offline Edit refreshes the local Detail query before return", () => {
  const editSource = readFileSync(new URL("../src/app/sale-order-edit.tsx", import.meta.url), "utf8");
  const querySource = readFileSync(new URL("../src/hooks/queries/offlineSaleOrderQueries.ts", import.meta.url), "utf8");
  assert.match(editSource, /invalidateQueries\(\{ queryKey: \["offline-vouchers"\] \}\)/);
  assert.match(editSource, /router\.replace\(\{ pathname: "\/sale-order-detail", params: \{ id: saleOrderId, local: "1" \} \}\)/);
  assert.match(querySource, /refetchOnMount: "always"/);
});

test("Detail gates Edit & Correct on current correction capability, not Failed status", () => {
  const source = readFileSync(new URL("../src/app/sale-order-detail.tsx", import.meta.url), "utf8");
  assert.match(source, /isOffline && offlineQuery\.data\?\.canCorrect/);
  assert.match(source, /const latest = await offlineQuery\.refetch\(\);[\s\S]*?!latest\.data\?\.canCorrect/);
  assert.match(source, /Latest updates appear first/);
  assert.match(source, /This order is read-only\. Contact support/);
  assert.match(source, /offlineQuery\.data\.syncEvents\.map/);
});
