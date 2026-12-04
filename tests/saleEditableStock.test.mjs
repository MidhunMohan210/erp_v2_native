import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");

function loadSaleUtils() {
  const source = readFileSync(new URL("../src/utils/sale.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${compiled} })`)(
    (name) => {
      if (name === "@/utils/saleOrder") {
        return { calculateSaleOrderItems: () => ({}), createSaleOrderItem: () => ({}) };
      }
      throw new Error(`Unexpected import: ${name}`);
    },
    module,
    module.exports,
  );
  return module.exports;
}

const sale = loadSaleUtils();

test("Van Sale edit returns the original voucher quantity to editable row availability", () => {
  const row = { _id: "showroom-row", balance_stock: 8 };
  const originalItems = [{ id: "line-a", godownStockRowId: "showroom-row", actualQty: 2 }];

  assert.equal(
    sale.getEditableRemainingStock(row, originalItems, originalItems),
    8,
  );
  assert.equal(
    sale.getEditableRemainingStock(row, originalItems, [
      { ...originalItems[0], actualQty: 3 },
    ]),
    7,
  );
  assert.equal(
    sale.getEditableRemainingStock(row, originalItems, []),
    10,
  );
});
