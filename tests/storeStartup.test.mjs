import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const toolkit = require("@reduxjs/toolkit");

const files = {
  "@/store": "../src/store/store.ts",
  "@/store/authSlice": "../src/store/authSlice.ts",
  "@/store/transactionSyncSlice": "../src/store/transactionSyncSlice.ts",
  "@/store/devToolsSanitizers": "../src/store/devToolsSanitizers.ts",
  "@/services/appMode.service": "../src/services/appMode.service.ts",
  "@/offline/party/partyMasterImport.service": "../src/offline/party/partyMasterImport.service.ts",
  "@/offline/downloads/masterDownloadGuard.service": "../src/offline/downloads/masterDownloadGuard.service.ts",
  "@/components/store/StoreHydration": "../src/components/store/StoreHydration.tsx",
};

test("release startup creates auth state before StoreHydration selects user", () => {
  const cache = new Map();
  const emptyReducer = (state = {}) => state;
  const action = () => ({ type: "test/action" });
  const mocks = {
    "@reduxjs/toolkit": toolkit,
    "@rozenite/redux-devtools-plugin": {},
    "expo-secure-store": {},
    "@/store/appModeSlice": { default: emptyReducer, resetAppMode: action, restoreAppMode: action },
    "@/store/companySlice": { default: emptyReducer, clearSelectedCompany: action, setSelectedCompany: action, finishCompanyHydration: action, rehydrateSelectedCompany: action },
    "@/store/receiptDraftSlice": { default: emptyReducer, clearReceiptDraft: action },
    "@/store/receiptEditSlice": { default: emptyReducer },
    "@/store/saleDraftSlice": { default: emptyReducer, resetAllSaleDrafts: action },
    "@/store/voucherDraftSlice": { default: emptyReducer, resetVoucherDraft: action },
    "@/lib/queryClient": { queryClient: { clear: action } },
    "@/constants/config": { CONFIG: { BASE_URL: "https://example.test" } },
    "@/services/authSessionGeneration": {},
    "@/services/companySelectionPersistence": {},
    "@/services/offlineAuthorization.service": {},
    "@/offline/database/database": {},
    "@react-native-async-storage/async-storage": {},
    "@/offline/product/productMasterImport.service": {},
    "@/offline/priceLevel/priceLevelMasterImport.service": {},
    "@/offline/voucherSeries/voucherSeriesMasterImport.service": {},
    "@/offline/additionalCharge/additionalChargeMasterImport.service": {},
    "@/offline/productFilter/productFilterMasterImport.service": {},
    "@/offline/downloads/partyMasterDownload.service": {},
    "./partyMasterRepository": {},
    "./partyMasterDownloadMetadata.service": {},
    react: { useEffect: () => {} },
    "react-native": { AppState: {} },
    "@/services/company.service": { companyService: {} },
  };

  function load(name) {
    if (name === "@/store/hooks") {
      return {
        useAppDispatch: () => () => {},
        useAppSelector: (selector) => selector(load("@/store").store.getState()),
      };
    }
    if (cache.has(name)) return cache.get(name).exports;
    if (!(name in files)) {
      if (name in mocks) return mocks[name];
      throw new Error(`Unexpected import: ${name}`);
    }
    const source = readFileSync(new URL(files[name], import.meta.url), "utf8");
    const compiled = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    // Cache before evaluation, as Metro/CommonJS does during circular imports.
    const module = { exports: {} };
    cache.set(name, module);
    vm.runInNewContext(`(function(require, module, exports) { ${compiled} })`, { __DEV__: false })(
      load, module, module.exports,
    );
    return module.exports;
  }

  // StoreHydration imports authSlice before the root layout reads the store.
  load("@/store/authSlice");
  const state = load("@/store").store.getState();
  assert.equal(state.auth.user, null);
  assert.equal(state.auth.isLoading, true);
  assert.equal(state.transactionSync.isRunning, false);
  assert.equal(state.transactionSync.currentLocalId, null);
  assert.equal(load("@/components/store/StoreHydration").StoreHydration(), null);
});
