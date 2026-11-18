import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");

function loadModule(path, modules = {}) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${compiled} })`)(
    (name) => {
      if (!(name in modules)) throw new Error(`Unexpected import: ${name}`);
      return modules[name];
    }, module, module.exports,
  );
  return module.exports;
}

test("mode selection isolates user and company and blocks API while mode restores", () => {
  const { getSaleOrderMasterMode } = loadModule("../src/utils/saleOrderMasterMode.ts");
  const context = { mode: "offline", userId: "user-a", companyId: "company-a", isLoading: false };
  assert.equal(getSaleOrderMasterMode(context, "user-a", "company-a", true), "offline");
  assert.equal(getSaleOrderMasterMode(context, "user-a", "company-b", true), "unavailable");
  assert.equal(getSaleOrderMasterMode(context, "user-b", "company-a", true), "unavailable");
  assert.equal(getSaleOrderMasterMode({ ...context, isLoading: true }, "user-a", "company-a", true), "unavailable");
  assert.equal(getSaleOrderMasterMode({ ...context, mode: "online" }, "user-a", "company-a", true), "unavailable");
  assert.equal(getSaleOrderMasterMode({ ...context, mode: "online" }, "user-a", "company-a", false), "online");
});

test("an unavailable offline customer can be cleared without carrying its tax mode", () => {
  const draft = loadModule("../src/store/voucherDraftSlice.ts", {
    "@reduxjs/toolkit": require("@reduxjs/toolkit"),
    "@/utils/saleOrder": { repriceSaleOrderItemForPriceLevel: (item) => item },
    "@/utils/saleOrderFinancial": {
      calculateSaleOrderItemsPreview: () => ({ items: [], totals: {} }),
      calculateSaleOrderChargesPreview: () => ({ charges: [], totals: {} }),
    },
  });
  let state = draft.default(undefined, { type: "init" });
  state = draft.default(state, draft.startVoucherDraft({ voucherType: "saleOrder", companyId: "company-a", transactionDate: "2026-11-10", requestId: "request-a" }));
  state = draft.default(state, draft.setVoucherParty({ party: { _id: "party-a", state: "Kerala" }, taxType: "cgst_sgst" }));
  state = draft.default(state, draft.clearVoucherParty());
  assert.equal(state.selectedParty, null);
  assert.equal(state.taxType, "igst");
  assert.equal(state.companyId, "company-a");
});

test("Narration stays in the same draft and resets for another company", () => {
  const draft = loadModule("../src/store/voucherDraftSlice.ts", {
    "@reduxjs/toolkit": require("@reduxjs/toolkit"),
    "@/utils/saleOrder": { repriceSaleOrderItemForPriceLevel: (item) => item },
    "@/utils/saleOrderFinancial": {
      calculateSaleOrderItemsPreview: () => ({ items: [], totals: {} }),
      calculateSaleOrderChargesPreview: () => ({ charges: [], totals: {} }),
    },
  });
  const first = { voucherType: "saleOrder", companyId: "company-a", transactionDate: "2026-11-10", requestId: "request-a" };
  let state = draft.default(undefined, draft.startVoucherDraft(first));
  state = draft.default(state, draft.setVoucherNarration("Call before delivery"));
  state = draft.default(state, draft.startVoucherDraft(first));
  assert.equal(state.narration, "Call before delivery");
  state = draft.default(state, draft.startVoucherDraft({ ...first, companyId: "company-b", requestId: "request-b" }));
  assert.equal(state.narration, "");
});

test("offline customer repository filters downloaded type and re-reads by company and ID", async () => {
  const calls = [];
  const database = {
    getAllAsync: async (sql, ...values) => { calls.push([sql, values]); return []; },
    getFirstAsync: async (sql, ...values) => { calls.push([sql, values]); return null; },
  };
  const repository = loadModule("../src/offline/party/partyMasterRepository.ts");
  await repository.readSavedParties(database, "company-a", "Acme", "party", true);
  await repository.getDownloadedPartyById(database, "company-b", "party-1", "party");
  assert.match(calls[0][0], /cmp_id = \? AND sync_status = 'synced' AND partyType = \?/);
  assert.deepEqual(Array.from(calls[0][1]), ["company-a", "party", "%Acme%", "%Acme%", "%Acme%"]);
  assert.match(calls[1][0], /cmp_id = \? AND _id = \? AND sync_status = 'synced' AND partyType = \?/);
  assert.deepEqual(Array.from(calls[1][1]), ["company-b", "party-1", "party"]);
});

test("offline customer adapter uses SQLite, verifies readiness, and rejects missing or invalid rows", async () => {
  const calls = [];
  let ready = true;
  let selected = { _id: "party-1", cmp_id: "company-a", partyName: "Acme", partyType: "party", state: "Kerala", sync_status: "synced" };
  const service = loadModule("../src/offline/party/offlineVoucherParty.service.ts", {
    "@/offline/database/database": { withOfflineDatabase: async (userId, work) => { calls.push(["database", userId]); return work({}); } },
    "./partyMasterImport.service": { getPartyMasterDownloadStatus: async (userId, companyId) => { calls.push(["status", userId, companyId]); return { isComplete: ready }; } },
    "./partyMasterRepository": {
      readSavedParties: async (_db, companyId, search, type, downloadedOnly) => { calls.push(["list", companyId, search, type, downloadedOnly]); return [selected]; },
      getDownloadedPartyById: async (_db, companyId, id, type) => { calls.push(["detail", companyId, id, type]); return selected; },
    },
  });
  const list = await service.listOfflineVoucherParties("user-a", "company-a", "Ac", "party");
  assert.equal(list[0].state, "Kerala");
  const full = await service.getOfflineVoucherParty("user-a", "company-a", "party-1", "party");
  assert.equal(full.partyName, "Acme");
  assert.ok(calls.some((call) => call[0] === "list" && call[4] === true));
  selected = null;
  await assert.rejects(service.getOfflineVoucherParty("user-a", "company-a", "party-1"), /unavailable/);
  selected = { _id: "party-1", cmp_id: "company-b", partyName: "Wrong company" };
  await assert.rejects(service.getOfflineVoucherParty("user-a", "company-a", "party-1"), /unavailable/);
  selected = { _id: "party-1", cmp_id: "company-a", partyName: "", sync_status: "synced" };
  assert.equal((await service.listOfflineVoucherParties("user-a", "company-a", "")).length, 0);
  await assert.rejects(service.getOfflineVoucherParty("user-a", "company-a", "party-1"), /unavailable/);
  ready = false;
  const count = calls.length;
  await assert.rejects(service.listOfflineVoucherParties("user-a", "company-a", ""), /Download the Party master/);
  assert.equal(calls.slice(count).some((call) => call[0] === "database"), false);
  await assert.rejects(service.getOfflineVoucherParty("", "company-a", "party-1"), /Sign in/);
});

test("offline series adapter reads saleOrder only after readiness and keeps preview unchanged", async () => {
  const calls = [];
  let ready = true;
  const series = { _id: "series-a", seriesName: "Default", currentNumber: 17, widthOfNumericalPart: 4, isDefault: true, voucherType: "saleOrder" };
  const service = loadModule("../src/offline/voucherSeries/offlineVoucherSeriesList.service.ts", {
    "@/offline/database/database": { withOfflineDatabase: async (userId, work) => { calls.push(["database", userId]); return work({}); } },
    "./voucherSeriesMasterImport.service": { getVoucherSeriesMasterDownloadStatus: async (userId, companyId) => { calls.push(["status", userId, companyId]); return { isComplete: ready }; } },
    "./voucherSeriesMasterRepository": { listOfflineVoucherSeries: async (_db, companyId, type) => { calls.push(["list", companyId, type]); return [series]; } },
  });
  const result = await service.getOfflineSaleOrderSeries("user-a", "company-a");
  assert.equal(result.series[0].currentNumber, 17);
  assert.equal(result.series[0].isDefault, true);
  assert.deepEqual(calls.map((call) => call[0]), ["status", "database", "list"]);
  assert.deepEqual(calls[2], ["list", "company-a", "saleOrder"]);
  series.currentNumber = 0;
  assert.equal((await service.getOfflineSaleOrderSeries("user-a", "company-a")).series.length, 0);
  series.currentNumber = 17;
  ready = false;
  const count = calls.length;
  await assert.rejects(service.getOfflineSaleOrderSeries("user-a", "company-a"), /Download the Voucher Series master/);
  assert.equal(calls.slice(count).some((call) => call[0] === "database"), false);
});

test("Online hooks retain API functions; Offline hooks have separate keys and SQLite functions", async () => {
  const calls = [];
  const query = { useQuery: (options) => options, useInfiniteQuery: (options) => options };
  const partyHooks = loadModule("../src/hooks/queries/partyQueries.ts", {
    "@tanstack/react-query": query,
    "@/constants/queryKeys": { QUERY_KEYS: { parties: ["parties"] } },
    "@/offline/party/offlinePartyList.service": { getSavedOfflineParties: async () => [] },
    "@/offline/party/offlineVoucherParty.service": { listOfflineVoucherParties: async (...args) => { calls.push(["sqlite-party", ...args]); return []; } },
    "@/services/party.service": { partyService: { getParties: async (...args) => { calls.push(["api-party", ...args]); return { items: [] }; } } },
  });
  const seriesHooks = loadModule("../src/hooks/queries/voucherQueries.ts", {
    "@tanstack/react-query": query,
    "@/constants/queryKeys": { QUERY_KEYS: { voucherSeries: ["series"] } },
    "@/offline/voucherSeries/offlineVoucherSeriesList.service": { getOfflineSaleOrderSeries: async (...args) => { calls.push(["sqlite-series", ...args]); return { series: [] }; } },
    "@/services/voucherSeries.service": { voucherSeriesService: { getVoucherSeries: async (...args) => { calls.push(["api-series", ...args]); return { series: [] }; } } },
    "@/services/voucher.service": { voucherService: {} },
    "@/utils/voucher": { DAYBOOK_VOUCHER_TYPES: [] },
  });
  const offlineParty = partyHooks.useOfflineVoucherPartyListQuery("user-a", "company-a", "Ac", "party", true);
  const onlineParty = partyHooks.useInfinitePartyListQuery({ cmp_id: "company-a", enabled: false });
  const offlineSeries = seriesHooks.useOfflineSaleOrderSeriesQuery("user-a", "company-a", true);
  const onlineSeries = seriesHooks.useVoucherSeriesListQuery("company-a", "saleOrder", false);
  assert.equal(offlineParty.enabled, true);
  assert.equal(offlineSeries.enabled, true);
  assert.equal(onlineParty.enabled, false);
  assert.equal(onlineSeries.enabled, false);
  assert.notDeepEqual(Array.from(offlineSeries.queryKey), Array.from(onlineSeries.queryKey));
  await offlineParty.queryFn();
  await offlineSeries.queryFn();
  assert.deepEqual(calls.map((call) => call[0]), ["sqlite-party", "sqlite-series"]);
  const onlinePartyActive = partyHooks.useInfinitePartyListQuery({ cmp_id: "company-a", enabled: true });
  const onlineSeriesActive = seriesHooks.useVoucherSeriesListQuery("company-a", "saleOrder", true);
  await onlinePartyActive.queryFn({ pageParam: 1, signal: undefined });
  await onlineSeriesActive.queryFn();
  assert.deepEqual(calls.map((call) => call[0]), ["sqlite-party", "sqlite-series", "api-party", "api-series"]);
});
