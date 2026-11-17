import { Decimal } from "decimal.js";

import type {
  SaleOrderAdditionalCharge,
  SaleOrderAdditionalChargeTotals,
  SaleOrderItem,
  SaleOrderItemTotals,
} from "@/types/saleOrder";
import type { SaleTaxType } from "@/types/voucher";

const zero = new Decimal(0);

function decimal(value: number | string | null | undefined): Decimal {
  return new Decimal(value === "" || value == null ? 0 : value);
}

function money(value: Decimal): Decimal {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total.plus(value), zero).toNumber();
}

export function calculateSaleOrderItemPreview(
  item: SaleOrderItem,
  taxType: SaleTaxType,
): SaleOrderItem {
  const billedQty = decimal(item.billedQty);
  const rate = decimal(item.rate);
  // The backend prefers Product IGST as the total GST rate, then CGST + SGST.
  const gstRate = decimal(item.taxRate || item.igst || item.cgst + item.sgst);
  const gross = billedQty.times(rate);
  const base = item.taxInclusive && gstRate.gt(0)
    ? gross.div(new Decimal(1).plus(gstRate.div(100)))
    : gross;
  const requestedDiscount = item.discountType === "percentage"
    ? base.times(decimal(item.discountPercentage)).div(100)
    : decimal(item.discountAmount);
  const discount = Decimal.min(Decimal.max(requestedDiscount, zero), base);
  const taxable = base.minus(discount);

  // Round each finalized line component, then sum those same saved values.
  const baseSaved = money(base);
  const discountSaved = Decimal.min(baseSaved, money(discount));
  const taxableSaved = baseSaved.minus(discountSaved);
  const igst = taxType === "igst" ? money(taxable.times(gstRate).div(100)) : zero;
  const cgst = taxType === "cgst_sgst" ? money(taxable.times(gstRate).div(200)) : zero;
  const sgst = taxType === "cgst_sgst" ? money(taxable.times(gstRate).div(200)) : zero;
  const tax = igst.plus(cgst).plus(sgst);
  const cess = money(taxable.times(decimal(item.cess)).div(100));
  const addlCess = money(billedQty.times(decimal(item.addlCess)));
  const discountPercentage = item.discountType === "percentage"
    ? item.discountPercentage
    : base.gt(0) ? discount.div(base).times(100).toNumber() : 0;

  return {
    ...item,
    taxType,
    taxRate: gstRate.toNumber(),
    discountPercentage,
    discountAmount: discountSaved.toNumber(),
    basePrice: baseSaved.toNumber(),
    taxableAmount: taxableSaved.toNumber(),
    igstAmount: igst.toNumber(),
    cgstAmount: cgst.toNumber(),
    sgstAmount: sgst.toNumber(),
    taxAmount: tax.toNumber(),
    cessAmount: cess.toNumber(),
    addlCessAmount: addlCess.toNumber(),
    totalAmount: taxableSaved.plus(tax).plus(cess).plus(addlCess).toNumber(),
  };
}

export function calculateSaleOrderItemsPreview(
  items: SaleOrderItem[],
  taxType: SaleTaxType,
): { items: SaleOrderItem[]; totals: SaleOrderItemTotals } {
  const calculatedItems = items.map((item) => calculateSaleOrderItemPreview(item, taxType));
  return {
    items: calculatedItems,
    totals: {
      subTotal: sum(calculatedItems.map((item) => item.basePrice)),
      totalDiscount: sum(calculatedItems.map((item) => item.discountAmount)),
      taxableAmount: sum(calculatedItems.map((item) => item.taxableAmount)),
      totalIgstAmount: sum(calculatedItems.map((item) => item.igstAmount)),
      totalCgstAmount: sum(calculatedItems.map((item) => item.cgstAmount)),
      totalSgstAmount: sum(calculatedItems.map((item) => item.sgstAmount)),
      totalCessAmount: sum(calculatedItems.map((item) => item.cessAmount)),
      totalAddlCessAmount: sum(calculatedItems.map((item) => item.addlCessAmount)),
      totalTaxAmount: sum(calculatedItems.map((item) => item.taxAmount)),
      itemTotal: sum(calculatedItems.map((item) => item.totalAmount)),
    },
  };
}

export function calculateSaleOrderChargePreview(
  charge: SaleOrderAdditionalCharge,
  taxType: SaleTaxType,
  useFrozenCess = false,
): SaleOrderAdditionalCharge {
  const value = decimal(charge.value);
  const sign = charge.action === "subtract" ? -1 : 1;
  const igst = taxType === "igst" ? money(value.times(decimal(charge.igst)).div(100)) : zero;
  const cgst = taxType === "cgst_sgst" ? money(value.times(decimal(charge.cgst)).div(100)) : zero;
  const sgst = taxType === "cgst_sgst" ? money(value.times(decimal(charge.sgst)).div(100)) : zero;
  const tax = igst.plus(cgst).plus(sgst);
  // Offline sync uses the saved charge rates; Online keeps its existing zero-cess treatment.
  const cess = useFrozenCess ? money(value.times(decimal(charge.cess)).div(100)) : zero;
  const addlCess = useFrozenCess ? money(value.times(decimal(charge.addlCess)).div(100)) : zero;
  const stateCess = useFrozenCess ? money(value.times(decimal(charge.stateCess)).div(100)) : zero;
  const signed = (amount: Decimal) => amount.times(sign).toNumber();

  return {
    ...charge,
    igstAmount: signed(igst),
    cgstAmount: signed(cgst),
    sgstAmount: signed(sgst),
    taxAmount: signed(tax),
    cessAmount: signed(cess),
    addlCessAmount: signed(addlCess),
    stateCessAmount: signed(stateCess),
    finalValue: signed(money(value).plus(tax).plus(cess).plus(addlCess).plus(stateCess)),
  };
}

export function calculateSaleOrderChargesPreview(
  charges: SaleOrderAdditionalCharge[],
  taxType: SaleTaxType,
  itemTotal: number,
  useFrozenCess = false,
): { charges: SaleOrderAdditionalCharge[]; totals: SaleOrderAdditionalChargeTotals } {
  const calculatedCharges = charges.map((charge) => calculateSaleOrderChargePreview(charge, taxType, useFrozenCess));
  const totalAdditionalCharge = sum(calculatedCharges.map((charge) => charge.finalValue));
  const finalAmount = decimal(itemTotal).plus(totalAdditionalCharge).toNumber();
  return {
    charges: calculatedCharges,
    totals: {
      totalAdditionalCharge,
      totalAdditionalChargeTaxAmount: sum(calculatedCharges.map((charge) => charge.taxAmount)),
      totalAdditionalChargeIgstAmount: sum(calculatedCharges.map((charge) => charge.igstAmount)),
      totalAdditionalChargeCgstAmount: sum(calculatedCharges.map((charge) => charge.cgstAmount)),
      totalAdditionalChargeSgstAmount: sum(calculatedCharges.map((charge) => charge.sgstAmount)),
      totalAdditionalChargeCessAmount: sum(calculatedCharges.map((charge) => charge.cessAmount)),
      totalAdditionalChargeAddlCessAmount: sum(calculatedCharges.map((charge) => charge.addlCessAmount)),
      totalAdditionalChargeStateCessAmount: sum(calculatedCharges.map((charge) => charge.stateCessAmount)),
      amountWithAdditionalCharge: finalAmount,
      finalAmount,
    },
  };
}
