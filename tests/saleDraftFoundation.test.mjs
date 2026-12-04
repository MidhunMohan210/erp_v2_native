import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const toolkit = require("@reduxjs/toolkit");
const source = readFileSync(
  new URL("../src/store/saleDraftSlice.ts", import.meta.url),
  "utf8",
);

function loadSaleDraftSlice() {
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${compiled} })`)(
    (name) => {
      if (name === "@reduxjs/toolkit") return toolkit;
      if (name === "@/utils/sale") {
        return {
          calculateSaleItems: (items) => ({
            items,
            totals: { itemTotal: 0 },
          }),
        };
      }
      if (name === "@/utils/additionalCharge") {
        return {
          calculateAdditionalChargeTotals: (charges) => ({
            charges,
            totals: { finalAmount: 0 },
          }),
        };
      }
      throw new Error(`Unexpected runtime import: ${name}`);
    },
    module,
    module.exports,
  );
  return module.exports;
}

const saleDraft = loadSaleDraftSlice();

test("legacy Sale actions continue to use the normal Sale slot", () => {
  let state = saleDraft.default(undefined, { type: "init" });

  state = saleDraft.default(
    state,
    saleDraft.startSaleDraft({
      companyId: "company-a",
      transactionDate: "2026-12-04",
    }),
  );
  state = saleDraft.default(state, saleDraft.setSaleDate("2026-12-05"));

  assert.equal(state.sale.saleType, "sale");
  assert.equal(state.sale.companyId, "company-a");
  assert.equal(state.sale.transactionDate, "2026-12-05");
  assert.equal(state.vanSale.companyId, "");
  assert.equal(state.vanSale.saleType, "van_sale");
});

test("Sale and Van Sale draft actions are isolated", () => {
  let state = saleDraft.default(undefined, { type: "init" });

  state = saleDraft.default(
    state,
    saleDraft.startSaleDraft({
      saleMode: "van_sale",
      value: { companyId: "company-a", transactionDate: "2026-12-06" },
    }),
  );
  state = saleDraft.default(
    state,
    saleDraft.setSaleDate({ saleMode: "van_sale", value: "2026-12-07" }),
  );
  state = saleDraft.default(
    state,
    saleDraft.setSaleDocumentGodown({ saleMode: "van_sale", value: "van-a" }),
  );

  assert.equal(state.vanSale.transactionDate, "2026-12-07");
  assert.equal(state.vanSale.documentGodownId, "van-a");
  assert.equal(state.sale.transactionDate, "");
  assert.equal(state.sale.documentGodownId, null);
});

test("resetting one draft preserves the other, while context reset clears both", () => {
  let state = saleDraft.default(undefined, { type: "init" });
  state = saleDraft.default(
    state,
    saleDraft.startSaleDraft({ companyId: "company-a", transactionDate: "2026-12-04" }),
  );
  state = saleDraft.default(
    state,
    saleDraft.startSaleDraft({
      saleMode: "van_sale",
      value: { companyId: "company-a", transactionDate: "2026-12-04" },
    }),
  );

  state = saleDraft.default(state, saleDraft.resetSaleDraft());
  assert.equal(state.sale.companyId, "");
  assert.equal(state.vanSale.companyId, "company-a");

  state = saleDraft.default(state, saleDraft.resetAllSaleDrafts());
  assert.equal(state.sale.companyId, "");
  assert.equal(state.vanSale.companyId, "");
  assert.equal(state.vanSale.documentGodownId, null);
});
