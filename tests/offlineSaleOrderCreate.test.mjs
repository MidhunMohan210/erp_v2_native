import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const source = readFileSync(new URL("../src/offline/vouchers/offlineSaleOrderCreate.service.ts", import.meta.url), "utf8");

function setup() {
  const available = {
    offline_voucher_series: new Set(["series-1"]),
    offline_party: new Set(["party-1"]),
    offline_product: new Set(["product-1"]),
    offline_price_level: new Set(["level-1"]),
    offline_additional_charge: new Set(["charge-1"]),
  };
  const queries = [];
  const saved = [];
  const financialSource = readFileSync(new URL("../src/utils/saleOrderFinancial.ts", import.meta.url), "utf8");
  const financialCode = ts.transpileModule(financialSource, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const financialModule = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${financialCode} })`)(
    require, financialModule, financialModule.exports,
  );
  const db = { getFirstAsync: async (sql, companyId, id) => {
    queries.push({ sql, companyId, id });
    const table = Object.keys(available).find((name) => sql.includes(`FROM ${name} `));
    return table && companyId === "company-A" && available[table].has(id) ? { found: 1 } : null;
  } };
  const imports = {
    "@/offline/database/database": { withOfflineDatabase: async (userId, work) => {
      assert.equal(userId, "user-A");
      return work(db);
    } },
    "@/offline/vouchers/offlineVoucherRepository": { queueOfflineVoucherCreate: async (input) => { saved.push(input); } },
    "@/services/saleOrder.service": { buildCreateSaleOrderPayload: (input) => ({
      request_id: input.requestId, cmp_id: input.companyId,
      narration: input.narration,
      series_id: input.selectedSeries._id, party: input.party,
      selectedPriceLevel: input.selectedPriceLevel,
      items: input.items.map((item) => ({ ...item, price_level_id: item.priceLevelId })),
      additionalCharges: input.additionalCharges,
      finalAmount: input.additionalChargeTotals.finalAmount,
    }) },
    "@/utils/saleOrderFinancial": financialModule.exports,
  };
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
  return { ...module.exports, available, queries, saved };
}

function draft() {
  return {
    voucherType: "saleOrder", companyId: "company-A", requestId: "request-1",
    transactionDate: "2026-11-11",
    selectedSeries: { _id: "series-1", seriesName: "SO" },
    selectedParty: { _id: "party-1", partyName: "Customer" }, narration: "Deliver before noon",
    taxType: "igst", selectedPriceLevel: { _id: "level-1", name: "Retail" },
    items: [{ id: "product-1", name: "Product", rate: 120, billedQty: 4,
      discountAmount: 10, igstAmount: 15, priceLevelId: "level-1" }],
    itemTotals: { totalDiscount: 10, totalTaxAmount: 15, itemTotal: 485 },
    additionalCharges: [{ additionalChargeId: "charge-1", option: "Delivery", value: "5",
      action: "add", igst: 0, cgst: 0, sgst: 0, cess: 0, addlCess: 0, stateCess: 0, finalValue: 5 }],
    additionalChargeTotals: { finalAmount: 490 }, despatchDetails: { vehicleNo: "AB123" },
  };
}

const localId = "00000000-0000-4000-8000-000000000001";
const outboxId = "00000000-0000-4000-8000-000000000002";

test("freezes backend payload and display prices, taxes, discounts and totals", async () => {
  const env = setup();
  const attempt = env.prepareOfflineSaleOrderAttempt("user-A", "company-A", draft(), localId, outboxId);
  await env.saveOfflineSaleOrderAttempt(attempt);
  assert.equal(env.saved.length, 1);
  assert.equal(env.saved[0], attempt);
  assert.equal(attempt.requestId, "request-1");
  assert.equal(JSON.parse(attempt.payloadJson).items[0].rate, 120);
  assert.equal(JSON.parse(attempt.payloadJson).narration, "Deliver before noon");
  assert.equal(JSON.parse(attempt.payloadJson).creation_source, "offline");
  assert.equal(JSON.parse(attempt.payloadJson).offline_voucher_id, localId);
  assert.equal(Number.isNaN(Date.parse(JSON.parse(attempt.payloadJson).offline_created_at)), false);
  const snapshot = JSON.parse(attempt.displaySnapshotJson);
  assert.equal(snapshot.voucherNumber, "Number Pending");
  assert.equal(snapshot.narration, "Deliver before noon");
  assert.equal(snapshot.items[0].discountAmount, 10);
  assert.equal(snapshot.items[0].igstAmount, 15);
  assert.equal(snapshot.additionalChargeTotals.finalAmount, 490);
  assert.equal(env.queries.length, 6);
  assert.equal(env.queries.some(({ sql }) => /stock|quantity/i.test(sql)), false);
});

test("offline save recalculates charge cess into both payload and display snapshot", () => {
  const env = setup();
  const input = draft();
  input.additionalCharges[0] = { ...input.additionalCharges[0], igst: 5,
    cess: 1, addlCess: 2, stateCess: 3, value: "10" };
  const attempt = env.prepareOfflineSaleOrderAttempt("user-A", "company-A", input, localId, outboxId);
  const payload = JSON.parse(attempt.payloadJson);
  const snapshot = JSON.parse(attempt.displaySnapshotJson);
  assert.equal(payload.additionalCharges[0].igstAmount, 0.5);
  assert.equal(payload.additionalCharges[0].cessAmount, 0.1);
  assert.equal(payload.additionalCharges[0].addlCessAmount, 0.2);
  assert.equal(payload.additionalCharges[0].stateCessAmount, 0.3);
  assert.equal(payload.finalAmount, 496.1);
  assert.equal(snapshot.additionalChargeTotals.finalAmount, payload.finalAmount);
  assert.equal(attempt.amount, payload.finalAmount);
});

test("missing or cross-company masters prevent a save", async () => {
  const env = setup();
  const attempt = env.prepareOfflineSaleOrderAttempt("user-A", "company-A", draft(), localId, outboxId);
  env.available.offline_product.delete("product-1");
  await assert.rejects(env.saveOfflineSaleOrderAttempt(attempt), /Product.*no longer available/);
  assert.equal(env.saved.length, 0);
  env.available.offline_product.add("product-1");
  const otherCompany = { ...attempt, companyId: "company-B" };
  await assert.rejects(env.saveOfflineSaleOrderAttempt(otherCompany), /no longer available/);
  assert.equal(env.saved.length, 0);
});

test("retries use the same frozen IDs and body after a failed write", async () => {
  const env = setup();
  const attempt = env.prepareOfflineSaleOrderAttempt("user-A", "company-A", draft(), localId, outboxId);
  await env.saveOfflineSaleOrderAttempt(attempt);
  await env.saveOfflineSaleOrderAttempt(attempt);
  assert.equal(env.saved[0].localId, env.saved[1].localId);
  assert.equal(env.saved[0].requestId, env.saved[1].requestId);
  assert.equal(env.saved[0].payloadJson, env.saved[1].payloadJson);
});
