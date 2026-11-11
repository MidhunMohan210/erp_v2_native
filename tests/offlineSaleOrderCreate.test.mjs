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
      series_id: input.selectedSeries._id, party: input.party,
      selectedPriceLevel: input.selectedPriceLevel,
      items: input.items.map((item) => ({ ...item, price_level_id: item.priceLevelId })),
      additionalCharges: input.additionalCharges,
      finalAmount: input.additionalChargeTotals.finalAmount,
    }) },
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
    selectedParty: { _id: "party-1", partyName: "Customer" },
    taxType: "igst", selectedPriceLevel: { _id: "level-1", name: "Retail" },
    items: [{ id: "product-1", name: "Product", rate: 120, billedQty: 4,
      discountAmount: 10, igstAmount: 15, priceLevelId: "level-1" }],
    itemTotals: { totalDiscount: 10, totalTaxAmount: 15 },
    additionalCharges: [{ additionalChargeId: "charge-1", option: "Delivery", finalValue: 5 }],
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
  const snapshot = JSON.parse(attempt.displaySnapshotJson);
  assert.equal(snapshot.voucherNumber, "Assigned on Sync");
  assert.equal(snapshot.items[0].discountAmount, 10);
  assert.equal(snapshot.items[0].igstAmount, 15);
  assert.equal(snapshot.additionalChargeTotals.finalAmount, 490);
  assert.equal(env.queries.length, 6);
  assert.equal(env.queries.some(({ sql }) => /stock|quantity/i.test(sql)), false);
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
