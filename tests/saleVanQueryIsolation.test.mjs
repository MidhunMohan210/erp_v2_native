import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");

function loadModule(path, modules) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${compiled} })`)(
    (name) => {
      if (!(name in modules)) throw new Error(`Unexpected import: ${name}`);
      return modules[name];
    },
    module,
    module.exports,
  );
  return module.exports;
}

test("product service preserves Sale requests and sends Van Sale mode for list and detail", async () => {
  const calls = [];
  const service = loadModule("../src/services/product.service.ts", {
    axios: { isAxiosError: () => false },
    "@/services/api": {
      default: {
        get: async (path, options) => {
          calls.push({ path, params: options?.params });
          return path === "/api/product"
            ? { data: { items: [], page: 1, hasMore: false } }
            : { data: { _id: "product-a" } };
        },
      },
    },
  }).productService;

  await service.getProducts({ page: 1, cmp_id: "company-a", forSale: true });
  await service.getProducts({ page: 1, cmp_id: "company-a", forSale: true, saleMode: "van_sale" });
  await service.getProducts({ page: 1, cmp_id: "company-a", forSale: true, saleMode: "van_sale", saleId: "historical-sale" });
  await service.getProductById("product-a", { cmp_id: "company-a" });
  await service.getProductById("product-a", { cmp_id: "company-a", saleMode: "van_sale" });
  await service.getProductById("product-a", { cmp_id: "company-a", saleMode: "van_sale", saleId: "historical-sale" });

  assert.equal("sale_type" in calls[0].params, false);
  assert.equal(calls[1].params.sale_type, "van_sale");
  assert.equal(calls[2].params.sale_id, "historical-sale");
  assert.deepEqual(JSON.parse(JSON.stringify(calls[3].params)), { cmp_id: "company-a" });
  assert.deepEqual(JSON.parse(JSON.stringify(calls[4].params)), { cmp_id: "company-a", sale_type: "van_sale" });
  assert.deepEqual(JSON.parse(JSON.stringify(calls[5].params)), {
    cmp_id: "company-a", sale_type: "van_sale", sale_id: "historical-sale",
  });
});

test("product list and detail cache keys isolate Van Sale search and pagination", async () => {
  const calls = [];
  const hooks = loadModule("../src/hooks/queries/productQueries.ts", {
    "@tanstack/react-query": {
      useInfiniteQuery: (options) => options,
      useQuery: (options) => options,
      useMutation: (options) => options,
      useQueryClient: () => ({ invalidateQueries: async () => {}, removeQueries: async () => {} }),
    },
    "@/constants/queryKeys": { QUERY_KEYS: { products: ["products"] } },
    "@/offline/product/offlineProductList.service": {},
    "@/offline/saleOrderMasters.service": {},
    "@/services/product.service": {
      productService: {
        getProducts: async (input) => { calls.push(input); return { page: 1, hasMore: false, items: [] }; },
      },
    },
  });

  const normal = hooks.useInfiniteProductListQuery({
    cmp_id: "company-a", search: "soap", limit: 40, forSale: true,
  });
  const van = hooks.useInfiniteProductListQuery({
    cmp_id: "company-a", search: "soap", limit: 40, forSale: true, saleMode: "van_sale",
  });
  const differentPageSize = hooks.useInfiniteProductListQuery({
    cmp_id: "company-a", search: "soap", limit: 20, forSale: true, saleMode: "van_sale",
  });
  const historicalVanEdit = hooks.useInfiniteProductListQuery({
    cmp_id: "company-a", search: "soap", limit: 40, forSale: true,
    saleMode: "van_sale", saleId: "historical-sale",
  });

  assert.deepEqual(JSON.parse(JSON.stringify(normal.queryKey)), [
    "products",
    "infinite-list",
    {
      cmp_id: "company-a",
      limit: 40,
      search: "soap",
      brand: "",
      category: "",
      subcategory: "",
      forSale: true,
      view: "summary",
    },
  ]);
  assert.notDeepEqual(Array.from(normal.queryKey), Array.from(van.queryKey));
  assert.notDeepEqual(Array.from(van.queryKey), Array.from(differentPageSize.queryKey));
  assert.notDeepEqual(Array.from(van.queryKey), Array.from(historicalVanEdit.queryKey));
  assert.deepEqual(Array.from(hooks.productQueryKeys.detail("product-a", "company-a")), ["products", "detail", "product-a", "company-a"]);
  assert.notDeepEqual(
    Array.from(hooks.productQueryKeys.detail("product-a", "company-a")),
    Array.from(hooks.productQueryKeys.detail("product-a", "company-a", "van_sale")),
  );

  await van.queryFn({ pageParam: 2 });
  assert.equal(calls[0].saleMode, "van_sale");
  assert.equal(calls[0].page, 2);
  await historicalVanEdit.queryFn({ pageParam: 1 });
  assert.equal(calls[1].saleId, "historical-sale");
});

test("Van Sale voucher series and allocation queries use dedicated scoped keys", async () => {
  const calls = [];
  const voucherHooks = loadModule("../src/hooks/queries/voucherQueries.ts", {
    "@tanstack/react-query": { useQuery: (options) => options, useInfiniteQuery: (options) => options },
    "@/constants/queryKeys": { QUERY_KEYS: { voucherSeries: ["voucher-series"], vouchers: ["vouchers"] } },
    "@/offline/voucherSeries/offlineVoucherSeriesList.service": {},
    "@/services/voucherSeries.service": {
      voucherSeriesService: { getVoucherSeries: async (input) => { calls.push(input); return { series: [] }; } },
    },
    "@/services/voucher.service": { voucherService: {} },
    "@/utils/voucher": { DAYBOOK_VOUCHER_TYPES: [] },
  });
  const vanSeries = voucherHooks.useVoucherSeriesListQuery("company-a", "vanSale");
  assert.notDeepEqual(
    Array.from(voucherHooks.voucherSeriesQueryKeys.list("company-a", "sale")),
    Array.from(vanSeries.queryKey),
  );
  await vanSeries.queryFn();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ cmp_id: "company-a", voucherType: "vanSale" }]);

  const userHooks = loadModule("../src/hooks/queries/userQueries.ts", {
    "@tanstack/react-query": { useQuery: (options) => options },
    "@/constants/queryKeys": { QUERY_KEYS: { users: ["users"] } },
    "@/hooks/queries/productQueries": {
      productQueryKeys: { vanSaleLists: (companyId) => ["products", "infinite-list", { cmp_id: companyId, forSale: true, saleMode: "van_sale" }] },
    },
    "@/services/user.service": {
      userService: { getVanAllocation: async (...args) => { calls.push(args); return { vanGodownId: "van-a" }; } },
    },
  });
  const allocation = userHooks.useVanAllocationQuery("user-a", "company-a", true);
  assert.equal(
    userHooks.getVanSaleEntryState({
      role: "staff",
      isOffline: false,
      isFetching: false,
      isSuccess: true,
      vanGodownId: "van-a",
    }),
    "ready",
  );
  assert.equal(
    userHooks.getVanSaleEntryState({
      role: "staff",
      isOffline: false,
      isFetching: false,
      isSuccess: true,
      vanGodownId: null,
    }),
    "unavailable",
  );
  assert.equal(
    userHooks.getVanSaleEntryState({
      role: "admin",
      isOffline: true,
      isFetching: false,
      isSuccess: true,
      vanGodownId: "van-a",
    }),
    "unavailable",
  );
  assert.equal(
    userHooks.getVanSaleEntryState({
      role: "staff",
      isOffline: false,
      isFetching: true,
      isSuccess: false,
    }),
    "loading",
  );
  assert.notDeepEqual(
    Array.from(allocation.queryKey),
    Array.from(userHooks.vanAllocationQueryKeys.current("user-b", "company-a")),
  );
  assert.notDeepEqual(
    Array.from(allocation.queryKey),
    Array.from(userHooks.vanAllocationQueryKeys.current("user-a", "company-b")),
  );
  await allocation.queryFn();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))), ["company-a", null]);

  const invalidations = [];
  await userHooks.invalidateVanSaleProductQueries({
    invalidateQueries: async (options) => { invalidations.push(options.queryKey); },
  }, "company-a");
  assert.deepEqual(invalidations, [["products", "infinite-list", { cmp_id: "company-a", forSale: true, saleMode: "van_sale" }]]);
});

test("Sale and Van Sale voucher lists send isolated subtype requests and cache keys", async () => {
  const calls = [];
  const service = loadModule("../src/services/voucher.service.ts", {
    "@/services/api": {
      default: {
        get: async (path, options) => {
          calls.push({ path, params: options?.params });
          return { data: { data: { page: 1, limit: 20, hasMore: false, vouchers: [] } } };
        },
      },
    },
  }).voucherService;

  await service.getVoucherList({
    cmpId: "company-a", voucherType: "sale", saleType: "sale", date: "2026-12-04",
  });
  await service.getVoucherList({
    cmpId: "company-a", voucherType: "sale", saleType: "van_sale", date: "2026-12-04",
  });

  assert.equal(calls[0].params.sale_type, "sale");
  assert.equal(calls[1].params.sale_type, "van_sale");

  const hooks = loadModule("../src/hooks/queries/voucherQueries.ts", {
    "@tanstack/react-query": { useQuery: (options) => options, useInfiniteQuery: (options) => options },
    "@/constants/queryKeys": { QUERY_KEYS: { voucherSeries: ["voucher-series"], vouchers: ["vouchers"] } },
    "@/offline/voucherSeries/offlineVoucherSeriesList.service": {},
    "@/services/voucherSeries.service": { voucherSeriesService: {} },
    "@/services/voucher.service": { voucherService: service },
    "@/utils/voucher": { DAYBOOK_VOUCHER_TYPES: ["saleOrder", "sale", "vanSale", "receipt"] },
  });

  const normalSale = hooks.useVoucherListQuery("company-a", "sale", "2026-12-04", true, "sale");
  const vanSale = hooks.useVoucherListQuery("company-a", "sale", "2026-12-04", true, "van_sale");
  assert.notDeepEqual(Array.from(normalSale.queryKey), Array.from(vanSale.queryKey));

  const vanDaybook = hooks.useDaybookQuery("company-a", {
    from: "2026-12-01", to: "2026-12-04", voucherTypes: ["vanSale"],
  });
  assert.equal(vanDaybook.queryKey.at(-1), "van_sale");
  await vanDaybook.queryFn({ pageParam: 2 });
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1).params)), {
    cmpId: "company-a",
    from: "2026-12-01",
    to: "2026-12-04",
    voucherType: "sale",
    sale_type: "van_sale",
    page: 2,
    limit: 20,
  });

  const mixedVanDaybook = hooks.useDaybookQuery("company-a", {
    from: "2026-12-01", to: "2026-12-04", voucherTypes: ["vanSale", "receipt"],
  });
  await mixedVanDaybook.queryFn({ pageParam: 1 });
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1).params)), {
    cmpId: "company-a",
    from: "2026-12-01",
    to: "2026-12-04",
    voucherType: "sale,receipt",
    sale_type: "van_sale",
    page: 1,
    limit: 20,
  });
});
