import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const settingsSource = readFileSync(
  new URL("../src/app/settings-voucher-series.tsx", import.meta.url),
  "utf8",
);
const listSource = readFileSync(
  new URL("../src/app/voucher-series-list.tsx", import.meta.url),
  "utf8",
);
const formSource = readFileSync(
  new URL("../src/app/voucher-series-form.tsx", import.meta.url),
  "utf8",
);
const voucherSource = readFileSync(
  new URL("../src/utils/voucher.ts", import.meta.url),
  "utf8",
);
const serviceSource = readFileSync(
  new URL("../src/services/voucherSeries.service.ts", import.meta.url),
  "utf8",
);

function loadVoucherSeriesService(api) {
  const compiled = ts.transpileModule(serviceSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${compiled} })`)(
    (name) => {
      if (name === "@/services/api") return { default: api };
      throw new Error(`Unexpected runtime import: ${name}`);
    },
    module,
    module.exports,
  );
  return module.exports.voucherSeriesService;
}

test("Voucher Series settings exposes Van Sale below Sale with the truck icon", () => {
  assert.match(settingsSource, /title="Sale"[\s\S]*title="Van Sale"/);
  assert.match(settingsSource, /icon=\{Truck\}/);
  assert.match(settingsSource, /voucherType: "vanSale"/);
  assert.match(listSource, /VoucherSeriesType/);
  assert.match(formSource, /VoucherSeriesType/);
  assert.match(voucherSource, /case "vanSale":[\s\S]*return "Van Sale"/);
});

test("Van Sale series requests preserve its backend type for list, create, edit, and delete", async () => {
  const calls = [];
  const api = {
    get: async (url, options) => {
      calls.push({ method: "get", url, options });
      return { data: { series: [] } };
    },
    post: async (url, payload) => {
      calls.push({ method: "post", url, payload });
      return { data: { series: [] } };
    },
    put: async (url, payload) => {
      calls.push({ method: "put", url, payload });
      return { data: { series: [] } };
    },
    delete: async (url, options) => {
      calls.push({ method: "delete", url, options });
      return { data: { series: [] } };
    },
  };
  const service = loadVoucherSeriesService(api);
  const payload = {
    voucherType: "vanSale",
    seriesName: "Van 2026",
    prefix: "VAN",
    suffix: "",
    widthOfNumericalPart: 4,
  };

  await service.getVoucherSeries({ cmp_id: "company-a", voucherType: "vanSale" });
  await service.createVoucherSeries("company-a", { ...payload, currentNumber: 1 });
  await service.updateVoucherSeries({ cmp_id: "company-a", seriesId: "series-a", payload });
  await service.deleteVoucherSeries({
    cmp_id: "company-a",
    seriesId: "series-a",
    voucherType: "vanSale",
  });

  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), {
    method: "get",
    url: "/api/voucher-series/company-a",
    options: { params: { voucherType: "vanSale", restrict: true } },
  });
  assert.equal(calls[1].payload.voucherType, "vanSale");
  assert.equal(calls[2].payload.voucherType, "vanSale");
  assert.deepEqual(JSON.parse(JSON.stringify(calls[3].options.data)), {
    voucherType: "vanSale",
    seriesId: "series-a",
  });
});
