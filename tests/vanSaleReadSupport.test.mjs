import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const voucherList = readFileSync(
  new URL("../src/app/voucher-list.tsx", import.meta.url),
  "utf8",
);
const daybook = readFileSync(
  new URL("../src/app/daybook.tsx", import.meta.url),
  "utf8",
);
const daybookFilter = readFileSync(
  new URL("../src/components/daybook/DaybookFilterSheet.tsx", import.meta.url),
  "utf8",
);
const saleDetail = readFileSync(
  new URL("../src/app/sale-detail.tsx", import.meta.url),
  "utf8",
);
const todayTransactions = readFileSync(
  new URL("../src/components/home/TodayTransactions.tsx", import.meta.url),
  "utf8",
);

test("Sale and Van Sale lists reuse the list screen with distinct subtype modes", () => {
  assert.match(voucherList, /params\.voucherType === "vanSale"/);
  assert.match(voucherList, /saleType: SaleMode \| undefined/);
  assert.match(voucherList, /\? "van_sale"/);
  assert.match(voucherList, /pathname: "\/sale-detail"/);
});

test("Daybook exposes a Van Sale filter and labels it with a truck", () => {
  assert.match(daybookFilter, /DaybookVoucherType/);
  assert.match(daybook, /getTimelineVoucherLabel/);
  assert.match(daybook, /item\.sale_type === "van_sale"/);
  assert.match(daybook, /<Truck /);
  assert.match(todayTransactions, /transaction\.sale_type === "van_sale"/);
  assert.match(todayTransactions, /<Truck /);
});

test("Van Sale detail shows the original Godown and enables the mode-aware edit/cancel flow", () => {
  assert.match(saleDetail, /const isVanSale = sale\.sale_type === "van_sale"/);
  assert.match(saleDetail, /const vanGodownName = isVanSale/);
  assert.match(saleDetail, /label="Van Godown"/);
  assert.match(saleDetail, /saleMode: "van_sale"/);
  assert.match(saleDetail, /\{canEdit \?/);
  assert.match(saleDetail, /\{canCancel \?/);
});
