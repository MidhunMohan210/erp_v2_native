import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");

function loadService(imports) {
  const source = readFileSync(new URL("../src/offline/vouchers/saleOrderCorrectionIssues.service.ts", import.meta.url), "utf8");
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

function environment() {
  const values = new Map();
  let offline = false;
  const storage = {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async (key) => { values.delete(key); },
    multiGet: async (keys) => keys.map((key) => [key, values.get(key) ?? null]),
  };
  const checks = {
    checkCorrectionCustomer: async () => {
      if (offline) throw new Error("offline");
      return { isValid: false };
    },
    checkCorrectionProducts: async (_companyId, items) => {
      if (offline) throw new Error("offline");
      return { unavailableItems: items };
    },
    getUnavailableCorrectionCharges: (draft, masters) =>
      draft.additionalCharges.filter((charge) => !masters.some((master) => master._id === charge.additionalChargeId)),
  };
  const service = loadService({
    "@react-native-async-storage/async-storage": { default: storage },
    "@/offline/vouchers/offlineSaleOrderCorrectionValidation.service": checks,
    "@/services/additionalCharge.service": { additionalChargeService: {
      getAdditionalCharges: async () => { if (offline) throw new Error("offline"); return []; },
    } },
    "@/services/voucherSeries.service": { voucherSeriesService: {
      getVoucherSeries: async () => { if (offline) throw new Error("offline"); return { series: [] }; },
    } },
  });
  return { service, values, setOffline: (value) => { offline = value; } };
}

const order = {
  party_id: "old-customer", series_id: "old-series",
  items: [
    { item_id: "p1", item_name: "Old Rice" },
    { item_id: "p2", item_name: "Old Wheat" },
  ],
  additional_charges: [
    { _id: "row1", additional_charge_id: "c1", option: "Old Freight" },
    { _id: "row2", additional_charge_id: "c2", option: "Old Packing" },
  ],
};

test("all unavailable masters become individual current issues without changing the order", async () => {
  const { service, values } = environment();
  const saved = await service.verifySavedCorrectionIssues("user-a", "company-a", "order-a", "request-a", order);
  assert.equal(saved.issues.length, 6);
  assert.deepEqual(Array.from(saved.issues, (issue) => issue.field),
    ["customer", "product", "product", "charge", "charge", "series"]);
  assert.equal(service.issueFieldsDescription(saved.issues), "customer, products, charges, voucher series");
  assert.ok(Date.parse(saved.verifiedAt));
  assert.equal(values.size, 1);
  assert.equal(order.items.length, 2);
});

test("snapshots survive reload, isolate user, company and revision, and stay unchanged offline", async () => {
  const env = environment();
  const { service } = env;
  const saved = await service.verifySavedCorrectionIssues("user-a", "company-a", "order-a", "request-a", order);
  assert.equal((await service.readCorrectionIssueSnapshot("user-a", "company-a", "order-a", "request-a")).issues.length, 6);
  assert.equal(await service.readCorrectionIssueSnapshot("user-b", "company-a", "order-a", "request-a"), null);
  assert.equal(await service.readCorrectionIssueSnapshot("user-a", "company-b", "order-a", "request-a"), null);
  assert.equal(await service.readCorrectionIssueSnapshot("user-a", "company-a", "order-a", "request-b"), null);
  env.setOffline(true);
  await assert.rejects(service.verifySavedCorrectionIssues("user-a", "company-a", "order-a", "request-a", order));
  const marked = await service.markCorrectionIssueSnapshotStale("user-a", "company-a", "order-a", "request-a");
  assert.equal(marked.stale, true);
  assert.equal((await service.readCorrectionIssueSnapshot("user-a", "company-a", "order-a", "request-a")).verifiedAt, saved.verifiedAt);
  assert.equal(Object.keys(await service.readCorrectionIssueSnapshots("user-a", "company-a", [
    { localId: "order-a", requestId: "request-a" }, { localId: "order-b", requestId: "request-b" },
  ])).length, 1);
  await service.clearCorrectionIssueSnapshot("user-a", "company-a", "order-a");
  assert.equal(await service.readCorrectionIssueSnapshot("user-a", "company-a", "order-a", "request-a"), null);
});

test("editing a form only changes its local issue count, not the saved snapshot", async () => {
  const { service } = environment();
  await service.verifySavedCorrectionIssues("user-a", "company-a", "order-a", "request-a", order);
  const edited = service.buildCorrectionIssues({
    customerInvalid: false, productItems: [{ id: "p2", name: "Old Wheat" }],
    charges: [], seriesInvalid: false,
  });
  assert.equal(edited.length, 1);
  assert.equal((await service.readCorrectionIssueSnapshot("user-a", "company-a", "order-a", "request-a")).issues.length, 6);
});
