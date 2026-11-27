import { Action, configureStore, ThunkAction } from "@reduxjs/toolkit";
import { rozeniteDevToolsEnhancer } from "@rozenite/redux-devtools-plugin";

import authReducer from "@/store/authSlice";
import appModeReducer from "@/store/appModeSlice";
import companyReducer from "@/store/companySlice";
import receiptDraftReducer from "@/store/receiptDraftSlice";
import receiptEditReducer from "@/store/receiptEditSlice";
import saleDraftReducer from "@/store/saleDraftSlice";
import voucherDraftReducer from "@/store/voucherDraftSlice";
import transactionSyncReducer from "@/store/transactionSyncSlice";
import { sanitizeReduxAction, sanitizeReduxState } from "@/store/devToolsSanitizers";

export const store = configureStore({
  reducer: {
    auth: authReducer,
    appMode: appModeReducer,
    company: companyReducer,
    receiptDraft: receiptDraftReducer,
    receiptEdit: receiptEditReducer,
    saleDraft: saleDraftReducer,
    voucherDraft: voucherDraftReducer,
    transactionSync: transactionSyncReducer,
  },
  devTools: false,
  enhancers: (getDefaultEnhancers) =>
    __DEV__ && process.env.EXPO_PUBLIC_ROZENITE_ENABLED === "true"
      ? getDefaultEnhancers().concat(rozeniteDevToolsEnhancer({
          stateSanitizer: sanitizeReduxState,
          actionSanitizer: sanitizeReduxAction,
        }))
      : getDefaultEnhancers(),
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
export type AppThunk<ReturnType = void> = ThunkAction<
  ReturnType,
  RootState,
  unknown,
  Action<string>
>;
