import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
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

function setup() {
  const eligibility = load("../src/offline/vouchers/offlineSaleOrderEligibility.ts", {});
  const productReads = [];
  const products = new Map([
    ["product-1", { priceLevels: [{ priceLevel: "retail", priceRate: 70 }, { priceLevel: "wholesale", priceRate: 55 }] }],
  ]);
  const row = { request_id: "request-1", created_at: "2026-11-10T00:00:00.000Z", updated_at: "2026-11-11T00:00:00.000Z",
    voucher_status: "active", sync_status: "pending", server_id: null, server_voucher_number: null };
  const jobs = [{ id: "job-1", voucher_type: "sale_order", operation: "create", status: "pending", attempt_count: 0 }];
  const detail = { saleOrder: { _id: "local-1", items: [
    { _id: "local-1-0", item_id: "product-1", rate: 100, priceLevels: [] },
    { _id: "local-1-1", item_id: "missing-product", rate: 40, priceLevels: [] },
  ] } };
  let allowed = true;
  let preparedDraft;
  let preparedOfflineCreatedAt;
  let saveFailure = false;
  const saveCalls = [];
  const service = load("../src/offline/vouchers/offlineSaleOrderEdit.service.ts", {
    "@/offline/vouchers/offlineSaleOrderEligibility": eligibility,
    "@/offline/database/database": { withOfflineDatabase: async (userId, work) => {
      assert.equal(userId, "user-A");
      return work({
        getFirstAsync: async (sql, localId, userIdArg, companyId) => {
          assert.match(sql, /company_id = \?/);
          return localId === "local-1" && userIdArg === "user-A" && companyId === "company-A" ? row : null;
        },
        getAllAsync: async () => jobs,
      });
    } },
    "@/offline/product/productMasterRepository": { getOfflineProduct: async (_db, companyId, productId) => {
      productReads.push({ companyId, productId });
      return products.get(productId) ?? null;
    } },
    "@/offline/vouchers/offlineSaleOrderCreate.service": { prepareOfflineSaleOrderAttempt: (_userId, _companyId, draft, localId, outboxId, offlineCreatedAt) => {
      preparedDraft = draft;
      preparedOfflineCreatedAt = offlineCreatedAt;
      return { localId, outboxId, userId: "user-A", companyId: "company-A", voucherType: "sale_order",
        requestId: draft.requestId, voucherDate: draft.transactionDate, amount: 140,
        payloadJson: JSON.stringify({ request_id: draft.requestId, cmp_id: "company-A",
          items: draft.items.map((item) => ({ id: item.id, rate: item.rate, _id: item._id })) }),
        displaySnapshotJson: "{}" };
    } },
    "@/offline/vouchers/offlineSaleOrderRead.service": { getOfflineSaleOrderDetail: async () => detail },
    "@/offline/vouchers/offlineVoucherRepository": {
      assertOfflineVoucherAccess: async () => {
        if (!allowed) throw new Error("Offline authorization is unavailable.");
      },
      updateUnattemptedOfflineSaleOrder: async (input) => {
        saveCalls.push(input);
        if (saveFailure) throw new Error("SQLite write failed");
        return "2026-11-12T00:00:00.000Z";
      },
    },
  });
  return { service, row, jobs, products, productReads, detail,
    setAllowed: (value) => { allowed = value; }, getPreparedDraft: () => preparedDraft,
    getPreparedOfflineCreatedAt: () => preparedOfflineCreatedAt,
    setSaveFailure: (value) => { saveFailure = value; }, saveCalls };
}

test("offline edit loads saved rates and company-scoped current Product pricing", async () => {
  const env = setup();
  const result = await env.service.getOfflineSaleOrderForEdit("user-A", "company-A", "local-1");
  assert.equal(result.requestId, "request-1");
  assert.equal(result.outboxId, "job-1");
  assert.equal(result.expectedUpdatedAt, env.row.updated_at);
  assert.equal(result.offlineCreatedAt, env.row.created_at);
  assert.equal(result.saleOrder.items[0].rate, 100);
  assert.equal(result.saleOrder.items[0].priceLevels[1].priceRate, 55);
  assert.equal(result.saleOrder.items[1].rate, 40);
  assert.equal(result.saleOrder.items[1].priceLevels.length, 0);
  assert.deepEqual(env.productReads.map((read) => read.companyId), ["company-A", "company-A"]);
});

test("an attempted job or revoked authorization blocks loading the edit draft", async () => {
  const env = setup();
  env.jobs[0].attempt_count = 1;
  await assert.rejects(env.service.getOfflineSaleOrderForEdit("user-A", "company-A", "local-1"), /entered synchronization/);
  env.jobs[0].attempt_count = 0;
  env.setAllowed(false);
  await assert.rejects(env.service.getOfflineSaleOrderForEdit("user-A", "company-A", "local-1"), /authorization/);
});

test("edit preparation preserves original IDs and excludes local item IDs and pricing arrays", async () => {
  const env = setup();
  const edit = await env.service.getOfflineSaleOrderForEdit("user-A", "company-A", "local-1");
  const draft = { editingVoucherId: "local-1", requestId: "request-1", transactionDate: "2026-11-12",
    items: [{ id: "product-1", _id: "local-1-0", rate: 55, priceLevels: [{ priceLevel: "wholesale", priceRate: 55 }] }],
    additionalCharges: [{ _id: "local-1-charge-0", additionalChargeId: "charge-1" }], narration: "Updated note" };
  const input = env.service.prepareOfflineSaleOrderEditUpdate("user-A", "company-A", draft, edit);
  assert.equal(input.localId, "local-1");
  assert.equal(input.outboxId, "job-1");
  assert.equal(input.requestId, "request-1");
  assert.equal(input.expectedUpdatedAt, edit.expectedUpdatedAt);
  assert.equal(env.getPreparedOfflineCreatedAt(), env.row.created_at);
  assert.equal(env.getPreparedDraft().items[0]._id, undefined);
  assert.equal(env.getPreparedDraft().additionalCharges[0]._id, "charge-1");
  assert.equal(env.getPreparedDraft().narration, "Updated note");
  assert.equal("priceLevels" in JSON.parse(input.payloadJson).items[0], false);
  await assert.rejects(async () => env.service.prepareOfflineSaleOrderEditUpdate(
    "user-A", "company-A", { ...draft, requestId: "new-request" }, edit,
  ), /no longer matches/);
});

test("the existing edit reducer keeps saved rates and the offline request ID", async () => {
  const env = setup();
  const edit = await env.service.getOfflineSaleOrderForEdit("user-A", "company-A", "local-1");
  const slice = load("../src/store/voucherDraftSlice.ts", {
    "@reduxjs/toolkit": require("@reduxjs/toolkit"),
    "@/utils/saleOrder": { repriceSaleOrderItemForPriceLevel: (item) => item },
    "@/utils/saleOrderFinancial": {
      calculateSaleOrderItemsPreview: (items) => ({ items, totals: {} }),
      calculateSaleOrderChargesPreview: (charges) => ({ charges, totals: {} }),
    },
  });
  const state = slice.default(undefined, slice.loadSaleOrderForEdit({
    companyId: "company-A", saleOrder: {
      ...edit.saleOrder, date: "2026-11-11", series_id: "series-1", series_name: "SO",
      party_id: "party-1", party_snapshot: { name: "Customer" },
      despatch_details: {}, additional_charges: [], tax_type: "igst", narration: "Saved note",
    }, requestId: edit.requestId,
  }));
  assert.equal(state.requestId, "request-1");
  assert.equal(state.narration, "Saved note");
  assert.equal(state.editingVoucherId, "local-1");
  assert.equal(state.items[0].rate, 100);
  assert.equal(state.items[0].priceLevels[1].priceRate, 55);
});

test("switching levels uses hydrated SQLite rates and the existing zero fallback", async () => {
  const env = setup();
  const edit = await env.service.getOfflineSaleOrderForEdit("user-A", "company-A", "local-1");
  const pricing = load("../src/utils/saleOrder.ts", {});
  const repriced = edit.saleOrder.items.map((item) => pricing.repriceSaleOrderItemForPriceLevel(item, "wholesale"));
  assert.equal(repriced[0].rate, 55);
  assert.equal(repriced[1].rate, 0);
  assert.equal(repriced[0].priceLevelId, "wholesale");
  assert.equal(repriced[1].initialPriceSource, "priceLevel");
});

test("failed Offline Save leaves the draft intact and retry keeps the same IDs", async () => {
  const env = setup();
  const edit = await env.service.getOfflineSaleOrderForEdit("user-A", "company-A", "local-1");
  const draft = { editingVoucherId: "local-1", requestId: "request-1", transactionDate: "2026-11-12",
    items: [{ id: "product-1", rate: 55, priceLevels: [] }], additionalCharges: [] };
  const before = JSON.stringify(draft);
  env.setSaveFailure(true);
  await assert.rejects(env.service.saveOfflineSaleOrderEdit("user-A", "company-A", draft, edit), /SQLite write failed/);
  assert.equal(JSON.stringify(draft), before);
  env.setSaveFailure(false);
  const updatedAt = await env.service.saveOfflineSaleOrderEdit("user-A", "company-A", draft, edit);
  assert.equal(updatedAt, "2026-11-12T00:00:00.000Z");
  assert.equal(env.saveCalls.length, 2);
  assert.equal(env.saveCalls[0].localId, env.saveCalls[1].localId);
  assert.equal(env.saveCalls[0].requestId, env.saveCalls[1].requestId);
  assert.equal(env.saveCalls[0].expectedUpdatedAt, env.saveCalls[1].expectedUpdatedAt);
});

test("Online Edit remains behind the online query and mutation branch", () => {
  const source = readFileSync(new URL("../src/app/sale-order-edit.tsx", import.meta.url), "utf8");
  assert.match(source, /onlineEnabled && Boolean\(saleOrderId && companyId\)/);
  assert.match(source, /if \(isOffline\) \{/);
  assert.match(source, /saleOrderService\.updateSaleOrder\(id, payload\)/);
  assert.match(source, /saveOfflineSaleOrderEdit\(/);
  assert.match(source, /params: \{ id: saleOrderId, local: "1" \}/);
});
