import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");

function loadProductService(api) {
  const source = readFileSync(new URL("../src/services/product.service.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${compiled} })`)(
    (name) => {
      if (name === "@/services/api") return { default: api };
      if (name === "axios") return { isAxiosError: () => false };
      throw new Error(`Unexpected import ${name}`);
    }, module, module.exports,
  );
  return module.exports.productService;
}

test("online product lists request summaries while selection requests full detail", async () => {
  const calls = [];
  const service = loadProductService({
    get: async (path, options) => {
      calls.push({ path, params: options?.params });
      if (path === "/api/product") {
        return { data: { items: [{ _id: "p1", product_name: "Item", GodownList: [{ _id: "row1" }] }], page: 1, hasMore: false } };
      }
      return { data: { _id: "p1", product_name: "Item", priceLevels: [{ priceRate: 100 }], GodownList: [{ _id: "row1", balance_stock: 4 }] } };
    },
  });

  const list = await service.getProducts({ page: 1, cmp_id: "company-a", search: "Item", brand: "brand-a", forSale: true });
  const detail = await service.getProductById("p1", { cmp_id: "company-a" });
  assert.equal(calls[0].path, "/api/product");
  assert.equal(calls[0].params.view, "summary");
  assert.equal(calls[0].params.for_sale, true);
  assert.equal(calls[0].params.cmp_id, "company-a");
  assert.equal(calls[0].params.search, "Item");
  assert.equal(calls[0].params.brand, "brand-a");
  assert.equal(list.items[0].GodownList[0]._id, "row1");
  assert.equal(calls[1].path, "/api/product/p1");
  assert.equal(calls[1].params.cmp_id, "company-a");
  assert.equal(detail.GodownList[0].balance_stock, 4);
  assert.equal(detail.priceLevels[0].priceRate, 100);
});
