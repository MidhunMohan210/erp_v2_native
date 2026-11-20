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
const payloadSource = readFileSync(new URL("../src/services/saleOrder.service.ts", import.meta.url), "utf8");
const payloadCode = ts.transpileModule(payloadSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const payloadModule = { exports: {} };
vm.runInNewContext(`(function(require, module, exports) { ${payloadCode} })`)(
  () => ({}), payloadModule, payloadModule.exports,
);
const { buildCreateSaleOrderPayload } = payloadModule.exports;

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

for (const scenario of [
  { name: "IGST add and subtract with fractional charge cess", taxType: "igst",
    charges: [charge({ value: "0.335", cess: 1.5, addlCess: 2.5, stateCess: 4 }),
      charge({ value: "1.005", action: "subtract", cess: 1.5, addlCess: 2.5, stateCess: 4 })] },
  { name: "CGST and SGST with independently rounded cess components", taxType: "cgst_sgst",
    charges: [charge({ value: "0.335", cess: 1.5, addlCess: 2.5, stateCess: 4 }),
      charge({ value: "1.005", action: "subtract", cess: 1.5, addlCess: 2.5, stateCess: 4 })] },
]) {
  test(`Offline Sale Order calculation: ${scenario.name}`, async () => {
    const items = calculateSaleOrderItemsPreview([item({ billedQty: 2, rate: 100 })], scenario.taxType);
    const charges = calculateSaleOrderChargesPreview(scenario.charges, scenario.taxType, items.totals.itemTotal, true);
    const payload = buildCreateSaleOrderPayload({
      companyId: "company-1", requestId: "request-1", transactionDate: "2026-11-17",
      selectedSeries: { _id: "series-1", seriesName: "SO" },
      party: { _id: "party-1" }, taxType: scenario.taxType,
      selectedPriceLevel: null, despatchDetails: {}, items: items.items,
      itemTotals: items.totals,
      additionalCharges: charges.charges.map((row, index) => ({
        ...row, _id: `row-${index}`, additionalChargeId: `charge-${index}`,
        option: "Freight", hsn: "9968",
      })),
      additionalChargeTotals: charges.totals,
    });
    const { calculateSaleOrderDocument } = await import(backendUrl.href);
    const backend = calculateSaleOrderDocument(payload.items, payload.additionalCharges,
      null, payload.tax_type, { useFrozenChargeCess: true });
    for (let index = 0; index < backend.charges.length; index += 1) {
      const native = charges.charges[index];
      const saved = payload.additionalCharges[index];
      const calculated = backend.charges[index];
      for (const [nativeField, backendField] of Object.entries({
        igstAmount: "igst_amount", cgstAmount: "cgst_amount", sgstAmount: "sgst_amount",
        taxAmount: "tax_amount", cessAmount: "cess_amount",
        addlCessAmount: "addl_cess_amount", stateCessAmount: "state_cess_amount",
        finalValue: "final_value",
      })) {
        assert.equal(native[nativeField], calculated[backendField], nativeField);
        assert.equal(saved[nativeField], calculated[backendField], `payload ${nativeField}`);
      }
    }
    for (const [payloadField, backendField] of Object.entries({
      totalAdditionalCharge: "totalAdditionalCharge",
      totalAdditionalChargeTaxAmount: "totalAdditionalChargeTax",
      totalAdditionalChargeCessAmt: "totalAdditionalChargeCess",
      totalAdditionalChargeAddlCessAmt: "totalAdditionalChargeAddlCess",
      totalAdditionalChargeStateCessAmt: "totalAdditionalChargeStateCess",
      finalAmount: "grandTotal",
    })) {
      assert.equal(payload[payloadField], backend.totals[backendField], payloadField);
    }
    assert.equal(charges.totals.finalAmount, backend.totals.grandTotal);
    assert.equal(charges.charges[1].finalValue < 0, true);
    assert.equal(charges.charges[1].cessAmount < 0, true);
  });
}

test("Sale Order draft uses offline charge cess only in offline calculation mode", () => {
  const source = readFileSync(new URL("../src/store/voucherDraftSlice.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${code} })`)(
    (name) => {
      if (name === "@reduxjs/toolkit") return require("@reduxjs/toolkit");
      if (name === "@/utils/saleOrder") return { repriceSaleOrderItemForPriceLevel: (row) => row };
      if (name === "@/utils/saleOrderFinancial") return nativeModule.exports;
      throw new Error(`Unexpected import ${name}`);
    }, module, module.exports,
  );
  const slice = module.exports;
  let state = slice.default(undefined, slice.startVoucherDraft({
    voucherType: "saleOrder", companyId: "company-1", transactionDate: "2026-11-17",
    requestId: "request-1",
  }));
  state = slice.default(state, slice.setVoucherItems([item({ billedQty: 2, rate: 100 })]));
  state = slice.default(state, slice.setVoucherAdditionalCharges([charge({
    value: "10", cess: 1, addlCess: 2, stateCess: 3,
  })]));
  assert.equal(state.additionalCharges[0].cessAmount, 0);
  const onlineTotal = state.additionalChargeTotals.finalAmount;
  state = slice.default(state, slice.setVoucherOfflineCalculation(true));
  assert.equal(state.additionalCharges[0].cessAmount, 0.1);
  assert.equal(state.additionalCharges[0].addlCessAmount, 0.2);
  assert.equal(state.additionalCharges[0].stateCessAmount, 0.3);
  assert.equal(state.additionalChargeTotals.finalAmount, onlineTotal + 0.6);
  state = slice.default(state, slice.setVoucherOfflineCalculation(false));
  assert.equal(state.additionalCharges[0].cessAmount, 0);
  assert.equal(state.additionalChargeTotals.finalAmount, onlineTotal);
});

test("removing unavailable charges recalculates the corrected Sale Order amount", () => {
  const source = readFileSync(new URL("../src/store/voucherDraftSlice.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${code} })`)(
    (name) => {
      if (name === "@reduxjs/toolkit") return require("@reduxjs/toolkit");
      if (name === "@/utils/saleOrder") return { repriceSaleOrderItemForPriceLevel: (row) => row };
      if (name === "@/utils/saleOrderFinancial") return nativeModule.exports;
      throw new Error(`Unexpected import ${name}`);
    }, module, module.exports,
  );
  const slice = module.exports;
  let state = slice.default(undefined, slice.startVoucherDraft({
    voucherType: "saleOrder", companyId: "company-1", transactionDate: "2026-11-20",
    requestId: "request-1",
  }));
  state = slice.default(state, slice.setVoucherItems([item({ billedQty: 2, rate: 100 })]));
  const baseAmount = state.itemTotals.itemTotal;
  const deletedFreight = charge({ _id: "deleted-1", additionalChargeId: "deleted-1", value: "10" });
  const deletedPacking = charge({ _id: "deleted-2", additionalChargeId: "deleted-2", value: "20" });
  state = slice.default(state, slice.setVoucherAdditionalCharges([deletedFreight, deletedPacking]));
  assert.equal(state.additionalCharges.length, 2);
  assert.equal(state.additionalChargeTotals.finalAmount > baseAmount, true);
  state = slice.default(state, slice.setVoucherAdditionalCharges([]));
  assert.equal(state.additionalCharges.length, 0);
  assert.equal(state.additionalChargeTotals.totalAdditionalCharge, 0);
  assert.equal(state.additionalChargeTotals.finalAmount, baseAmount);
});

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
