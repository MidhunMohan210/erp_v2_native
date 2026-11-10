import { useEffect } from "react";
import { AppState } from "react-native";

import { checkOfflineAuthorization, rehydrateAuth } from "@/store/authSlice";
import {
  finishCompanyHydration,
  rehydrateSelectedCompany,
} from "@/store/companySlice";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import { restoreAppMode } from "@/store/appModeSlice";
import { companyService } from "@/services/company.service";
import {
  getCurrentAuthGeneration,
  isCurrentAuthGeneration,
} from "@/services/authSessionGeneration";

// `StoreHydration` prepares the Redux store when the app starts.

// It runs in the background and has no UI (`return null`). Its main duties are:

// 1. Restore the saved login user and token from SecureStore.
// 2. Restore the selected company after confirming it is still available.
// 3. Restore the app mode, such as offline mode, after user and company are ready.
// 4. For an offline session, check whether offline authorization is still valid:
//    - when offline mode starts
//    - when the app returns to the foreground
//    - when the 7-day expiry time is reached

// It is mounted once near the root of the app in [_layout.tsx].

export function StoreHydration() {
  const dispatch = useAppDispatch();
  const userId = useAppSelector((state) => state.auth.user?._id);
  const isAuthenticated = useAppSelector((state) => state.auth.isAuthenticated);
  const isAuthLoading = useAppSelector((state) => state.auth.isLoading);
  const isOfflineSession = useAppSelector((state) => state.auth.isOfflineSession);
  const appMode = useAppSelector((state) => state.appMode);
  const isCompanyLoading = useAppSelector((state) => state.company.isLoading);
  const companyId = useAppSelector((state) => state.company.selectedCompany?._id);

  useEffect(() => {
    if (isAuthLoading) {
      void dispatch(rehydrateAuth());
    }
  }, [dispatch, isAuthLoading]);

  useEffect(() => {
    if (!isCompanyLoading || isAuthLoading) return;

    if (!isAuthenticated || !userId) {
      dispatch(finishCompanyHydration());
      return;
    }

    const authGeneration = getCurrentAuthGeneration();
    let isCancelled = false;

    void companyService
      .getCompanies()
      .then((companies) => {
        if (isCancelled || !isCurrentAuthGeneration(authGeneration)) return;
        void dispatch(rehydrateSelectedCompany(userId, companies));
      })
      .catch(() => {
        // Without a fresh company list, do not restore a potentially revoked company.
        if (!isCancelled && isCurrentAuthGeneration(authGeneration)) {
          dispatch(finishCompanyHydration());
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [dispatch, isAuthenticated, isAuthLoading, isCompanyLoading, userId]);

  useEffect(() => {
    // Mode is restored only after the authorized company has been selected.
    if (isAuthLoading || isCompanyLoading || !userId || !companyId) return;
    void dispatch(restoreAppMode({ userId, companyId }));
  }, [companyId, dispatch, isAuthLoading, isCompanyLoading, userId]);

  useEffect(() => {
    const offlineMode = appMode.mode === "offline" &&
      appMode.userId === userId && appMode.companyId === companyId;
    if (!isOfflineSession && !offlineMode) return;
    let cancelled = false;
    let expiryTimer: ReturnType<typeof setTimeout> | null = null;

    const check = async () => {
      const expiresAt = await dispatch(checkOfflineAuthorization());
      if (cancelled || expiresAt === null) return;
      if (expiryTimer) clearTimeout(expiryTimer);
      // The timer covers an app left open; AppState covers timers paused in background.
      expiryTimer = setTimeout(() => { void check(); }, Math.max(0, expiresAt - Date.now()));
    };

    void check();
    //For returning to the foreground: Android tells React Native that the app state changed. 
    // React Native exposes that signal through AppState. We explicitly listen to it here:
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void check();
    });
    return () => {
      cancelled = true;
      if (expiryTimer) clearTimeout(expiryTimer);
      subscription.remove();
    };
  }, [appMode.companyId, appMode.mode, appMode.userId, companyId, dispatch, isOfflineSession, userId]);

  return null;
}
