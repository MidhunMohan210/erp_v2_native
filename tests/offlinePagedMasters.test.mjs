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

function openDatabase() {
  const database = new sqlite.DatabaseSync(":memory:");
  return {
    exec: (sql) => database.exec(sql),
    run: (sql, ...values) => database.prepare(sql).run(...values),
    getAllAsync: async (sql, ...values) => database.prepare(sql).all(...values),
    getFirstAsync: async (sql, ...values) => database.prepare(sql).get(...values) ?? null,
    close: () => database.close(),
  };
}

test("offline customer pages read only list fields, search locally, and isolate company and type", { skip: !sqlite }, async () => {
  const repository = loadModule("../src/offline/party/partyMasterRepository.ts");
  const database = openDatabase();
  database.exec(`CREATE TABLE offline_party (
    cmp_id TEXT, _id TEXT, partyName TEXT, mobileNumber TEXT, emailID TEXT,
    partyType TEXT, source TEXT, sync_status TEXT, billingAddress TEXT
  )`);
  for (let index = 1; index <= 45; index += 1) {
    const id = String(index).padStart(3, "0");
    database.run("INSERT INTO offline_party VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      "company-a", id, `Customer ${id}`, `900${id}`, `${id}@example.com`,
      "party", "manual", "synced", `Address ${id}`);
  }
  database.run("INSERT INTO offline_party VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    "company-a", "pending", "Pending", "", "", "party", "manual", "pending", "Address");
  database.run("INSERT INTO offline_party VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    "company-b", "other", "Other", "", "", "party", "manual", "synced", "Address");

  const first = await repository.readSavedPartyPage(database, "company-a", "", 1, 20, "party", true);
  const second = await repository.readSavedPartyPage(database, "company-a", "", 2, 20, "party", true);
  const last = await repository.readSavedPartyPage(database, "company-a", "", 3, 20, "party", true);
  assert.equal(first.items.length, 20);
  assert.equal(first.hasMore, true);
  assert.equal(second.items[0]._id, "021");
  assert.equal(last.items.length, 5);
  assert.equal(last.hasMore, false);
  assert.equal("billingAddress" in first.items[0], false);
  assert.deepEqual((await repository.readSavedPartyPage(database, "company-a", "900042", 1, 20, "party", true)).items.map((item) => item._id), ["042"]);
  assert.equal((await repository.readSavedPartyPage(database, "company-b", "", 1, 20, "party", true)).items.length, 1);
  assert.equal((await repository.getDownloadedPartyById(database, "company-a", "042")).billingAddress, "Address 042");
  database.close();
});

test("offline product pages project visible fields without returning full JSON", { skip: !sqlite }, async () => {
  const repository = loadModule("../src/offline/product/productMasterRepository.ts");
  const database = openDatabase();
  database.exec("CREATE TABLE offline_product (company_id TEXT, product_id TEXT, product_name TEXT, product_data TEXT)");
  for (let index = 1; index <= 43; index += 1) {
    const id = String(index).padStart(3, "0");
    database.run("INSERT INTO offline_product VALUES (?, ?, ?, ?)",
      "company-a", id, `Product ${id}`,
      JSON.stringify({ _id: id, cmp_id: "company-a", product_code: `SKU-${id}`, product_source: "manual", priceLevels: [{ priceRate: 50 }] }));
  }
  database.run("INSERT INTO offline_product VALUES (?, ?, ?, ?)", "company-b", "other", "Other", "{}");
  const first = await repository.listOfflineProductPage(database, "company-a", "", 1, 20);
  const last = await repository.listOfflineProductPage(database, "company-a", "", 3, 20);
  assert.equal(first.items.length, 20);
  assert.equal(first.hasMore, true);
  assert.equal(first.items[0].product_code, "SKU-001");
  assert.equal("priceLevels" in first.items[0], false);
  assert.equal(last.items.length, 3);
  assert.equal(last.hasMore, false);
  assert.deepEqual((await repository.listOfflineProductPage(database, "company-a", "Product 042", 1, 20)).items.map((item) => item._id), ["042"]);
  assert.equal((await repository.listOfflineProductPage(database, "company-b", "", 1, 20)).items.length, 1);
  database.close();
});

test("paged Offline hooks keep user, company, and search separate from Online queries", async () => {
  const calls = [];
  const query = {
    useInfiniteQuery: (options) => options,
    useQuery: (options) => options,
    useMutation: () => undefined,
    useQueryClient: () => undefined,
  };
  const partyHooks = loadModule("../src/hooks/queries/partyQueries.ts", {
    "@tanstack/react-query": query,
    "@/constants/queryKeys": { QUERY_KEYS: { parties: ["parties"] } },
    "@/offline/party/offlinePartyList.service": {
      getSavedOfflineParties: async () => [],
      getOfflinePartyPage: async (...args) => { calls.push(["party", ...args]); return { items: [], page: args[3], hasMore: false }; },
    },
    "@/offline/party/offlineVoucherParty.service": {
      listOfflineVoucherParties: async () => [],
      getOfflineVoucherPartyPage: async (...args) => { calls.push(["voucher-party", ...args]); return { items: [], page: args[3], hasMore: false }; },
    },
    "@/services/party.service": { partyService: { getParties: async () => { throw new Error("Online API called"); } } },
  });
  const productHooks = loadModule("../src/hooks/queries/productQueries.ts", {
    "@tanstack/react-query": query,
    "@/constants/queryKeys": { QUERY_KEYS: { products: ["products"] } },
    "@/offline/product/offlineProductList.service": {
      getSavedOfflineProducts: async () => [],
      getOfflineProductPage: async (...args) => { calls.push(["product", ...args]); return { items: [], page: args[3], hasMore: false }; },
    },
    "@/offline/saleOrderMasters.service": {},
    "@/services/product.service": { productService: { getProducts: async () => { throw new Error("Online API called"); } } },
  });
  const party = partyHooks.useInfiniteOfflinePartyListQuery("user-a", "company-a", "Acme", true);
  const voucherParty = partyHooks.useInfiniteOfflineVoucherPartyListQuery("user-a", "company-a", "Acme", "party", true);
  const product = productHooks.useInfiniteOfflineProductListQuery("user-a", "company-a", "Widget", true);
  assert.equal(party.enabled, true);
  assert.equal(voucherParty.enabled, true);
  assert.equal(product.enabled, true);
  assert.notDeepEqual(Array.from(party.queryKey), Array.from(partyHooks.useInfiniteOfflinePartyListQuery("user-a", "company-b", "Acme", true).queryKey));
  assert.notDeepEqual(Array.from(product.queryKey), Array.from(productHooks.useInfiniteOfflineProductListQuery("user-b", "company-a", "Widget", true).queryKey));
  await party.queryFn({ pageParam: 2 });
  await voucherParty.queryFn({ pageParam: 3 });
  await product.queryFn({ pageParam: 4 });
  assert.deepEqual(calls, [
    ["party", "user-a", "company-a", "Acme", 2, 20],
    ["voucher-party", "user-a", "company-a", "Acme", 3, 20, "party"],
    ["product", "user-a", "company-a", "Widget", 4, 20],
  ]);
  assert.equal(party.getNextPageParam({ page: 2, hasMore: true }), 3);
  assert.equal(product.getNextPageParam({ page: 4, hasMore: false }), undefined);
});

test("paged services use the authenticated database and refuse incomplete voucher masters", async () => {
  const calls = [];
  const withOfflineDatabase = async (userId, work) => {
    calls.push(["database", userId]);
    return work({});
  };
  const partyService = loadModule("../src/offline/party/offlinePartyList.service.ts", {
    "@/offline/database/database": { withOfflineDatabase },
    "./partyMasterRepository": {
      readSavedPartyPage: async (_db, ...args) => { calls.push(["party", ...args]); return { items: [], page: args[2], hasMore: false }; },
    },
  });
  const productService = loadModule("../src/offline/product/offlineProductList.service.ts", {
    "@/offline/database/database": { withOfflineDatabase },
    "./productMasterRepository": {
      listOfflineProductPage: async (_db, ...args) => { calls.push(["product", ...args]); return { items: [], page: args[2], hasMore: false }; },
    },
  });
  await partyService.getOfflinePartyPage("user-a", "company-a", "Acme", 2, 20);
  await productService.getOfflineProductPage("user-a", "company-b", "Widget", 3, 20);
  assert.deepEqual(calls, [
    ["database", "user-a"], ["party", "company-a", "Acme", 2, 20],
    ["database", "user-a"], ["product", "company-b", "Widget", 3, 20],
  ]);
  assert.throws(() => partyService.getOfflinePartyPage("", "company-a", "", 1, 20), /Sign in/);

  const voucherService = loadModule("../src/offline/party/offlineVoucherParty.service.ts", {
    "@/offline/database/database": { withOfflineDatabase },
    "./partyMasterImport.service": { getPartyMasterDownloadStatus: async () => ({ isComplete: false }) },
    "./partyMasterRepository": { readSavedPartyPage: async () => { throw new Error("SQLite should not be read"); } },
  });
  await assert.rejects(voucherService.getOfflineVoucherPartyPage("user-a", "company-a", "", 1, 20), /Download the Party master/);
  assert.equal(calls.length, 4);
});
