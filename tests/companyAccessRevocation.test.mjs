import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const toolkit = require("@reduxjs/toolkit");

function load(sourcePath, modules) {
  const source = readFileSync(new URL(sourcePath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${compiled} })`, {})(
    (name) => {
      if (!(name in modules)) throw new Error(`Unexpected import: ${name}`);
      return modules[name];
    },
    module,
    module.exports,
  );
  return module.exports;
}

function environment() {
  const generation = load("../src/services/authSessionGeneration.ts", {});
  generation.startAuthSession();
  const storage = new Map();
  const actions = [];
  const queries = [{ queryKey: ["companies"] }, { queryKey: ["products", "company-a"] }, { queryKey: ["parties", "company-a"] }];
  const removed = [];
  const queryClient = {
    cancelQueries: async () => {},
    removeQueries: ({ predicate }) => {
      for (const query of queries) if (predicate(query)) removed.push(query.queryKey[0]);
    },
  };
  const secureStore = {
    getItemAsync: async (key) => storage.get(key) ?? null,
    setItemAsync: async (key, value) => { storage.set(key, value); },
    deleteItemAsync: async (key) => { storage.delete(key); },
  };
  const action = (type) => () => ({ type });
  const companySlice = load("../src/store/companySlice.ts", {
    "@reduxjs/toolkit": toolkit,
    "expo-secure-store": secureStore,
    "@/store/receiptDraftSlice": { clearReceiptDraft: action("receipt/clear") },
    "@/store/receiptEditSlice": { clearReceiptEdit: action("receipt-edit/clear") },
    "@/store/voucherDraftSlice": { resetVoucherDraft: action("voucher/reset") },
    "@/store/saleDraftSlice": { resetAllSaleDrafts: action("sale/reset-all") },
    "@/store/appModeSlice": { resetAppMode: action("app-mode/reset") },
    "@/lib/queryClient": { queryClient },
    "@/constants/queryKeys": { QUERY_KEYS: { companies: ["companies"] } },
    "@/services/companySelectionPersistence": {
      getSelectedCompanyStorageKey: (userId) => `selectedCompany.${userId}`,
      isCurrentCompanyRestoreContext: (context, activeUserId) =>
        context.userId === activeUserId && generation.isCurrentAuthGeneration(context.authGeneration),
      getAuthorizedSavedCompany: (saved, companies) => {
        if (!saved) return null;
        try {
          const id = JSON.parse(saved)._id;
          return companies.find((company) => company._id === id) ?? null;
        } catch { return null; }
      },
    },
    "@/services/authSessionGeneration": generation,
  });
  let companyState = companySlice.default(undefined, { type: "init" });
  const auth = { user: { _id: "user-a" }, isOfflineSession: false };
  const offlineDatabase = { pendingVouchers: ["pending-1"], requestIds: ["request-1"], uncertain: ["uncertain-1"] };
  const getState = () => ({ company: companyState, auth, transactionSync: { isRunning: false } });
  const dispatch = (value) => {
    if (typeof value === "function") return value(dispatch, getState);
    actions.push(value.type);
    companyState = companySlice.default(companyState, value);
    return value;
  };
  return { companySlice, generation, storage, actions, removed, dispatch, getState, auth, offlineDatabase };
}

const first = { _id: "company-a", name: "First", state: "Kerala" };
const second = { _id: "company-b", name: "Second", state: "Kerala" };

test("a successful list revokes the selected company and clears only UI state and query caches", async () => {
  const env = environment();
  env.dispatch(env.companySlice.setSelectedCompany(first));
  env.storage.set("selectedCompany.user-a", JSON.stringify(first));

  await env.dispatch(env.companySlice.reconcileAuthorizedCompanies(
    [second], "user-a", env.generation.getCurrentAuthGeneration(),
  ));

  assert.equal(env.getState().company.selectedCompany, null);
  assert.equal(env.getState().company.isLoading, false);
  assert.equal(env.getState().company.isClearingSelection, false);
  assert.equal(env.storage.has("selectedCompany.user-a"), false);
  assert.deepEqual(env.removed, ["products", "parties"]);
  for (const action of ["app-mode/reset", "receipt/clear", "receipt-edit/clear", "voucher/reset", "sale/reset-all"]) {
    assert.ok(env.actions.includes(action));
  }
  assert.equal(env.auth.user._id, "user-a");
  assert.deepEqual(env.offlineDatabase, { pendingVouchers: ["pending-1"], requestIds: ["request-1"], uncertain: ["uncertain-1"] });
  env.dispatch(env.companySlice.setSelectedCompany(second));
  assert.equal(env.getState().company.selectedCompany._id, "company-b");
});

test("an empty authorized list clears a saved selection during hydration", async () => {
  const env = environment();
  env.storage.set("selectedCompany.user-a", JSON.stringify(first));
  await env.dispatch(env.companySlice.rehydrateSelectedCompany("user-a", []));
  assert.equal(env.getState().company.selectedCompany, null);
  assert.equal(env.getState().company.isLoading, false);
  assert.equal(env.storage.has("selectedCompany.user-a"), false);
});

test("a later successful refresh clears a revoked saved choice after hydration failed", async () => {
  const env = environment();
  env.storage.set("selectedCompany.user-a", JSON.stringify(first));
  env.dispatch(env.companySlice.finishCompanyHydration());
  await env.dispatch(env.companySlice.reconcileAuthorizedCompanies(
    [second], "user-a", env.generation.getCurrentAuthGeneration(),
  ));
  assert.equal(env.getState().company.selectedCompany, null);
  assert.equal(env.storage.has("selectedCompany.user-a"), false);
  assert.ok(env.actions.includes("company/beginInvalidCompanySelection"));
});

test("an assigned company stays selected and an old session response cannot revoke it", async () => {
  const env = environment();
  env.dispatch(env.companySlice.setSelectedCompany(first));
  env.storage.set("selectedCompany.user-a", JSON.stringify(first));
  const oldGeneration = env.generation.getCurrentAuthGeneration();
  await env.dispatch(env.companySlice.reconcileAuthorizedCompanies([first, second], "user-a", oldGeneration));
  assert.equal(env.getState().company.selectedCompany._id, "company-a");
  env.generation.startAuthSession();
  await env.dispatch(env.companySlice.reconcileAuthorizedCompanies([], "user-a", oldGeneration));
  assert.equal(env.getState().company.selectedCompany._id, "company-a");
  assert.equal(env.storage.has("selectedCompany.user-a"), true);
});

test("a failed company-list request never confirms revocation", async () => {
  const env = environment();
  env.dispatch(env.companySlice.setSelectedCompany(first));
  env.storage.set("selectedCompany.user-a", JSON.stringify(first));
  const hook = load("../src/hooks/queries/useAuthorizedCompaniesQuery.ts", {
    "@tanstack/react-query": { useQuery: (config) => config },
    "@/constants/queryKeys": { QUERY_KEYS: { companies: ["companies"] } },
    "@/services/company.service": { companyService: { getCompanies: async () => { throw new Error("network failed"); } } },
    "@/services/authSessionGeneration": env.generation,
    "@/store/companySlice": env.companySlice,
    "@/store/hooks": { useAppDispatch: () => env.dispatch, useAppSelector: (selector) => selector(env.getState()) },
  });
  const query = hook.useAuthorizedCompaniesQuery();
  await assert.rejects(query.queryFn(), /network failed/);
  assert.equal(env.getState().company.selectedCompany._id, "company-a");
  assert.equal(env.storage.has("selectedCompany.user-a"), true);
  assert.equal(env.actions.includes("company/beginInvalidCompanySelection"), false);
});

test("a successful list refresh applies revocation before showing the new choices", async () => {
  const env = environment();
  env.dispatch(env.companySlice.setSelectedCompany(first));
  env.storage.set("selectedCompany.user-a", JSON.stringify(first));
  const hook = load("../src/hooks/queries/useAuthorizedCompaniesQuery.ts", {
    "@tanstack/react-query": { useQuery: (config) => config },
    "@/constants/queryKeys": { QUERY_KEYS: { companies: ["companies"] } },
    "@/services/company.service": { companyService: { getCompanies: async () => [second] } },
    "@/services/authSessionGeneration": env.generation,
    "@/store/companySlice": env.companySlice,
    "@/store/hooks": { useAppDispatch: () => env.dispatch, useAppSelector: (selector) => selector(env.getState()) },
  });
  const companies = await hook.useAuthorizedCompaniesQuery().queryFn();
  assert.deepEqual(Array.from(companies, (company) => company._id), ["company-b"]);
  assert.equal(env.getState().company.selectedCompany, null);
  assert.equal(env.storage.has("selectedCompany.user-a"), false);
});

test("a company list response from an earlier login cannot replace the current choices", async () => {
  const env = environment();
  env.dispatch(env.companySlice.setSelectedCompany(first));
  let finishRequest;
  const response = new Promise((resolve) => { finishRequest = resolve; });
  const hook = load("../src/hooks/queries/useAuthorizedCompaniesQuery.ts", {
    "@tanstack/react-query": { useQuery: (config) => config },
    "@/constants/queryKeys": { QUERY_KEYS: { companies: ["companies"] } },
    "@/services/company.service": { companyService: { getCompanies: () => response } },
    "@/services/authSessionGeneration": env.generation,
    "@/store/companySlice": env.companySlice,
    "@/store/hooks": { useAppDispatch: () => env.dispatch, useAppSelector: (selector) => selector(env.getState()) },
  });
  const pending = hook.useAuthorizedCompaniesQuery().queryFn();
  env.generation.startAuthSession();
  finishRequest([second]);
  await assert.rejects(pending, /earlier login/);
  assert.equal(env.getState().company.selectedCompany._id, "company-a");
});

test("a malformed company response is an error, while an empty array confirms no access", async () => {
  let responseData;
  const service = load("../src/services/company.service.ts", {
    "@/services/api": { default: { get: async () => ({ data: responseData }) } },
  }).companyService;
  responseData = undefined;
  await assert.rejects(service.getCompanies(), /Invalid company list/);
  responseData = [{}];
  await assert.rejects(service.getCompanies(), /Invalid company list/);
  responseData = [];
  assert.deepEqual(await service.getCompanies(), []);
});
