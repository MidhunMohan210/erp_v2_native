import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const backendUrl = new URL("../../erp_v2/erp_v2/backend/services/calculation.service.js", import.meta.url);

const source = readFileSync(new URL("../src/utils/saleOrderFinancial.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const nativeModule = { exports: {} };
vm.runInNewContext(`(function(require, module, exports) { ${compiled} })`)(
  require,
  nativeModule,
  nativeModule.exports,
);
const {
  calculateSaleOrderItemsPreview,
  calculateSaleOrderChargesPreview,
} = nativeModule.exports;

function item(overrides = {}) {
  return {
    id: "product-1", actualQty: 1, billedQty: 1, rate: 1,
    taxRate: 18, igst: 18, cgst: 9, sgst: 9, cess: 0, addlCess: 0,
    taxInclusive: false, discountType: "percentage",
    discountPercentage: 0, discountAmount: 0,
    ...overrides,
  };
}

function charge(overrides = {}) {
  return {
    value: "0", action: "add", igst: 18, cgst: 9, sgst: 9,
    ...overrides,
  };
}

const cases = [
  {
    name: "fractional quantity, rate, discount, GST, and cess",
    taxType: "igst",
    items: [item({ billedQty: 1.125, rate: 12.345, discountPercentage: 7.5, cess: 1.25, addlCess: 0.015 })],
    charges: [charge({ value: "2.345" })],
  },
  {
    name: "inclusive GST, fixed discount, and subtracting a charge",
    taxType: "cgst_sgst",
    items: [item({ billedQty: 3, rate: 99.995, taxInclusive: true, discountType: "amount", discountAmount: 12.345 })],
    charges: [charge({ value: "4.555", action: "subtract" })],
  },
  {
    name: "separately rounded CGST and SGST on small values",
    taxType: "cgst_sgst",
    items: [item({ billedQty: 1, rate: 0.06 }), item({ billedQty: 1, rate: 0.06 })],
    charges: [],
  },
  {
    name: "adding and subtracting fractional charges",
    taxType: "igst",
    items: [item({ billedQty: 2, rate: 10.005, discountType: "amount", discountAmount: 0.005 })],
    charges: [charge({ value: "1.005" }), charge({ value: "0.333", action: "subtract" })],
  },
];

for (const scenario of cases) {
  test(`Sales Order calculation: ${scenario.name}`, async (context) => {
    const nativeItems = calculateSaleOrderItemsPreview(scenario.items, scenario.taxType);
    const nativeCharges = calculateSaleOrderChargesPreview(
      scenario.charges, scenario.taxType, nativeItems.totals.itemTotal,
    );

    for (const row of nativeItems.items) {
      assert.equal(Number((row.basePrice - row.discountAmount).toFixed(2)), row.taxableAmount);
      assert.equal(
        Number((row.taxableAmount + row.taxAmount + row.cessAmount + row.addlCessAmount).toFixed(2)),
        row.totalAmount,
      );
      assert.equal(Number((row.igstAmount + row.cgstAmount + row.sgstAmount).toFixed(2)), row.taxAmount);
    }
    assert.equal(
      Number((nativeItems.totals.itemTotal + nativeCharges.totals.totalAdditionalCharge).toFixed(2)),
      nativeCharges.totals.finalAmount,
    );

    if (!existsSync(backendUrl)) {
      context.diagnostic("Backend checkout unavailable; local reconciliation assertions still ran.");
      return;
    }
    const { calculateSaleOrderDocument } = await import(backendUrl.href);
    const backend = calculateSaleOrderDocument(scenario.items, scenario.charges, null, scenario.taxType);
    const itemFields = {
      basePrice: "base_price", discountAmount: "discount_amount", taxableAmount: "taxable_amount",
      igstAmount: "igst_amount", cgstAmount: "cgst_amount", sgstAmount: "sgst_amount",
      taxAmount: "tax_amount", cessAmount: "cess_amount", addlCessAmount: "addl_cess_amount",
      totalAmount: "total_amount",
    };
    for (let index = 0; index < backend.items.length; index += 1) {
      for (const [nativeField, backendField] of Object.entries(itemFields)) {
        assert.equal(nativeItems.items[index][nativeField], backend.items[index][backendField], nativeField);
      }
    }
    const chargeFields = {
      igstAmount: "igst_amount", cgstAmount: "cgst_amount", sgstAmount: "sgst_amount",
      taxAmount: "tax_amount", finalValue: "final_value",
    };
    for (let index = 0; index < backend.charges.length; index += 1) {
      for (const [nativeField, backendField] of Object.entries(chargeFields)) {
        assert.equal(nativeCharges.charges[index][nativeField], backend.charges[index][backendField], nativeField);
      }
    }
    const totalFields = {
      subTotal: "subtotal", totalDiscount: "totalDiscount", taxableAmount: "taxableAmount",
      totalIgstAmount: "totalIgst", totalCgstAmount: "totalCgst", totalSgstAmount: "totalSgst",
      totalCessAmount: "totalCess", totalAddlCessAmount: "totalAddlCess",
      totalTaxAmount: "totalTax", itemTotal: "itemTotal",
      totalAdditionalCharge: "totalAdditionalCharge",
      totalAdditionalChargeTaxAmount: "totalAdditionalChargeTax",
      totalAdditionalChargeIgstAmount: "totalAdditionalChargeIgst",
      totalAdditionalChargeCgstAmount: "totalAdditionalChargeCgst",
      totalAdditionalChargeSgstAmount: "totalAdditionalChargeSgst",
      totalAdditionalChargeCessAmount: "totalAdditionalChargeCess",
      totalAdditionalChargeAddlCessAmount: "totalAdditionalChargeAddlCess",
      totalAdditionalChargeStateCessAmount: "totalAdditionalChargeStateCess",
      amountWithAdditionalCharge: "amountWithAdditionalCharge", finalAmount: "grandTotal",
    };
    const nativeTotals = { ...nativeItems.totals, ...nativeCharges.totals };
    for (const [nativeField, backendField] of Object.entries(totalFields)) {
      assert.equal(nativeTotals[nativeField], backend.totals[backendField], nativeField);
    }
  });
}

test("Price Level reprices every item, including a manual rate, and missing rates become zero", () => {
  const source = readFileSync(new URL("../src/utils/saleOrder.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${compiled} })`)(
    require, module, module.exports,
  );
  const { repriceSaleOrderItemForPriceLevel } = module.exports;
  const rows = [
    item({ rate: 99, initialPriceSource: "manual", priceLevels: [{ priceLevel: "level-2", priceRate: 7.25 }] }),
    item({ id: "product-2", rate: 12, initialPriceSource: "priceLevel", priceLevels: [] }),
  ];
  const repriced = rows.map((row) => repriceSaleOrderItemForPriceLevel(row, "level-2"));
  assert.equal(repriced[0].rate, 7.25);
  assert.equal(repriced[1].rate, 0);
  assert.equal(repriced[0].initialPriceSource, "priceLevel");
  assert.equal(repriced[1].priceLevelId, "level-2");
});
