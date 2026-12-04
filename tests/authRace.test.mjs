import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const toolkit = require("@reduxjs/toolkit");
const authSource = readFileSync(new URL("../src/store/authSlice.ts", import.meta.url), "utf8");
const generationSource = readFileSync(new URL("../src/services/authSessionGeneration.ts", import.meta.url), "utf8");
const authorizationSource = readFileSync(new URL("../src/services/offlineAuthorization.service.ts", import.meta.url), "utf8");
const hydrationSource = readFileSync(new URL("../src/components/store/StoreHydration.tsx", import.meta.url), "utf8");
const apiSource = readFileSync(new URL("../src/services/api.ts", import.meta.url), "utf8");
const syncSource = readFileSync(new URL("../src/offline/vouchers/offlineSaleOrderSync.service.ts", import.meta.url), "utf8");
const classificationSource = readFileSync(new URL("../src/offline/vouchers/saleOrderSyncErrorClassification.ts", import.meta.url), "utf8");

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function loadTypeScript(source, modules, globals = {}) {
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${compiled} })`, globals)(
    (name) => {
      if (!(name in modules)) throw new Error(`Unexpected import: ${name}`);
      return modules[name];
    },
    module,
    module.exports,
  );
  return module.exports;
}

function makeEnvironment(now = Date.now()) {
  const clock = { now };
  class MockDate extends Date {
    static now() { return clock.now; }
  }
  const stored = new Map();
  const database = { activeUser: null, closedUsers: [], openedUsers: [] };
  let onSet = async () => {};
  let fetchResponse = async () => { throw new Error("offline"); };
  let fetchCalls = 0;
  let mastersReady = true;
  let companies = [{ _id: "company-A", name: "Company A", state: "Kerala" }];
  const modes = new Map();
  const generation = loadTypeScript(generationSource, {});
  const action = (type) => () => ({ type });
  const secureStore = {
    getItemAsync: async (key) => stored.get(key) ?? null,
    setItemAsync: async (key, value) => {
      await onSet(key, value);
      stored.set(key, value);
    },
    deleteItemAsync: async (key) => { stored.delete(key); },
  };
  const authorization = loadTypeScript(
    authorizationSource,
    { "expo-secure-store": secureStore },
    { Date: MockDate },
  );
  const modules = {
    "@reduxjs/toolkit": toolkit,
    "expo-secure-store": secureStore,
    "@/store/companySlice": {
      clearSelectedCompany: action("company/clear"),
      setSelectedCompany: (company) => ({ type: "company/set", payload: company }),
      clearInvalidCompanySelection: (userId, expectedGeneration) => async (dispatch) => {
        if (!generation.isCurrentAuthGeneration(expectedGeneration)) return;
        dispatch({ type: "company/clear" });
        stored.delete(`selectedCompany.${userId}`);
      },
    },
    "@/store/voucherDraftSlice": { resetVoucherDraft: action("voucher/reset") },
    "@/store/saleDraftSlice": { resetAllSaleDrafts: action("sale/reset-all") },
    "@/store/receiptDraftSlice": { clearReceiptDraft: action("receipt/clear") },
    "@/store/appModeSlice": { resetAppMode: action("appMode/reset") },
    "@/lib/queryClient": { queryClient: { clear: () => {} } },
    "@/constants/config": { CONFIG: { BASE_URL: "https://example.test" } },
    "@/services/authSessionGeneration": generation,
    "@/services/companySelectionPersistence": {
      LEGACY_SELECTED_COMPANY_KEY: "selectedCompany",
      getSelectedCompanyStorageKey: (userId) => `selectedCompany.${userId}`,
    },
    "@/services/appMode.service": {
      readAppMode: async (userId, companyId) => modes.get(`${userId}:${companyId}`) ?? "online",
      hasCompleteOfflineMasterData: async () => mastersReady,
    },
    "@/services/offlineAuthorization.service": authorization,
    "@/services/company.service": { companyService: { getCompanies: async () => companies } },
    "@/offline/database/database": {
      activateOfflineDatabase: async (userId) => {
        if (database.activeUser && database.activeUser !== userId) {
          throw new Error("Previous database still open");
        }
        database.activeUser = userId;
        database.openedUsers.push(userId);
      },
      closeOfflineDatabase: async () => {
        if (database.activeUser) database.closedUsers.push(database.activeUser);
        database.activeUser = null;
      },
    },
  };
  const auth = loadTypeScript(authSource, modules, {
    __DEV__: false,
    Date: MockDate,
    fetch: (...args) => { fetchCalls += 1; return fetchResponse(...args); },
  });
  let authState = auth.default(undefined, { type: "init" });
  let appModeState = { mode: "online", userId: "", companyId: "" };
  let syncRunning = false;
  const actions = [];
  let selectedCompany = null;
  const getState = () => ({
    auth: authState, company: { selectedCompany }, appMode: appModeState,
    transactionSync: { isRunning: syncRunning },
  });
  const dispatch = (value) => {
    if (typeof value === "function") return value(dispatch, getState);
    actions.push(value.type);
    authState = auth.default(authState, value);
    if (value.type === "company/set") selectedCompany = value.payload;
    if (value.type === "company/clear") selectedCompany = null;
    return value;
  };
  const user = (id) => ({ _id: id, name: id, email: `${id}@test.com`, role: "staff" });
  return {
    auth, authorization, generation, stored, database, actions, dispatch, getState, user, modes, clock,
    setMastersReady: (value) => { mastersReady = value; },
    setActiveMode: (value) => { appModeState = value; },
    setSyncRunning: (value) => { syncRunning = value; },
    setCompanies: (value) => { companies = value; },
    fetchCalls: () => fetchCalls,
    setOnSet: (callback) => { onSet = callback; },
    setFetch: (callback) => { fetchResponse = callback; },
  };
}

test("overlapping logins serialize writes and keep the newer user and database", async () => {
  const env = makeEnvironment();
  const entered = deferred();
  const release = deferred();
  env.setOnSet(async (key, value) => {
    if (key === "token" && value === "token-A") {
      entered.resolve();
      await release.promise;
    }
  });
  const first = env.dispatch(env.auth.persistAuth(env.user("A"), "token-A"));
  await entered.promise;
  const second = env.dispatch(env.auth.persistAuth(env.user("B"), "token-B"));
  const tokenRead = env.auth.readStoredAuthToken();
  release.resolve();
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.equal(env.stored.get("token"), "token-B");
  assert.equal(await tokenRead, "token-B");
  assert.equal(JSON.parse(env.stored.get("user"))._id, "B");
  assert.equal(env.getState().auth.user._id, "B");
  assert.equal(env.database.activeUser, "B");
});

test("a request that read a token before a login change is stale", async () => {
  const env = makeEnvironment();
  await env.dispatch(env.auth.persistAuth(env.user("A"), "token-A"));
  const requestGeneration = env.generation.getCurrentAuthGeneration();
  await env.dispatch(env.auth.persistAuth(env.user("B"), "token-B"));
  assert.equal(env.generation.isCurrentAuthGeneration(requestGeneration), false);
  assert.equal(await env.auth.readStoredAuthToken(), "token-B");
});

test("an older login response cannot persist after a newer login", async () => {
  const env = makeEnvironment();
  const firstAttempt = env.auth.beginLoginAttempt();
  const secondAttempt = env.auth.beginLoginAttempt();
  assert.equal(env.auth.isLatestLoginAttempt(firstAttempt), false);
  assert.equal(env.auth.isLatestLoginAttempt(secondAttempt), true);
  assert.equal(await env.dispatch(env.auth.persistAuth(env.user("B"), "token-B", secondAttempt)), true);
  assert.equal(await env.dispatch(env.auth.persistAuth(env.user("A"), "token-A", firstAttempt)), false);
  assert.equal(env.stored.get("token"), "token-B");
  assert.equal(env.database.activeUser, "B");
});

test("an old automatic 401 cleanup cannot log out a newer user", async () => {
  const env = makeEnvironment();
  await env.dispatch(env.auth.persistAuth(env.user("A"), "token-A"));
  const oldGeneration = env.generation.getCurrentAuthGeneration();
  await env.dispatch(env.auth.persistAuth(env.user("B"), "token-B"));
  await env.dispatch(env.auth.logoutAuth(oldGeneration));
  assert.equal(env.getState().auth.user._id, "B");
  assert.equal(env.stored.get("token"), "token-B");
  assert.equal(env.database.activeUser, "B");
  assert.deepEqual(env.database.closedUsers, ["A"]);
});

test("logout waits for a pending login write and preserves offline data", async () => {
  const env = makeEnvironment();
  env.stored.set("offline.db.key.A", "existing-key");
  const pendingSubmissions = new Map([["A", "existing-pending-payload"]]);
  const entered = deferred();
  const release = deferred();
  env.setOnSet(async (key) => {
    if (key === "token") {
      entered.resolve();
      await release.promise;
    }
  });
  const login = env.dispatch(env.auth.persistAuth(env.user("A"), "token-A"));
  await entered.promise;
  const logout = env.dispatch(env.auth.logoutAuth());
  release.resolve();
  assert.equal(await login, false);
  await logout;
  assert.equal(env.stored.has("token"), false);
  assert.equal(env.stored.has("user"), false);
  assert.equal(env.stored.get("offline.db.key.A"), "existing-key");
  assert.equal(pendingSubmissions.get("A"), "existing-pending-payload");
  assert.equal(env.getState().auth.user, null);
  assert.equal(env.database.activeUser, null);
});

for (const status of [401, 403]) test(`a restore ${status} cannot clear a newer login`, async () => {
  const env = makeEnvironment();
  env.stored.set("token", "saved-A");
  env.stored.set("user", JSON.stringify(env.user("A")));
  const entered = deferred();
  const release = deferred();
  env.setFetch(async () => {
    entered.resolve();
    await release.promise;
    return { status, ok: false };
  });
  const restore = env.dispatch(env.auth.rehydrateAuth());
  await entered.promise;
  await env.dispatch(env.auth.persistAuth(env.user("B"), "token-B"));
  release.resolve();
  await restore;
  assert.equal(env.stored.get("token"), "token-B");
  assert.equal(env.getState().auth.user._id, "B");
  assert.equal(env.database.activeUser, "B");
});

test("logout while restoration is pending prevents it from reopening a database", async () => {
  const env = makeEnvironment();
  env.stored.set("token", "saved-A");
  env.stored.set("user", JSON.stringify(env.user("A")));
  const entered = deferred();
  const release = deferred();
  env.setFetch(async () => {
    entered.resolve();
    await release.promise;
    return { status: 200, ok: true, json: async () => ({ user: env.user("A") }) };
  });
  const restore = env.dispatch(env.auth.rehydrateAuth());
  await entered.promise;
  await env.dispatch(env.auth.logoutAuth());
  release.resolve();
  await restore;
  assert.equal(env.getState().auth.user, null);
  assert.equal(env.stored.has("token"), false);
  assert.equal(env.database.activeUser, null);
});

test("a failed second SecureStore write cannot leave mixed credentials", async () => {
  const env = makeEnvironment();
  await env.dispatch(env.auth.persistAuth(env.user("A"), "token-A"));
  env.setOnSet(async (key, value) => {
    if (key === "user" && JSON.parse(value)._id === "B") throw new Error("storage failed");
  });
  await assert.rejects(env.dispatch(env.auth.persistAuth(env.user("B"), "token-B")), /storage failed/);
  assert.equal(env.stored.has("token"), false);
  assert.equal(env.stored.has("user"), false);
  assert.equal(env.getState().auth.user, null);
  assert.equal(env.database.activeUser, null);
});

test("old-token cleanup can finish while a new login request is pending", async () => {
  const env = makeEnvironment();
  const entered = deferred();
  const release = deferred();
  env.stored.set("token", "saved-A");
  env.stored.set("user", JSON.stringify(env.user("A")));
  env.setFetch(async () => {
    entered.resolve();
    await release.promise;
    return { status: 401, ok: false };
  });
  const restore = env.dispatch(env.auth.rehydrateAuth());
  await entered.promise;
  const attempt = env.auth.beginLoginAttempt();
  release.resolve();
  await restore;
  assert.equal(env.stored.has("token"), false);
  assert.equal(env.getState().auth.user, null);
  assert.equal(await env.dispatch(env.auth.persistAuth(env.user("B"), "token-B", attempt)), true);
  assert.equal(env.getState().auth.user._id, "B");
  assert.equal(env.database.activeUser, "B");
});

test("an explicit logout invalidates a login response still in flight", async () => {
  const env = makeEnvironment();
  const attempt = env.auth.beginLoginAttempt();
  await env.dispatch(env.auth.logoutAuth());
  assert.equal(env.auth.isLatestLoginAttempt(attempt), false);
  assert.equal(await env.dispatch(env.auth.persistAuth(env.user("A"), "token-A", attempt)), false);
  assert.equal(env.stored.has("token"), false);
  assert.equal(env.database.activeUser, null);
});

test("online login, verified restoration, user switch, and logout still work", async () => {
  const env = makeEnvironment();
  await env.dispatch(env.auth.persistAuth(env.user("A"), "token-A"));
  assert.equal(env.getState().auth.isAuthenticated, true);
  await env.dispatch(env.auth.logoutAuth());
  assert.equal(env.getState().auth.isAuthenticated, false);
  assert.equal(env.database.activeUser, null);
  env.stored.set("token", "token-A");
  env.stored.set("user", JSON.stringify(env.user("A")));
  env.setFetch(async () => ({
    status: 200,
    ok: true,
    json: async () => ({ user: env.user("A") }),
  }));
  await env.dispatch(env.auth.rehydrateAuth());
  assert.equal(env.getState().auth.user._id, "A");
  assert.equal(env.database.activeUser, "A");
  await env.dispatch(env.auth.persistAuth(env.user("B"), "token-B"));
  assert.equal(env.database.activeUser, "B");
  assert.equal(env.database.closedUsers.includes("A"), true);
  await env.dispatch(env.auth.logoutAuth());
  assert.equal(env.getState().auth.isAuthenticated, false);
  assert.equal(env.stored.has("token"), false);
});

test("manual logout revokes access immediately and closes SQLite after active sync cleanup", async () => {
  const env = makeEnvironment();
  await env.dispatch(env.auth.persistAuth(env.user("A"), "token-A"));
  env.setSyncRunning(true);
  const finishSync = env.generation.beginSaleOrderSyncCleanup();
  const logout = env.dispatch(env.auth.logoutAuth());
  assert.equal(env.getState().auth.isAuthenticated, false);
  assert.equal(env.database.activeUser, "A");
  finishSync();
  await logout;
  assert.equal(env.getState().auth.isAuthenticated, false);
  assert.equal(env.database.activeUser, null);
});

test("Axios concurrent 401s keep the active sync database open for recovery, then reconcile after login", async () => {
  const axios = require("axios");
  for (const verifiedOutcome of ["matched", "not_found"]) {
    const env = makeEnvironment();
    const user = env.user("A");
    await env.dispatch(env.auth.persistAuth(user, "token-A"));
    env.dispatch({ type: "company/set", payload: { _id: "company-A" } });
    env.setActiveMode({ mode: "online", userId: "A", companyId: "company-A" });
    const api = loadTypeScript(apiSource, {
      axios,
      "@/constants/config": { CONFIG: { BASE_URL: "https://example.test" } },
      "@/lib/queryClient": { queryClient: { clear: () => {} } },
      "@/store": { store: { dispatch: env.dispatch, getState: env.getState } },
      "@/store/authSlice": env.auth,
      "@/services/authSessionGeneration": env.generation,
    }).default;
    const payload = {
      request_id: "frozen-request", offline_voucher_id: "local-A", cmp_id: "company-A",
      creation_source: "offline", offline_created_at: "2026-11-11T10:00:00.000Z",
    };
    const frozenJson = JSON.stringify(payload);
    const job = { localId: "local-A", outboxId: "outbox-A", userId: "A",
      companyId: "company-A", requestId: payload.request_id, payloadJson: frozenJson,
      voucherStatus: "active", voucherSyncStatus: "pending", outboxStatus: "pending",
      attemptCount: 0 };
    const events = [];
    let creates = 0;
    let verifies = 0;
    let authFailures = 0;
    const seen = deferred();
    const release401 = deferred();
    api.defaults.adapter = async (config) => {
      if (config.url === "/other") {
        authFailures++;
        if (authFailures === 2) seen.resolve();
        await release401.promise;
        throw { config, response: { status: 401, data: {} } };
      }
      if (config.url === "/api/sale-orders") {
        creates++;
        assert.equal(config.data, frozenJson);
        if (creates === 1) {
          authFailures++;
          if (authFailures === 2) seen.resolve();
          await release401.promise;
          throw { config, response: { status: 401, data: {
            code: "SALE_ORDER_ACCESS_REQUIRED", category: "access_required",
            submission_outcome: "definite_rejection", message: "Sign in again.",
          } } };
        }
        return { config, status: 201, statusText: "Created", headers: {}, data: {
          success: true, idempotent_replay: false, data: { saleOrder: {
            _id: "server-A", request_id: payload.request_id, cmp_id: payload.cmp_id,
            offline_voucher_id: payload.offline_voucher_id, creation_source: "offline",
            offline_created_at: payload.offline_created_at, voucher_number: "SO-1",
            synced_at: "2026-11-17T12:00:00.000Z",
          } },
        } };
      }
      if (config.url === "/verify") {
        verifies++;
        assert.equal(config.data, frozenJson);
        return { config, status: 200, statusText: "OK", headers: {}, data: {
          success: true, data: {
            outcome: verifiedOutcome, exists: verifiedOutcome === "matched",
            transaction_type: "sale_order", request_id: payload.request_id,
            id: "server-A", voucher_number: "SO-1", creation_source: "offline",
            offline_voucher_id: payload.offline_voucher_id,
            offline_created_at: payload.offline_created_at,
            synced_at: "2026-11-17T12:00:00.000Z",
          },
        } };
      }
      throw new Error(`Unexpected request: ${config.url}`);
    };
    const repository = {
      assertOnlineSaleOrderSyncAccess: async () => {
        if (!env.getState().auth.isAuthenticated) throw new Error("logged out");
      },
      getNextSaleOrderSyncJob: async () =>
        job.voucherSyncStatus === "synced" ? null : { ...job },
      beginSaleOrderSyncAttempt: async (_job, retry) => {
        assert.equal(job.voucherSyncStatus, retry ? "uncertain" : "pending");
        job.voucherSyncStatus = "syncing";
        job.outboxStatus = "syncing";
        job.attemptCount++;
      },
      recoverClaimedSaleOrderAfterAccessChange: async (_job, details) => {
        assert.equal(env.database.activeUser, "A");
        assert.equal(env.getState().auth.isAuthenticated, false);
        assert.equal(JSON.parse(details).classification.code, "SALE_ORDER_ACCESS_REQUIRED");
        job.voucherSyncStatus = "uncertain";
        job.outboxStatus = "uncertain";
        events.push("access_failure");
      },
      setSaleOrderSyncOutcome: async (_job, outcome) => {
        job.voucherSyncStatus = outcome;
        job.outboxStatus = outcome;
      },
      recordSaleOrderSyncEvent: async (_job, event) => { events.push(event.eventType); },
      completeSaleOrderSync: async () => {
        job.voucherSyncStatus = "synced";
        job.outboxStatus = "synced";
        events.push("sync_succeeded");
      },
      markSaleOrderManualReview: async () => { throw new Error("unexpected review"); },
    };
    const classification = loadTypeScript(classificationSource, {});
    const loadSync = () => loadTypeScript(syncSource, {
      "@/offline/vouchers/offlineVoucherRepository": repository,
      "@/offline/vouchers/saleOrderSyncErrorClassification": classification,
      "@/services/saleOrder.service": { saleOrderService: {
        createSaleOrderForSync: async (body) => {
          const response = await api.post("/api/sale-orders", body);
          return { status: response.status, body: response.data };
        },
        verifySaleOrderForSync: async (_requestId, body) => {
          const response = await api.post("/verify", body);
          return { status: response.status, body: response.data };
        },
      } },
      "@/services/authSessionGeneration": env.generation,
      "@/services/errorReporting": { addBreadcrumb: () => {}, reportError: () => {} },
    });
    const first = loadSync().syncPendingSaleOrders("A", "company-A");
    const concurrent = api.get("/other").catch(() => undefined);
    await seen.promise;
    release401.resolve();
    assert.equal((await first).reason, "access_changed");
    await concurrent;
    assert.equal(job.voucherSyncStatus, "uncertain");
    assert.equal(job.outboxStatus, "uncertain");
    assert.deepEqual(events, ["access_failure"]);
    assert.equal(env.getState().auth.isAuthenticated, false);
    for (let attempt = 0; attempt < 20 &&
        (env.database.activeUser || env.stored.has("token")); attempt++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(env.database.activeUser, null);
    assert.deepEqual(env.database.closedUsers, ["A"]);
    assert.equal(env.stored.has("token"), false);
    await env.dispatch(env.auth.persistAuth(user, "token-B"));
    env.dispatch({ type: "company/set", payload: { _id: "company-A" } });
    env.setActiveMode({ mode: "online", userId: "A", companyId: "company-A" });
    assert.equal((await loadSync().syncPendingSaleOrders("A", "company-A")).syncedCount, 1);
    assert.equal(job.voucherSyncStatus, "synced");
    assert.equal(job.outboxStatus, "synced");
    assert.equal(verifies, 1);
    assert.equal(creates, verifiedOutcome === "matched" ? 1 : 2);
    assert.equal(job.attemptCount, verifiedOutcome === "matched" ? 1 : 2);
  }
});

async function saveOfflineSession(env, overrides = {}) {
  const user = env.user("A");
  const company = { _id: "company-A", name: "Company A", state: "Kerala" };
  env.stored.set("token", "token-A");
  env.stored.set("user", JSON.stringify(user));
  env.stored.set("selectedCompany.A", JSON.stringify(company));
  env.modes.set("A:company-A", "offline");
  await env.authorization.saveOfflineAuthorization(user, "token-A", company);
  const key = env.authorization.OFFLINE_AUTHORIZATION_KEY;
  env.stored.set(key, JSON.stringify({ ...JSON.parse(env.stored.get(key)), ...overrides }));
  return { user, company, key };
}

test("airplane-mode restart restores only the authorized user and company without /auth/me", async () => {
  const env = makeEnvironment();
  await saveOfflineSession(env);
  await env.dispatch(env.auth.rehydrateAuth());
  assert.equal(env.fetchCalls(), 0);
  assert.equal(env.getState().auth.user._id, "A");
  assert.equal(env.getState().auth.isOfflineSession, true);
  assert.equal(env.getState().company.selectedCompany._id, "company-A");
  assert.equal(env.database.activeUser, "A");
});

test("offline restart does not renew authorization and expiry keeps the encrypted database", async () => {
  const env = makeEnvironment();
  const { key } = await saveOfflineSession(env);
  const original = env.stored.get(key);
  env.stored.set("offline.db.key.A", "existing-key");
  await env.dispatch(env.auth.rehydrateAuth());
  assert.equal(env.stored.get(key), original);
  await env.dispatch(env.auth.logoutAuth());
  assert.equal(env.stored.has(key), false);
  assert.equal(env.stored.get("offline.db.key.A"), "existing-key");

  const expired = makeEnvironment();
  await saveOfflineSession(expired, { verifiedAt: expired.clock.now - 7 * 24 * 60 * 60 * 1000 });
  expired.stored.set("offline.db.key.A", "existing-key");
  await expired.dispatch(expired.auth.rehydrateAuth());
  assert.equal(expired.fetchCalls(), 0);
  assert.equal(expired.getState().auth.isAuthenticated, false);
  assert.equal(expired.stored.get("offline.db.key.A"), "existing-key");
});

test("Online mode still verifies /auth/me and never falls back on a network error", async () => {
  const env = makeEnvironment();
  await saveOfflineSession(env);
  env.modes.set("A:company-A", "online");
  await env.dispatch(env.auth.rehydrateAuth());
  assert.equal(env.fetchCalls(), 1);
  assert.equal(env.getState().auth.isAuthenticated, false);
});

test("a different company, corrupt authorization, or incomplete masters cannot restore Offline", async () => {
  for (const invalid of ["company", "authorization", "masters"]) {
    const env = makeEnvironment();
    const { key } = await saveOfflineSession(env);
    if (invalid === "company") env.stored.set("selectedCompany.A", JSON.stringify({ _id: "company-B" }));
    if (invalid === "authorization") env.stored.set(key, "{broken");
    if (invalid === "masters") env.setMastersReady(false);
    await env.dispatch(env.auth.rehydrateAuth());
    assert.equal(env.getState().auth.isAuthenticated, false, invalid);
    assert.equal(env.database.activeUser, null, invalid);
  }
});

test("returning from an Offline session to Online verifies the user and company", async () => {
  const env = makeEnvironment();
  const { user, company, key } = await saveOfflineSession(env);
  env.dispatch(env.auth.setCredentials({ user, token: "token-A", isOfflineSession: true }));
  env.dispatch({ type: "company/set", payload: company });
  env.setFetch(async () => ({ status: 200, ok: true, json: async () => ({ user }) }));
  assert.equal(await env.dispatch(env.auth.verifyOfflineSessionForOnline()), true);
  assert.equal(env.fetchCalls(), 1);
  assert.equal(env.getState().auth.isOfflineSession, false);
  assert.ok(JSON.parse(env.stored.get(key)).verifiedAt <= Date.now());
});

test("revoked company access keeps the login and removes the Offline company selection", async () => {
  const env = makeEnvironment();
  const { user, company } = await saveOfflineSession(env);
  env.dispatch(env.auth.setCredentials({ user, token: "token-A", isOfflineSession: true }));
  env.dispatch({ type: "company/set", payload: company });
  env.setFetch(async () => ({ status: 200, ok: true, json: async () => ({ user }) }));
  env.setCompanies([]);
  assert.equal(await env.dispatch(env.auth.verifyOfflineSessionForOnline()), true);
  assert.equal(env.getState().auth.isAuthenticated, true);
  assert.equal(env.getState().auth.isOfflineSession, false);
  assert.equal(env.getState().company.selectedCompany, null);
  assert.equal(env.stored.has("selectedCompany.A"), false);
  assert.equal(env.stored.has("token"), true);
});

test("logout during delayed Offline readiness cannot restore a stale session", async () => {
  const env = makeEnvironment();
  await saveOfflineSession(env);
  const held = deferred();
  env.setMastersReady(held.promise);
  const restore = env.dispatch(env.auth.rehydrateAuth());
  await new Promise((resolve) => setImmediate(resolve));
  const logout = env.dispatch(env.auth.logoutAuth());
  held.resolve(true);
  await Promise.all([restore, logout]);
  assert.equal(env.getState().auth.isAuthenticated, false);
  assert.equal(env.database.activeUser, null);
});

test("authorization rejects future timestamps and mismatched identities", async () => {
  const env = makeEnvironment();
  const { user, key } = await saveOfflineSession(env);
  assert.equal(await env.authorization.readOfflineAuthorization(env.user("B"), "token-A"), null);
  assert.equal(await env.authorization.readOfflineAuthorization(user, "token-B"), null);
  env.stored.set(key, JSON.stringify({ ...JSON.parse(env.stored.get(key)), verifiedAt: Date.now() + 60_000 }));
  assert.equal(await env.authorization.readOfflineAuthorization(user, "token-A"), null);
});

test("seven-day deadline is exact and Offline restart never renews it", async () => {
  const env = makeEnvironment(1_000_000_000_000);
  const { user, key } = await saveOfflineSession(env);
  const saved = env.stored.get(key);
  const sevenDays = 7 * 24 * 60 * 60 * 1000;
  env.clock.now += sevenDays - 1;
  assert.ok(await env.authorization.readOfflineAuthorization(user, "token-A"));
  await env.dispatch(env.auth.rehydrateAuth());
  assert.equal(env.fetchCalls(), 0);
  assert.equal(env.stored.get(key), saved);
  env.clock.now += 1;
  assert.equal(await env.authorization.readOfflineAuthorization(user, "token-A"), null);
  await env.dispatch(env.auth.checkOfflineAuthorization());
  assert.equal(env.getState().auth.isAuthenticated, false);
  assert.equal(env.database.activeUser, null);
});

test("restoration stops if authorization expires while checking masters", async () => {
  const env = makeEnvironment(1_000_000_000_000);
  await saveOfflineSession(env);
  const held = deferred();
  env.setMastersReady(held.promise);
  const restore = env.dispatch(env.auth.rehydrateAuth());
  await new Promise((resolve) => setImmediate(resolve));
  env.clock.now += 7 * 24 * 60 * 60 * 1000;
  held.resolve(true);
  await restore;
  assert.equal(env.getState().auth.isAuthenticated, false);
  assert.equal(env.fetchCalls(), 0);
});

test("a selected Offline mode expires after seven days without a restart", async () => {
  const env = makeEnvironment(1_000_000_000_000);
  const { user, company } = await saveOfflineSession(env);
  env.dispatch(env.auth.setCredentials({ user, token: "token-A" }));
  env.dispatch({ type: "company/set", payload: company });
  env.setActiveMode({ mode: "offline", userId: "A", companyId: "company-A" });
  env.dispatch(env.auth.setOfflineExpiration(env.clock.now + 7 * 24 * 60 * 60 * 1000));
  env.clock.now += 7 * 24 * 60 * 60 * 1000 - 1;
  assert.ok(await env.dispatch(env.auth.checkOfflineAuthorization()));
  env.clock.now += 1;
  await env.dispatch(env.auth.checkOfflineAuthorization());
  assert.equal(env.getState().auth.isAuthenticated, false);
});

test("foreground AppState event expires Offline session and preserves local data", async () => {
  const env = makeEnvironment(1_000_000_000_000);
  const { key } = await saveOfflineSession(env);
  env.stored.set("offline.db.key.A", "existing-key");
  env.stored.set("pending.submission.A", "unsynced-voucher");
  await env.dispatch(env.auth.rehydrateAuth());

  let appStateListener = null;
  const timers = [];
  const cleanups = [];
  const modules = {
    react: { useEffect: (effect) => { const cleanup = effect(); if (cleanup) cleanups.push(cleanup); } },
    "react-native": { AppState: { addEventListener: (_event, listener) => {
      appStateListener = listener;
      return { remove: () => { appStateListener = null; } };
    } } },
    "@/store/authSlice": {
      checkOfflineAuthorization: env.auth.checkOfflineAuthorization,
      rehydrateAuth: env.auth.rehydrateAuth,
    },
    "@/store/companySlice": {
      finishCompanyHydration: () => ({ type: "company/finish" }),
      rehydrateSelectedCompany: () => ({ type: "company/restore" }),
    },
    "@/store/hooks": {
      useAppDispatch: () => env.dispatch,
      useAppSelector: (selector) => selector({
        ...env.getState(),
        company: { ...env.getState().company, isLoading: false },
      }),
    },
    "@/store/appModeSlice": { restoreAppMode: () => () => {} },
    "@/services/company.service": { companyService: { getCompanies: async () => [] } },
    "@/services/authSessionGeneration": env.generation,
  };
  const hydration = loadTypeScript(hydrationSource, modules, {
    Date: class extends Date { static now() { return env.clock.now; } },
    setTimeout: (callback, delay) => { timers.push({ callback, delay }); return timers.length; },
    clearTimeout: () => {},
  });
  hydration.StoreHydration();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(appStateListener);
  assert.equal(timers.at(-1).delay, 7 * 24 * 60 * 60 * 1000);

  env.clock.now += 7 * 24 * 60 * 60 * 1000;
  appStateListener("background");
  assert.equal(env.getState().auth.isAuthenticated, true);
  const oldGeneration = env.generation.getCurrentAuthGeneration();
  appStateListener("active");
  assert.equal(env.generation.isCurrentAuthGeneration(oldGeneration), false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(env.getState().auth.isAuthenticated, false);
  assert.equal(env.database.activeUser, null);
  assert.equal(env.fetchCalls(), 0);
  assert.equal(env.stored.has(key), false);
  assert.equal(env.stored.get("offline.db.key.A"), "existing-key");
  assert.equal(env.stored.get("pending.submission.A"), "unsynced-voucher");
  cleanups.forEach((cleanup) => cleanup());
});
