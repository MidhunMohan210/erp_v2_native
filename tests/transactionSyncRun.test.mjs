import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const { configureStore } = require("@reduxjs/toolkit");

function loadTypeScript(path, imports, development = true) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${code} })`, { __DEV__: development })(
    (name) => {
      if (!(name in imports)) throw new Error(`Unexpected import: ${name}`);
      return imports[name];
    }, module, module.exports,
  );
  return module.exports;
}

test("manual Sync All keeps progress across navigation and rejects a duplicate run", async () => {
  const slice = loadTypeScript("../src/store/transactionSyncSlice.ts", {
    "@reduxjs/toolkit": require("@reduxjs/toolkit"),
  });
  const store = configureStore({ reducer: { transactionSync: slice.default } });
  const invalidations = [];
  let release;
  let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  const hold = new Promise((resolve) => { release = resolve; });
  let uploads = 0;
  const coordinator = loadTypeScript("../src/offline/vouchers/transactionSyncRun.service.ts", {
    "@/lib/queryClient": { queryClient: {
      invalidateQueries: async (input) => { invalidations.push(input.queryKey.join("/")); },
    } },
    "@/offline/vouchers/offlineSaleOrderSync.service": {
      syncPendingSaleOrders: async (_userId, _companyId, onEvent) => {
        uploads++;
        onEvent({ type: "current", localId: "local-1", phase: "verifying" });
        onEvent({ type: "manual_review", localId: "local-1" });
        onEvent({ type: "current", localId: "local-2", phase: "uploading" });
        entered();
        await hold;
        onEvent({ type: "synced", localId: "local-2" });
        onEvent({ type: "current", localId: "local-3", phase: "uploading" });
        onEvent({ type: "failed", localId: "local-3" });
        return { status: "complete", syncedCount: 1 };
      },
    },
    "@/offline/vouchers/offlineVoucherRepository": {
      assertOnlineSaleOrderSyncAccess: async () => {},
      listSaleOrderSyncRows: async () => [
        { status: "uncertain" }, { status: "pending" }, { status: "pending" },
        { status: "manual_review" },
      ],
    },
    "@/store": { store },
    "@/store/transactionSyncSlice": slice,
  });
  const first = coordinator.runTransactionSyncAll("user-A", "company-A");
  await started;
  assert.equal(store.getState().transactionSync.isRunning, true);
  assert.equal(store.getState().transactionSync.currentLocalId, "local-2");
  assert.equal(store.getState().transactionSync.phase, "uploading");
  assert.equal(store.getState().transactionSync.totalCount, 3);
  assert.equal(store.getState().transactionSync.manualReviewCount, 1);
  assert.equal((await coordinator.runTransactionSyncAll("user-A", "company-A")).status, "busy");
  assert.equal(uploads, 1);
  release();
  assert.equal((await first).status, "complete");
  const state = store.getState().transactionSync;
  assert.equal(state.isRunning, false);
  assert.equal(state.currentLocalId, null);
  assert.equal(state.lastLocalId, "local-3");
  assert.equal(state.syncedCount, 1);
  assert.equal(state.failedCount, 1);
  assert.equal(state.manualReviewCount, 1);
  assert.ok(invalidations.includes("transaction-sync/summary/user-A/company-A"));
  assert.ok(invalidations.includes("transaction-sync/sale-orders/user-A/company-A"));
  assert.ok(invalidations.includes("offline-vouchers"));
  assert.ok(invalidations.includes("daybook/company-A"));
  assert.ok(invalidations.includes("today-transactions/company-A"));
});

test("invalid online company access cannot start Sync All", async () => {
  const slice = loadTypeScript("../src/store/transactionSyncSlice.ts", {
    "@reduxjs/toolkit": require("@reduxjs/toolkit"),
  });
  const store = configureStore({ reducer: { transactionSync: slice.default } });
  let uploads = 0;
  const coordinator = loadTypeScript("../src/offline/vouchers/transactionSyncRun.service.ts", {
    "@/lib/queryClient": { queryClient: { invalidateQueries: async () => {} } },
    "@/offline/vouchers/offlineSaleOrderSync.service": {
      syncPendingSaleOrders: async () => { uploads++; return { status: "complete", syncedCount: 0 }; },
    },
    "@/offline/vouchers/offlineVoucherRepository": {
      assertOnlineSaleOrderSyncAccess: async () => { throw new Error("no access"); },
    },
    "@/store": { store },
    "@/store/transactionSyncSlice": slice,
  });
  const result = await coordinator.runTransactionSyncAll("user-A", "company-A");
  assert.equal(result.reason, "access_changed");
  assert.equal(store.getState().transactionSync.isRunning, false);
  assert.equal(uploads, 0);
});

test("a stopped order that remains Pending is not counted as Uncertain", async () => {
  const slice = loadTypeScript("../src/store/transactionSyncSlice.ts", {
    "@reduxjs/toolkit": require("@reduxjs/toolkit"),
  });
  const store = configureStore({ reducer: { transactionSync: slice.default } });
  const coordinator = loadTypeScript("../src/offline/vouchers/transactionSyncRun.service.ts", {
    "@/lib/queryClient": { queryClient: { invalidateQueries: async () => {} } },
    "@/offline/vouchers/offlineSaleOrderSync.service": {
      syncPendingSaleOrders: async (_userId, _companyId, onEvent) => {
        onEvent({ type: "current", localId: "local-1", phase: "uploading" });
        return { status: "stopped", syncedCount: 0, reason: "claim_failed",
          detail: "local_database_error" };
      },
    },
    "@/offline/vouchers/offlineVoucherRepository": {
      assertOnlineSaleOrderSyncAccess: async () => {},
      listSaleOrderSyncRows: async () => [{ status: "pending" }],
    },
    "@/store": { store },
    "@/store/transactionSyncSlice": slice,
  });
  const result = await coordinator.runTransactionSyncAll("user-A", "company-A");
  assert.equal(result.reason, "claim_failed");
  const state = store.getState().transactionSync;
  assert.equal(state.currentLocalId, null);
  assert.equal(state.lastLocalId, "local-1");
  assert.equal(state.syncedCount, 0);
  assert.equal(state.failedCount, 0);
  assert.equal(state.uncertainCount, 0);
  assert.equal(state.detail, "local_database_error");
});

test("Sync All reports access and system blocks as Uncertain without claiming success", async () => {
  for (const reason of ["access_changed", "production_disabled"]) {
    const slice = loadTypeScript("../src/store/transactionSyncSlice.ts", {
      "@reduxjs/toolkit": require("@reduxjs/toolkit"),
    });
    const store = configureStore({ reducer: { transactionSync: slice.default } });
    let runs = 0;
    const coordinator = loadTypeScript("../src/offline/vouchers/transactionSyncRun.service.ts", {
      "@/lib/queryClient": { queryClient: { invalidateQueries: async () => {} } },
      "@/offline/vouchers/offlineSaleOrderSync.service": {
        syncPendingSaleOrders: async (_userId, _companyId, onEvent) => {
          runs += 1;
          onEvent({ type: "current", localId: "blocked-order", phase: "verifying" });
          onEvent({ type: "uncertain", localId: "blocked-order" });
          return { status: "stopped", syncedCount: 0, reason };
        },
      },
      "@/offline/vouchers/offlineVoucherRepository": {
        assertOnlineSaleOrderSyncAccess: async () => {},
        listSaleOrderSyncRows: async () => [{ status: "uncertain" }],
      },
      "@/store": { store },
      "@/store/transactionSyncSlice": slice,
    });
    const result = await coordinator.runTransactionSyncAll("user-A", "company-A");
    assert.equal(result.reason, reason);
    assert.equal(runs, 1);
    const state = store.getState().transactionSync;
    assert.equal(state.syncedCount, 0);
    assert.equal(state.failedCount, 0);
    assert.equal(state.manualReviewCount, 0);
    assert.equal(state.uncertainCount, 1);
    assert.equal(state.lastLocalId, "blocked-order");
  }
});

test("Transaction Sync gives customer-friendly access and system guidance", () => {
  const source = readFileSync(new URL("../src/app/transaction-sync.tsx", import.meta.url), "utf8");
  assert.match(source, /Confirm your login and company access before trying again/);
  assert.match(source, /Your saved orders are preserved; try again later/);
  assert.match(source, /Session expired\. Please sign in again\./);
  assert.match(source, /currentAuth\.isAuthenticated/);
  assert.match(source, /Online company access is no longer available/);
  assert.match(source, /router\.replace\("\/\(auth\)\/login"\)/);
  assert.match(source, /Your saved offline orders remain on this device/);
  assert.doesNotMatch(source, /Sign in to view local transactions/);
});

test("release builds can start offline Sale Order uploads", async () => {
  const slice = loadTypeScript("../src/store/transactionSyncSlice.ts", {
    "@reduxjs/toolkit": require("@reduxjs/toolkit"),
  });
  const store = configureStore({ reducer: { transactionSync: slice.default } });
  let uploads = 0;
  const coordinator = loadTypeScript("../src/offline/vouchers/transactionSyncRun.service.ts", {
    "@/lib/queryClient": { queryClient: { invalidateQueries: async () => {} } },
    "@/offline/vouchers/offlineSaleOrderSync.service": {
      syncPendingSaleOrders: async () => { uploads++; return { status: "complete", syncedCount: 0 }; },
    },
    "@/offline/vouchers/offlineVoucherRepository": {
      assertOnlineSaleOrderSyncAccess: async () => {},
      listSaleOrderSyncRows: async () => [{ status: "pending" }],
    },
    "@/store": { store },
    "@/store/transactionSyncSlice": slice,
  }, false);
  assert.equal((await coordinator.runTransactionSyncAll("user-A", "company-A")).status,
    "complete");
  assert.equal(uploads, 1);
});

test("company and mode actions leave context unchanged during Sync All", async () => {
  const actions = [];
  let storageWrites = 0;
  const company = loadTypeScript("../src/store/companySlice.ts", {
    "@reduxjs/toolkit": require("@reduxjs/toolkit"),
    "expo-secure-store": {
      setItemAsync: async () => { storageWrites++; },
      deleteItemAsync: async () => { storageWrites++; },
    },
    "@/store/receiptDraftSlice": { clearReceiptDraft: () => ({ type: "receipt/clear" }) },
    "@/store/receiptEditSlice": { clearReceiptEdit: () => ({ type: "receiptEdit/clear" }) },
    "@/store/voucherDraftSlice": { resetVoucherDraft: () => ({ type: "voucher/reset" }) },
    "@/store/saleDraftSlice": { resetSaleDraft: () => ({ type: "sale/reset" }) },
    "@/store/appModeSlice": { resetAppMode: () => ({ type: "appMode/reset" }) },
    "@/lib/queryClient": { queryClient: { cancelQueries: async () => {}, clear: () => {} } },
    "@/constants/queryKeys": { QUERY_KEYS: { companies: ["companies"] } },
    "@/services/companySelectionPersistence": {
      getSelectedCompanyStorageKey: () => "company",
      getAuthorizedSavedCompany: () => null,
      isCurrentCompanyRestoreContext: () => true,
    },
    "@/services/authSessionGeneration": {
      advanceContextGeneration: () => 1,
      getCurrentAuthGeneration: () => 1,
      isCurrentContextGeneration: () => true,
    },
  });
  const appMode = loadTypeScript("../src/store/appModeSlice.ts", {
    "@reduxjs/toolkit": require("@reduxjs/toolkit"),
    "@/services/authSessionGeneration": {
      getCurrentContextGeneration: () => 1,
      isCurrentContextGeneration: () => true,
    },
    "@/lib/queryClient": { queryClient: { cancelQueries: async () => {}, clear: () => {} } },
  });
  const getState = () => ({
    transactionSync: { isRunning: true },
    auth: { user: { _id: "user-A" }, isOfflineSession: false },
    company: { selectedCompany: { _id: "company-A" } },
    appMode: { userId: "user-A", companyId: "company-A", mode: "online" },
  });
  const dispatch = (action) => { actions.push(action); return action; };
  await company.persistSelectedCompany({ _id: "company-B", name: "B" })(dispatch, getState);
  await company.clearPersistedSelectedCompany()(dispatch, getState);
  const result = await appMode.switchAppMode("offline",
    { userId: "user-A", companyId: "company-A" })(dispatch, getState);
  assert.equal(result, "unavailable");
  assert.equal(storageWrites, 0);
  assert.equal(actions.length, 0);
});
