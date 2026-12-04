import { createSlice, PayloadAction, type Dispatch } from "@reduxjs/toolkit";
import * as SecureStore from "expo-secure-store";

import type { AppThunk } from "@/store";
import { clearInvalidCompanySelection, clearSelectedCompany, setSelectedCompany } from "@/store/companySlice";
import { resetVoucherDraft } from "@/store/voucherDraftSlice";
import { resetAllSaleDrafts } from "@/store/saleDraftSlice";
import { clearReceiptDraft } from "@/store/receiptDraftSlice";
import { resetAppMode } from "@/store/appModeSlice";
import { queryClient } from "@/lib/queryClient";
import { CONFIG } from "@/constants/config";
import {
  endAuthSession,
  getCurrentAuthGeneration,
  isCurrentAuthGeneration,
  startAuthSession,
  waitForSaleOrderSyncCleanup,
} from "@/services/authSessionGeneration";
import {
  LEGACY_SELECTED_COMPANY_KEY,
  getSelectedCompanyStorageKey,
} from "@/services/companySelectionPersistence";
import {
  OFFLINE_AUTHORIZATION_KEY,
  OFFLINE_AUTHORIZATION_VALIDITY_MS,
  readOfflineAuthorization,
  saveOfflineAuthorization,
} from "@/services/offlineAuthorization.service";
import type { CompanySummary } from "@/types/company";
import {
  activateOfflineDatabase,
  closeOfflineDatabase,
} from "@/offline/database/database";

//Promise.resolve() creates an already completed Promise.
// So the first auth operation has nothing to wait for and can start.
// After that, the variable holds the Promise for the most recent operation, making the next operation wait.
//It makes authentication operations happen one after another, so two operations cannot change the saved login at the same time.
let authChangeQueue: Promise<void> = Promise.resolve();

// Give every login request a number when it starts. If the user starts a
// second login before the first response returns, only the newest number may
// save credentials. This stops a late response from an older login replacing
// the current user's token, Redux state, or encrypted SQLite connection.
let latestLoginAttempt = 0;

export function beginLoginAttempt(): number {
  latestLoginAttempt += 1;
  return latestLoginAttempt;
}

export function isLatestLoginAttempt(attempt: number): boolean {
  return attempt === latestLoginAttempt;
}

//with queue:
//User A login: enters queue → saves token A → finishes
//User B login: waits         → saves token B → finishes
function queueAuthChange(
  generation: number,
  change: () => Promise<void>,
): Promise<void> {
  const result = authChangeQueue.then(async () => {
    //“After the previous auth task completes,
    // check whether this task still belongs to the current session. If yes, run it.”
    //change() is the actual work  like await SecureStore.setItemAsync("token", token);
    if (isCurrentAuthGeneration(generation)) await change();
  });
  // If this task fails, recover the queue so the next login or logout can run.
  // `result` still keeps its error for the current caller; only the queue
  // becomes ready again instead of staying failed forever.
  authChangeQueue = result.catch(() => undefined);
  return result;
}

// API requests wait for any credential write or delete already in progress.
// The interceptor also checks its generation before using the returned token.
export function readStoredAuthToken(): Promise<string | null> {
  return authChangeQueue.then(() => SecureStore.getItemAsync("token"));
}

// Online login remains usable if the optional offline connection fails.
async function prepareOfflineDatabase(userId: string): Promise<void> {
  try {
    await activateOfflineDatabase(userId);
  } catch {
    if (__DEV__)
      console.warn("The authenticated user's offline database is unavailable.");
  }
}

async function releaseOfflineDatabase(): Promise<void> {
  try {
    await closeOfflineDatabase();
  } catch {
    if (__DEV__)
      console.warn(
        "The offline database could not close safely. Restart the app.",
      );
  }
}

export interface User {
  _id: string;
  name: string;
  email: string;
  role: "admin" | "staff";
}

type AuthState = {
  user: User | null;
  token: string | null;
  companyId: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isOfflineSession: boolean;
  offlineExpiresAt: number | null;
};

type PersistAuthPayload = {
  user: User;
  token: string;
  isOfflineSession?: boolean;
  offlineExpiresAt?: number;
};

type BackendUser = {
  _id?: unknown;
  id?: unknown;
  name?: unknown;
  userName?: unknown;
  email?: unknown;
  role?: unknown;
};

function isValidUser(value: unknown): value is User {
  if (!value || typeof value !== "object") {
    return false;
  }

  const user = value as Partial<User>;

  return (
    typeof user._id === "string" &&
    typeof user.name === "string" &&
    typeof user.email === "string" &&
    (user.role === "admin" || user.role === "staff")
  );
}

function normalizeBackendUser(value: unknown): User | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const user = value as BackendUser;
  const id = typeof user._id === "string" ? user._id : user.id;
  const name = typeof user.name === "string" ? user.name : user.userName;

  const normalizedUser = {
    _id: id,
    name,
    email: user.email,
    role: user.role,
  };

  return isValidUser(normalizedUser) ? normalizedUser : null;
}

// Delete session values together inside the auth queue. Keep database keys.
async function clearStoredAuthData(): Promise<void> {
  await Promise.allSettled([
    SecureStore.deleteItemAsync("token"),
    SecureStore.deleteItemAsync("user"),
    SecureStore.deleteItemAsync(LEGACY_SELECTED_COMPANY_KEY),
    SecureStore.deleteItemAsync(OFFLINE_AUTHORIZATION_KEY),
  ]);
}

const initialState: AuthState = {
  user: null,
  token: null,
  companyId: null,
  isAuthenticated: false,
  isLoading: true,
  isOfflineSession: false,
  offlineExpiresAt: null,
};

const authSlice = createSlice({
  name: "auth",
  initialState,
  reducers: {
    setCredentials: (state, action: PayloadAction<PersistAuthPayload>) => {
      state.user = action.payload.user;
      state.token = action.payload.token;
      state.companyId = null;
      state.isAuthenticated = true;
      state.isLoading = false;
      state.isOfflineSession = action.payload.isOfflineSession ?? false;
      state.offlineExpiresAt = action.payload.offlineExpiresAt ?? null;
    },
    clearCredentials: (state) => {
      state.user = null;
      state.token = null;
      state.companyId = null;
      state.isAuthenticated = false;
      state.isOfflineSession = false;
      state.offlineExpiresAt = null;
      // If secure storage still contains a session, restore it after Redux resets.
      state.isLoading = true;
    },
    resetAuth: () => ({
      ...initialState,
      isLoading: true,
    }),
    finishHydration: (state) => {
      state.isLoading = false;
    },
    confirmOnlineSession: (state, action: PayloadAction<User>) => {
      state.user = action.payload;
      state.isOfflineSession = false;
    },
    setOfflineExpiration: (state, action: PayloadAction<number>) => {
      state.offlineExpiresAt = action.payload;
    },
  },
});

export const {
  clearCredentials,
  confirmOnlineSession,
  finishHydration,
  resetAuth,
  setCredentials,
  setOfflineExpiration,
} = authSlice.actions;

function clearInMemoryAuth(dispatch: Dispatch): void {
  // Clear server data before another account can render cached results.
  queryClient.clear();
  dispatch(resetAppMode());
  dispatch(clearSelectedCompany());
  dispatch(clearReceiptDraft());
  dispatch(resetVoucherDraft());
  dispatch(resetAllSaleDrafts());
  dispatch(clearCredentials());
}

// A restore failure may clear only the session it started with. The queue
// waits for earlier writes; a newer login makes this cleanup skip entirely.
async function clearRestoredSession(
  restoreGeneration: number,
  dispatch: Dispatch,
): Promise<void> {
  if (!isCurrentAuthGeneration(restoreGeneration)) return;
  const cleanupGeneration = endAuthSession();
  await queueAuthChange(cleanupGeneration, async () => {
    await releaseOfflineDatabase();
    if (!isCurrentAuthGeneration(cleanupGeneration)) return;
    await clearStoredAuthData();
    if (isCurrentAuthGeneration(cleanupGeneration)) {
      clearInMemoryAuth(dispatch);
      dispatch(finishHydration());
    }
  });
}

///“A login has succeeded.
// Safely save this user’s login, update the app, and open this user’s encrypted SQLite database.”
// This is an AppThunk because login must wait for SecureStore and SQLite work.
// Normal Redux actions only update state immediately and cannot use `await`.
// but this thunk can wait for the async work to finish before returning.
// Login order:
// → check the token and login attempt
// → start a new session generation and wait in the auth queue
// → close the old SQLite connection
// → save token and user in SecureStore
// → check that this is still the current session
// → clear old in-memory company and drafts when the user changes
// → update Redux with the new credentials
// → open the new user's encrypted SQLite database

export const persistAuth =
  (
    user: User,
    token: string,
    expectedAttempt?: number,
  ): AppThunk<Promise<boolean>> =>
  async (dispatch, getState) => {
    if (typeof token !== "string" || token.length === 0) {
      throw new Error("Invalid auth token returned by login.");
    }
    if (
      expectedAttempt !== undefined &&
      !isLatestLoginAttempt(expectedAttempt)
    ) {
      return false;
    }

    // Advance before storage awaits so responses from an earlier session are stale.
    const loginGeneration = startAuthSession();
    let applied = false;
    //“Put this login work into the authentication queue.
    // Wait until earlier authentication work completes. Then run this login work.”
    await queueAuthChange(loginGeneration, async () => {
      // Close the old user's connection before saving the new identity.
      await releaseOfflineDatabase();
      if (!isCurrentAuthGeneration(loginGeneration)) return;
      // These two writes are serialized with every other auth change. If a
      // newer session starts during either write, its queued work runs next.
      try {
        await SecureStore.setItemAsync("token", token);
        await SecureStore.setItemAsync("user", JSON.stringify(user));
        // A new login cannot inherit another session's offline authorization.
        await SecureStore.deleteItemAsync(OFFLINE_AUTHORIZATION_KEY);
      } catch (error) {
        // A failed second write could pair one user's token with another
        // user's saved record. Clear that incomplete pair before retrying.
        if (isCurrentAuthGeneration(loginGeneration)) {
          await clearStoredAuthData();
          clearInMemoryAuth(dispatch); //Clear login-related data from Redux memory.
          dispatch(finishHydration()); //“Authentication checking is finished.”
        }
        throw error;
      }
      if (!isCurrentAuthGeneration(loginGeneration)) return;

      //“Is the currently remembered Redux user different from the newly logged-in user?”
      if (getState().auth.user?._id !== user._id) {
        queryClient.clear();
        dispatch(resetAppMode());
        // A replacement must not inherit the old account's company or drafts.
        dispatch(clearSelectedCompany());
        dispatch(clearReceiptDraft());
        dispatch(resetVoucherDraft());
        dispatch(resetAllSaleDrafts());
      } else {
        // Recheck the saved company against this new login's server access.
        dispatch(clearSelectedCompany());
        dispatch(resetAppMode());
      }
      dispatch(setCredentials({ user, token }));
      applied = true;
      // Company switching does not change this user-owned connection.
      await prepareOfflineDatabase(user._id);
    });
    return applied && isCurrentAuthGeneration(loginGeneration);
  };

// Manual logout always ends the current session. Automatic 401 logout passes
// its request generation so a delayed old response cannot end a newer login.
export const logoutAuth =
  (expectedGeneration?: number): AppThunk =>
  async (dispatch) => {
    if (
      expectedGeneration !== undefined &&
      !isCurrentAuthGeneration(expectedGeneration)
    )
      return;
    // A pending login response must not sign in after the user logs out.
    latestLoginAttempt += 1;
    const logoutGeneration = endAuthSession();
    // Revoke UI access now. Saved credentials remain only until the in-flight
    // sync has committed its local recovery and the connection can close.
    clearInMemoryAuth(dispatch);
    dispatch(finishHydration());
    await queueAuthChange(logoutGeneration, async () => {
      await waitForSaleOrderSyncCleanup();
      await releaseOfflineDatabase();
      if (!isCurrentAuthGeneration(logoutGeneration)) return;
      await clearStoredAuthData();
    });
  };

// Called only after a server company list or a selection from that list has
// confirmed access. The auth queue keeps this record behind login/logout writes.
export const recordVerifiedCompany =
  (
    company: CompanySummary,
    expectedUserId: string,
    expectedGeneration: number,
  ): AppThunk<Promise<void>> =>
  async (dispatch, getState) => {
    await queueAuthChange(expectedGeneration, async () => {
      const { user, token, isOfflineSession } = getState().auth;
      if (
        !user ||
        user._id !== expectedUserId ||
        !token ||
        isOfflineSession ||
        getState().company.selectedCompany?._id !== company._id
      ) return;
      const verifiedAt = await saveOfflineAuthorization(user, token, company);
      if (isCurrentAuthGeneration(expectedGeneration)) {
        dispatch(setOfflineExpiration(verifiedAt + OFFLINE_AUTHORIZATION_VALIDITY_MS));
      }
    });
  };

// Returning to Online after an offline restart requires both a valid token
// and current access to the selected company before APIs become active.
export const verifyOfflineSessionForOnline = (): AppThunk<Promise<boolean>> =>
  async (dispatch, getState) => {
    const generation = getCurrentAuthGeneration();
    const { user, token, isOfflineSession } = getState().auth;
    const companyId = getState().company.selectedCompany?._id;
    if (!user || !token || !companyId || !isOfflineSession) return false;
    try {
      const response = await fetch(`${CONFIG.BASE_URL}/api/auth/me`, {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
        },
      });
      if (
        (response.status === 401 || response.status === 403) &&
        isCurrentAuthGeneration(generation)
      ) {
        await dispatch(logoutAuth(generation));
        return false;
      }
      if (!response.ok || !isCurrentAuthGeneration(generation)) return false;
      const data = (await response.json()) as { user?: unknown };
      const currentUser = normalizeBackendUser(data.user);
      if (!currentUser || currentUser._id !== user._id) return false;
      const { companyService } = await import("@/services/company.service");
      const companies = await companyService.getCompanies();
      const company = companies.find((item) => item._id === companyId);
      if (!isCurrentAuthGeneration(generation)) return false;
      if (!company) {
        // The login is still valid. Move online, then remove only the revoked
        // company context so another assigned company can be selected.
        await queueAuthChange(generation, async () => {
          await SecureStore.setItemAsync("user", JSON.stringify(currentUser));
          if (isCurrentAuthGeneration(generation)) dispatch(confirmOnlineSession(currentUser));
        });
        if (!isCurrentAuthGeneration(generation)) return false;
        await dispatch(clearInvalidCompanySelection(user._id, generation, companyId));
        return true;
      }
      if (getState().company.selectedCompany?._id !== companyId) return false;
      await queueAuthChange(generation, async () => {
        await SecureStore.setItemAsync("user", JSON.stringify(currentUser));
        if (!isCurrentAuthGeneration(generation)) return;
        const verifiedAt = await saveOfflineAuthorization(currentUser, token, company);
        if (!isCurrentAuthGeneration(generation)) return;
        dispatch(setOfflineExpiration(verifiedAt + OFFLINE_AUTHORIZATION_VALIDITY_MS));
        dispatch(confirmOnlineSession(currentUser));
      });
      return isCurrentAuthGeneration(generation) && !getState().auth.isOfflineSession;
    } catch {
      return false;
    }
  };

// A foreground check or expiry timer ends only the offline session it read.
// Returning the deadline lets the UI schedule the next check without renewal.
export const checkOfflineAuthorization = (): AppThunk<Promise<number | null>> =>
  async (dispatch, getState) => {
    const generation = getCurrentAuthGeneration();
    const { user, token, isOfflineSession, offlineExpiresAt } = getState().auth;
    const companyId = getState().company.selectedCompany?._id;
    const mode = getState().appMode;
    const offlineMode = mode.mode === "offline" &&
      mode.userId === user?._id && mode.companyId === companyId;
    if ((!isOfflineSession && !offlineMode) || !user || !token || !companyId) return null;
    if (offlineExpiresAt === null || Date.now() >= offlineExpiresAt) {
      // End the generation before any awaited storage read can let work resume.
      await dispatch(logoutAuth(generation));
      return null;
    }
    let authorization = null;
    try {
      authorization = await readOfflineAuthorization(user, token);
    } catch {
      // SecureStore failures cannot extend an offline session.
    }
    if (!isCurrentAuthGeneration(generation) ||
        (!getState().auth.isOfflineSession && getState().appMode.mode !== "offline")) {
      return null;
    }
    if (
      !authorization ||
      authorization.company._id !== companyId ||
      getState().company.selectedCompany?._id !== companyId
    ) {
      await dispatch(logoutAuth(generation));
      return null;
    }
    return authorization.verifiedAt + OFFLINE_AUTHORIZATION_VALIDITY_MS;
  };

/**
 * Restore the previous user session when the app restarts.
 *
 * FLOW:
 * 1. Read saved user and token from SecureStore.
 * 2. Offline mode:
 *    - Verify saved authorization, company, and 7-day expiry.
 *    - Check downloaded masters.
 *    - Restore the session without calling the backend.
 * 3. Online mode:
 *    - Verify the token using /auth/me.
 *    - Restore the session after successful verification.
 *
 * SAFETY:
 * - Session generation prevents old async operations from
 *   modifying a newer login/logout session.
 * - Invalid or expired authorization ends the session.
 * - Offline SQLite data is preserved even if restoration fails.
 * - Never automatically switch between Online and Offline modes.
 */
export const rehydrateAuth = (): AppThunk => async (dispatch) => {
  const restoreGeneration = getCurrentAuthGeneration();
  let token: string | null = null;
  let savedUserString: string | null = null;

  try {
    // Read both values between queued writes and deletes, so they belong to
    // one completed storage change rather than two different logins.
    await queueAuthChange(restoreGeneration, async () => {
      token = await SecureStore.getItemAsync("token");
      savedUserString = await SecureStore.getItemAsync("user");
    });
    if (!isCurrentAuthGeneration(restoreGeneration)) return;

    if (!token) {
      await clearRestoredSession(restoreGeneration, dispatch);
      return;
    }
    const restoredToken = token;

    // The saved mode belongs to the exact user and company in the protected
    // record. Never use connectivity to choose or change the app mode.
    const savedUser: unknown = savedUserString
      ? JSON.parse(savedUserString)
      : null;
    if (!isValidUser(savedUser)) {
      await clearRestoredSession(restoreGeneration, dispatch);
      return;
    }
    // Load master services after the Redux store exists. Their download guard
    // imports the store, so a top-level import here would omit auth on startup.
    const { readAppMode, hasCompleteOfflineMasterData } =
      await import("@/services/appMode.service");
    const authorization = await readOfflineAuthorization(savedUser, restoredToken);
    if (authorization) {
      const companyId = authorization.company._id;
      const savedCompany = await SecureStore.getItemAsync(
        getSelectedCompanyStorageKey(savedUser._id),
      );
      let selectedId: string | null = null;
      try {
        const parsed: unknown = savedCompany ? JSON.parse(savedCompany) : null;
        if (
          parsed &&
          typeof parsed === "object" &&
          "_id" in parsed &&
          typeof parsed._id === "string"
        ) selectedId = parsed._id;
      } catch {
        // A corrupt company selection cannot authorize Offline.
      }
      if (
        selectedId === companyId &&
        await readAppMode(savedUser._id, companyId) === "offline"
      ) {
        let offlineReady = false;
        await queueAuthChange(restoreGeneration, async () => {
          await prepareOfflineDatabase(savedUser._id);
          if (!isCurrentAuthGeneration(restoreGeneration)) return;
          if (!(await hasCompleteOfflineMasterData(savedUser._id, companyId))) return;
          if (!isCurrentAuthGeneration(restoreGeneration)) return;
          if (Date.now() >= authorization.verifiedAt + OFFLINE_AUTHORIZATION_VALIDITY_MS) return;
          offlineReady = true;
          startAuthSession();
          dispatch(setCredentials({
            user: savedUser,
            token: restoredToken,
            isOfflineSession: true,
            offlineExpiresAt: authorization.verifiedAt + OFFLINE_AUTHORIZATION_VALIDITY_MS,
          }));
          dispatch(setSelectedCompany(authorization.company));
        });
        if (offlineReady) return;
        if (!isCurrentAuthGeneration(restoreGeneration)) return;
        // Once Offline was chosen, expired or incomplete authorization must
        // end this session instead of silently trying an online fallback.
        await clearRestoredSession(restoreGeneration, dispatch);
        return;
      }
    }

    // An expired or corrupt authorization must not unlock a saved Offline mode.
    const savedCompany = await SecureStore.getItemAsync(
      getSelectedCompanyStorageKey(savedUser._id),
    );
    if (savedCompany) {
      try {
        const parsed: unknown = JSON.parse(savedCompany);
        if (
          parsed &&
          typeof parsed === "object" &&
          "_id" in parsed &&
          typeof parsed._id === "string" &&
          await readAppMode(savedUser._id, parsed._id) === "offline"
        ) {
          await clearRestoredSession(restoreGeneration, dispatch);
          return;
        }
      } catch {
        await clearRestoredSession(restoreGeneration, dispatch);
        return;
      }
    }

    const response = await fetch(`${CONFIG.BASE_URL}/api/auth/me`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${restoredToken}`,
      },
    });

    if (response.status === 401 || response.status === 403) {
      await clearRestoredSession(restoreGeneration, dispatch);
      return;
    }

    if (!response.ok) {
      throw new Error(
        `Session verification failed with status ${response.status}.`,
      );
    }

    const data = (await response.json()) as {
      user?: unknown;
    };
    const currentUser = normalizeBackendUser(data.user);
    if (!currentUser) {
      throw new Error("The backend returned invalid current-user data.");
    }

    await queueAuthChange(restoreGeneration, async () => {
      // A newer login may start while SecureStore writes this refreshed user.
      await SecureStore.setItemAsync("user", JSON.stringify(currentUser));
      if (!isCurrentAuthGeneration(restoreGeneration)) return;

      //  App starts with saved User A session
      // → backend confirms User A token
      // → start a fresh active session for User A
      startAuthSession();
      dispatch(setCredentials({ user: currentUser, token: restoredToken }));
      await prepareOfflineDatabase(currentUser._id);
    });
  } catch (error) {
    if (!isCurrentAuthGeneration(restoreGeneration)) return;
    await clearRestoredSession(restoreGeneration, dispatch);

    if (__DEV__) {
      console.error("Could not restore the saved login session.", error);
    }
  } finally {
    // A stale restore must not change the loading state of a newer session.
    if (isCurrentAuthGeneration(restoreGeneration)) dispatch(finishHydration());
  }
};

export default authSlice.reducer;
