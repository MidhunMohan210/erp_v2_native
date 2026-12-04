import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import * as SecureStore from "expo-secure-store";

import type { AppThunk } from "@/store";
import { clearReceiptDraft } from "@/store/receiptDraftSlice";
import { clearReceiptEdit } from "@/store/receiptEditSlice";
import { resetVoucherDraft } from "@/store/voucherDraftSlice";
import { resetAllSaleDrafts } from "@/store/saleDraftSlice";
import { resetAppMode } from "@/store/appModeSlice";
import { queryClient } from "@/lib/queryClient";
import { QUERY_KEYS } from "@/constants/queryKeys";
import {
  getAuthorizedSavedCompany,
  getSelectedCompanyStorageKey,
  isCurrentCompanyRestoreContext,
  type CompanyRestoreContext,
} from "@/services/companySelectionPersistence";
import {
  advanceContextGeneration,
  getCurrentAuthGeneration,
  isCurrentContextGeneration,
} from "@/services/authSessionGeneration";
import type { Company, CompanySummary } from "@/types/company";


// Sale tax mode compares this field with the selected Party's state. Keeping
// it required in Redux prevents a missing field from defaulting every Sale to
// IGST after company selection or app rehydration.
type SelectedCompany = CompanySummary & {
  state: string;
};

type CompanyState = {
  selectedCompany: SelectedCompany | null;
  isLoading: boolean;
  isClearingSelection: boolean;
};

const initialState: CompanyState = {
  selectedCompany: null,
  isLoading: true,
  isClearingSelection: false,
};

function normalizeSelectedCompany(company: CompanySummary): SelectedCompany {
  return {
    ...company,
    state: company.state ?? "",
  };
}

const companySlice = createSlice({
  name: "company",
  initialState,
  reducers: {
    setSelectedCompany: (state, action: PayloadAction<CompanySummary>) => {
      state.selectedCompany = normalizeSelectedCompany(action.payload);
      state.isLoading = false;
    },
    clearSelectedCompany: (state) => {
      state.selectedCompany = null;
      // A Redux-only reset must reload the company from persistent storage.
      state.isLoading = true;
      state.isClearingSelection = false;
    },
    beginInvalidCompanySelection: (state) => {
      state.selectedCompany = null;
      state.isLoading = false;
      state.isClearingSelection = true;
    },
    finishInvalidCompanySelection: (state) => {
      state.isClearingSelection = false;
    },
    finishCompanyHydration: (state) => {
      state.isLoading = false;
    },
  },
});

export const {
  clearSelectedCompany,
  beginInvalidCompanySelection,
  finishCompanyHydration,
  finishInvalidCompanySelection,
  setSelectedCompany,
} = companySlice.actions;

export const persistSelectedCompany =
  (company: CompanySummary): AppThunk =>
  async (dispatch, getState) => {
    if (getState().transactionSync.isRunning) return;
    if (getState().company.isClearingSelection) return;
    const userId = getState().auth.user?._id;
    if (!userId) return;
    // Offline authorization is fixed to its confirmed company until the
    // server supplies a fresh company list in an online session.
    if (getState().auth.isOfflineSession) return;

    const context: CompanyRestoreContext = {
      userId,
      authGeneration: getCurrentAuthGeneration(),
    };
    const selectedCompany = normalizeSelectedCompany(company);
    const previousCompanyId = getState().company.selectedCompany?._id;

    if (!isCurrentCompanyRestoreContext(context, getState().auth.user?._id)) {
      return;
    }

    await SecureStore.setItemAsync(
      getSelectedCompanyStorageKey(userId),
      JSON.stringify(selectedCompany),
    );
    if (getState().transactionSync.isRunning) return;

    // A delayed write from another session must never update the active UI.
    if (!isCurrentCompanyRestoreContext(context, getState().auth.user?._id)) {
      return;
    }

    if (previousCompanyId && previousCompanyId !== selectedCompany._id) {
      dispatch(clearReceiptDraft());
      // Neither Sale subtype may cross a company boundary.
      dispatch(resetAllSaleDrafts());
    }

    if (previousCompanyId !== selectedCompany._id) {
      const companyGeneration = advanceContextGeneration();
      // Stop old company requests and discard their React Query results before
      // rendering the next company's workspace.
      await queryClient.cancelQueries();
      if (getState().transactionSync.isRunning) return;
      if (!isCurrentContextGeneration(companyGeneration)) return;
      queryClient.clear();
      dispatch(resetAppMode());
    }

    if (!isCurrentCompanyRestoreContext(context, getState().auth.user?._id) ||
        getState().transactionSync.isRunning) return;

    dispatch(setSelectedCompany(selectedCompany));
    const { recordVerifiedCompany } = await import("@/store/authSlice");
    await dispatch(recordVerifiedCompany(selectedCompany, userId, context.authGeneration));
  };

// Only a successful server list can revoke a selection. Keep the company list
// query itself so the user can choose another allocated company immediately.
export const clearInvalidCompanySelection = (
  userId: string,
  authGeneration: number,
  expectedCompanyId: string | null,
): AppThunk<Promise<void>> => async (dispatch, getState) => {
  if (!isCurrentCompanyRestoreContext({ userId, authGeneration }, getState().auth.user?._id) ||
      getState().company.selectedCompany?._id !== (expectedCompanyId ?? undefined)) return;

  const contextGeneration = advanceContextGeneration();
  dispatch(beginInvalidCompanySelection());
  dispatch(resetAppMode());
  dispatch(clearReceiptDraft());
  dispatch(clearReceiptEdit());
  dispatch(resetVoucherDraft());
  dispatch(resetAllSaleDrafts());

  try {
    const isOtherQuery = (query: { queryKey: readonly unknown[] }) =>
      query.queryKey.length !== 1 || query.queryKey[0] !== QUERY_KEYS.companies[0];
    await queryClient.cancelQueries({ predicate: isOtherQuery });
    if (!isCurrentContextGeneration(contextGeneration)) return;
    queryClient.removeQueries({ predicate: isOtherQuery });
    if (isCurrentCompanyRestoreContext({ userId, authGeneration }, getState().auth.user?._id) &&
        isCurrentContextGeneration(contextGeneration)) {
      await SecureStore.deleteItemAsync(getSelectedCompanyStorageKey(userId));
    }
  } catch (error) {
    console.error("Failed to remove an inaccessible company selection.", error);
  } finally {
    if (isCurrentCompanyRestoreContext({ userId, authGeneration }, getState().auth.user?._id) &&
        isCurrentContextGeneration(contextGeneration)) {
      dispatch(finishInvalidCompanySelection());
    }
  }
};

export const reconcileAuthorizedCompanies = (
  companies: Company[],
  userId: string,
  authGeneration: number,
): AppThunk<Promise<void>> => async (dispatch, getState) => {
  if (!isCurrentCompanyRestoreContext({ userId, authGeneration }, getState().auth.user?._id) ||
      getState().auth.isOfflineSession) return;

  const selected = getState().company.selectedCompany;
  if (!selected) {
    // A first hydration may have failed. A later successful refresh can still
    // validate or discard the saved choice without treating that failure as revocation.
    await dispatch(rehydrateSelectedCompany(userId, companies, true));
    return;
  }
  const current = companies.find((company) => company._id === selected._id);
  if (!current) {
    await dispatch(clearInvalidCompanySelection(userId, authGeneration, selected._id));
  } else if ((current.state ?? "") !== selected.state) {
    await dispatch(persistSelectedCompany(current));
  }
};

export const rehydrateSelectedCompany = (
  userId: string,
  accessibleCompanies: Company[],
  allowAfterFailedHydration = false,
): AppThunk => async (dispatch, getState) => {
  const context: CompanyRestoreContext = {
    userId,
    authGeneration: getCurrentAuthGeneration(),
  };

  try {
    const companyStr =
      await SecureStore.getItemAsync(getSelectedCompanyStorageKey(userId));

    if (!isCurrentCompanyRestoreContext(context, getState().auth.user?._id)) {
      return;
    }

    // A manual choice made while this read was pending must take priority.
    if (getState().company.isClearingSelection ||
        (!getState().company.isLoading && !allowAfterFailedHydration) ||
        getState().company.selectedCompany) {
      return;
    }

    const company = getAuthorizedSavedCompany(companyStr, accessibleCompanies);
    if (company) {
      advanceContextGeneration();
      dispatch(resetAppMode());
      dispatch(setSelectedCompany(company));
      const { recordVerifiedCompany } = await import("@/store/authSlice");
      await dispatch(recordVerifiedCompany(company, userId, context.authGeneration));
    } else if (companyStr) {
      await dispatch(clearInvalidCompanySelection(userId, context.authGeneration, null));
    }
  } catch (error) {
    console.error("Failed to restore the selected company.", error);
  } finally {
    if (isCurrentCompanyRestoreContext(context, getState().auth.user?._id)) {
      dispatch(finishCompanyHydration());
    }
  }
};

export const clearPersistedSelectedCompany = (): AppThunk => async (
  dispatch,
  getState,
) => {
  if (getState().transactionSync.isRunning) return;
  const userId = getState().auth.user?._id;
  if (userId) {
    await SecureStore.deleteItemAsync(getSelectedCompanyStorageKey(userId));
  }
  dispatch(clearSelectedCompany());
  dispatch(resetAppMode());
  dispatch(clearReceiptDraft());
  dispatch(resetVoucherDraft());
  dispatch(resetAllSaleDrafts());
};

export default companySlice.reducer;
