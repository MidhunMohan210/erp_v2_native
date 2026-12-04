import * as SecureStore from "expo-secure-store";

import { queryClient } from "@/lib/queryClient";
import { clearSelectedCompany } from "@/store/companySlice";
import { resetAuth } from "@/store/authSlice";
import { resetVoucherDraft } from "@/store/voucherDraftSlice";
import { resetAllSaleDrafts } from "@/store/saleDraftSlice";
import { store, type AppDispatch } from "@/store";
import { SECURE_KEYS } from "@/constants/storageKeys";
import { endAuthSession } from "@/services/authSessionGeneration";
import { closeOfflineDatabase } from "@/offline/database/database";

export async function clearAllSecureStorage(): Promise<void> {
  await Promise.all(
    SECURE_KEYS.map(async (key) => {
      await SecureStore.deleteItemAsync(key);
    }),
  );
}

export async function clearAllStorage(
  dispatch: AppDispatch = store.dispatch,
): Promise<void> {
  try {
    endAuthSession();
    // Developer reset must also release the authenticated user's connection.
    // The database file and its separate key remain for unsynced data.
    await closeOfflineDatabase();
    await clearAllSecureStorage();
    dispatch(resetAuth());
    dispatch(clearSelectedCompany());
    dispatch(resetVoucherDraft());
    dispatch(resetAllSaleDrafts());
    queryClient.clear();
    console.log(
      "[DevReset] Cleared secure storage, voucher state, auth state, and TanStack Query cache.",
    );
  } catch (error) {
    console.error("[DevReset] Failed to clear app storage.", error);
    throw error;
  }
}
