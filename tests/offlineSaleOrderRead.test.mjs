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
  const ready = migration.createOfflineVouchers.up({ execAsync: async (sql) => db.exec(sql) });
  const service = load("../src/offline/vouchers/offlineSaleOrderRead.service.ts", {
    "@/offline/database/database": { withOfflineDatabase: async (userId, work) => {
      assert.equal(userId, "user-A");
      return work({
        getFirstAsync: async (sql, ...values) => db.prepare(sql).get(...values) ?? null,
        getAllAsync: async (sql, ...values) => db.prepare(sql).all(...values),
      });
    } },
    "@/offline/vouchers/offlineVoucherRepository": {
      assertOfflineVoucherAccess: async (userId, companyId) => {
        if (!allowed || userId !== "user-A" || companyId !== "company-A") {
          throw new Error("Offline authorization is unavailable for this company.");
        }
      },
    },
  });
  return { db, ready, service, setAllowed: (value) => { allowed = value; } };
}

function payload(requestId, companyId) {
  return {
    request_id: requestId, cmp_id: companyId, series_id: "series-1",
    selectedSeries: { seriesName: "SO" },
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
