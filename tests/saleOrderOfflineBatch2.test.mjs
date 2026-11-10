import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const sqlite = await import("node:sqlite").catch(() => null);

function loadModule(path, modules = {}) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${compiled} })`)(
    (name) => {
      if (!(name in modules)) throw new Error(`Unexpected import ${name}`);
      return modules[name];
    }, module, module.exports,
  );
  return module.exports;
}

test("SQLite Sale Order products search and filter before paging, then load full record by ID", { skip: !sqlite }, async () => {
  const repository = loadModule("../src/offline/product/productMasterRepository.ts");
  const db = new sqlite.DatabaseSync(":memory:");
  db.exec(`CREATE TABLE offline_product (
    company_id TEXT, product_id TEXT, product_name TEXT, brand_id TEXT,
    category_id TEXT, sub_category_id TEXT, product_data TEXT
  )`);
  const database = {
    getAllAsync: async (sql, ...values) => db.prepare(sql).all(...values),
    getFirstAsync: async (sql, ...values) => db.prepare(sql).get(...values) ?? null,
  };
  for (let index = 1; index <= 45; index += 1) {
    const id = String(index).padStart(3, "0");
    const companyId = index === 45 ? "company-b" : "company-a";
    const brandId = index % 2 ? "brand-a" : "brand-b";
    const product = {
      _id: id, cmp_id: companyId, product_name: `Widget ${id}`,
      brand: { _id: brandId, brand: "Brand" }, category: { _id: "category-a", category: "Category" },
      sub_category: { _id: "subcategory-a" }, base_unit: "Nos",
      priceLevels: [{ pricelevel: "level-a", priceRate: 12 }],
    };
    db.prepare("INSERT INTO offline_product VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      companyId, id, product.product_name, brandId, "category-a", "subcategory-a", JSON.stringify(product));
  }
  const filters = { brandId: "brand-a", categoryId: "category-a", subCategoryId: "subcategory-a", search: "Widget" };
  const first = await repository.listOfflineSaleOrderProductPage(database, "company-a", filters, 1, 20);
  const second = await repository.listOfflineSaleOrderProductPage(database, "company-a", filters, 2, 20);
  assert.equal(first.items.length, 20);
  assert.equal(first.hasMore, true);
  assert.equal(second.items.length, 2);
  assert.equal(second.hasMore, false);
  assert.equal(first.items[0].brand, "Brand");
  assert.equal("priceLevels" in first.items[0], false);
  assert.equal((await repository.getOfflineProduct(database, "company-a", "001")).priceLevels[0].priceRate, 12);
  assert.equal(await repository.getOfflineProduct(database, "company-b", "001"), null);
  assert.deepEqual(Array.from((await repository.listOfflineSaleOrderProductPage(database, "company-a", { search: "Widget 041", brandId: "brand-a" }, 1, 20)).items.map((item) => item._id)), ["041"]);
  db.close();
});

test("Offline adapters require readiness and scoped records without calling APIs", async () => {
  const calls = [];
  let ready = true;
  let product = { _id: "p1", cmp_id: "company-a", product_name: "Widget" };
  const service = loadModule("../src/offline/saleOrderMasters.service.ts", {
    "@/offline/database/database": { withOfflineDatabase: async (userId, work) => { calls.push(["db", userId]); return work({}); } },
    "@/offline/product/productMasterImport.service": {
      getProductMasterDownloadStatus: async (userId, companyId) => { calls.push(["product-status", userId, companyId]); return { isComplete: ready }; },
      validateDownloadedProducts: (products, companyId) => { if (products[0].cmp_id !== companyId || !products[0].product_name) throw new Error("Invalid Product"); },
    },
    "@/offline/product/productMasterRepository": {
      listOfflineSaleOrderProductPage: async (_db, ...args) => { calls.push(["page", ...args]); return { items: [], page: args[2], hasMore: false }; },
      getOfflineProduct: async (_db, companyId, id) => { calls.push(["detail", companyId, id]); return product; },
    },
    "@/offline/priceLevel/priceLevelMasterImport.service": { getPriceLevelMasterDownloadStatus: async () => ({ isComplete: ready }) },
    "@/offline/priceLevel/priceLevelMasterRepository": { listOfflinePriceLevels: async (_db, companyId) => [{ _id: companyId, pricelevel: "Retail" }], validateOfflinePriceLevels: () => {} },
    "@/offline/productFilter/productFilterMasterImport.service": { getProductFilterMasterStatus: async () => ({ isComplete: ready }) },
    "@/offline/productFilter/productFilterMasterRepository": { listOfflineProductFilters: async (_db, companyId, type) => [{ _id: companyId, name: type, filterType: type, categoryId: type === "subcategory" ? "category-a" : null }] },
    "@/offline/additionalCharge/additionalChargeMasterImport.service": { getAdditionalChargeMasterDownloadStatus: async () => ({ isComplete: ready }) },
    "@/offline/additionalCharge/additionalChargeMasterRepository": { listOfflineAdditionalCharges: async (_db, companyId) => [{ _id: companyId, name: "Freight", hsn: null }], validateOfflineAdditionalCharges: () => {} },
  });
  await service.getOfflineSaleOrderProductPage("user-a", "company-a", { brandId: "brand-a" }, 2, 20);
  assert.equal((await service.getOfflineSaleOrderProduct("user-a", "company-a", "p1"))._id, "p1");
  assert.equal((await service.getOfflineSaleOrderPriceLevels("user-a", "company-b"))[0]._id, "company-b");
  assert.equal((await service.getOfflineSaleOrderProductFilters("user-a", "company-a", "brand"))[0].label, "brand");
  assert.equal((await service.getOfflineSaleOrderAdditionalCharges("user-a", "company-a"))[0].name, "Freight");
  assert.ok(calls.every((call) => call[0] !== "api"));
  product = null;
  await assert.rejects(service.getOfflineSaleOrderProduct("user-a", "company-a", "p1"), /no longer available/);
  product = { _id: "p1", cmp_id: "company-b", product_name: "Wrong" };
  await assert.rejects(service.getOfflineSaleOrderProduct("user-a", "company-a", "p1"), /Invalid Product/);
  ready = false;
  const before = calls.filter((call) => call[0] === "db").length;
  await assert.rejects(service.getOfflineSaleOrderProductPage("user-a", "company-a", {}, 1, 20), /Download the Product/);
  assert.equal(calls.filter((call) => call[0] === "db").length, before);
  await assert.rejects(service.getOfflineSaleOrderPriceLevels("user-a", "company-a"), /Download the Price Level/);
  await assert.rejects(service.getOfflineSaleOrderProductFilters("user-a", "company-a", "brand"), /Download the Product Filter/);
  await assert.rejects(service.getOfflineSaleOrderAdditionalCharges("user-a", "company-a"), /Download the Additional Charge/);
  await assert.rejects(service.getOfflineSaleOrderProductPage("", "company-a", {}, 1, 20), /Sign in/);
});

test("Offline query keys include user, company and filters while Online hooks retain API functions", async () => {
  const calls = [];
  const query = { useInfiniteQuery: (options) => options, useQuery: (options) => options };
  const hooks = loadModule("../src/hooks/queries/productQueries.ts", {
    "@tanstack/react-query": query,
    "@/constants/queryKeys": { QUERY_KEYS: { products: ["products"] } },
    "@/offline/product/offlineProductList.service": {},
    "@/offline/saleOrderMasters.service": {
      getOfflineSaleOrderProductPage: async (...args) => { calls.push(["sqlite-products", ...args]); return { page: args[3], hasMore: false, items: [] }; },
      getOfflineSaleOrderPriceLevels: async (...args) => { calls.push(["sqlite-levels", ...args]); return []; },
      getOfflineSaleOrderProductFilters: async (...args) => { calls.push(["sqlite-filters", ...args]); return []; },
    },
    "@/services/product.service": { productService: {
      getProducts: async (...args) => { calls.push(["api-products", ...args]); return { page: 1, hasMore: false, items: [] }; },
      getPriceLevels: async (...args) => { calls.push(["api-levels", ...args]); return []; },
    } },
  });
  const offline = hooks.useInfiniteOfflineSaleOrderProducts("user-a", "company-a", { brandId: "b1" }, true);
  const online = hooks.useInfiniteProductListQuery({ cmp_id: "company-a", enabled: false });
  assert.notDeepEqual(Array.from(offline.queryKey), Array.from(online.queryKey));
  assert.notDeepEqual(Array.from(offline.queryKey), Array.from(hooks.useInfiniteOfflineSaleOrderProducts("user-b", "company-a", { brandId: "b1" }, true).queryKey));
  assert.notDeepEqual(Array.from(offline.queryKey), Array.from(hooks.useInfiniteOfflineSaleOrderProducts("user-a", "company-b", { brandId: "b1" }, true).queryKey));
  assert.notDeepEqual(Array.from(offline.queryKey), Array.from(hooks.useInfiniteOfflineSaleOrderProducts("user-a", "company-a", { brandId: "b2" }, true).queryKey));
  await offline.queryFn({ pageParam: 2 });
  await hooks.useOfflineSaleOrderPriceLevels("user-a", "company-a", true).queryFn();
  await hooks.useOfflineSaleOrderProductFilters("user-a", "company-a", "brand", true).queryFn();
  assert.deepEqual(calls.map((call) => call[0]), ["sqlite-products", "sqlite-levels", "sqlite-filters"]);
  await hooks.useInfiniteProductListQuery({ cmp_id: "company-a", enabled: true }).queryFn({ pageParam: 1 });
  await hooks.usePriceLevelListQuery("company-a", true).queryFn();
  assert.deepEqual(calls.map((call) => call[0]), ["sqlite-products", "sqlite-levels", "sqlite-filters", "api-products", "api-levels"]);
});

test("Additional Charge Offline and Online queries use separate sources", async () => {
  const calls = [];
  const hooks = loadModule("../src/hooks/queries/additionalChargeQueries.ts", {
    "@tanstack/react-query": { useQuery: (options) => options },
    "@/offline/saleOrderMasters.service": {
      getOfflineSaleOrderAdditionalCharges: async (...args) => { calls.push(["sqlite", ...args]); return []; },
    },
    "@/services/additionalCharge.service": {
      additionalChargeService: { getAdditionalCharges: async (...args) => { calls.push(["api", ...args]); return []; } },
    },
  });
  const offline = hooks.useOfflineSaleOrderAdditionalCharges("user-a", "company-a", true);
  const onlineDisabled = hooks.useAdditionalChargeListQuery("company-a", false);
  assert.equal(onlineDisabled.enabled, false);
  assert.notDeepEqual(Array.from(offline.queryKey), Array.from(onlineDisabled.queryKey));
  await offline.queryFn();
  assert.deepEqual(calls.map((call) => call[0]), ["sqlite"]);
  await hooks.useAdditionalChargeListQuery("company-a", true).queryFn({ signal: undefined });
  assert.deepEqual(calls.map((call) => call[0]), ["sqlite", "api"]);
});
