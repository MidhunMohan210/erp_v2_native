import { createSlice, type PayloadAction } from "@reduxjs/toolkit";

import type { SaleOrderSyncEvent, SaleOrderSyncResult } from "@/offline/vouchers/offlineSaleOrderSync.service";

type TransactionSyncState = {
  isRunning: boolean;
  userId: string;
  companyId: string;
  currentLocalId: string | null;
  lastLocalId: string | null;
  phase: "verifying" | "uploading" | null;
  totalCount: number;
  syncedCount: number;
  failedCount: number;
  manualReviewCount: number;
  uncertainCount: number;
  result: SaleOrderSyncResult["status"] | null;
  reason: SaleOrderSyncResult["reason"] | null;
  detail: SaleOrderSyncResult["detail"] | null;
};

const initialState: TransactionSyncState = {
  isRunning: false,
  userId: "",
  companyId: "",
  currentLocalId: null,
  lastLocalId: null,
  phase: null,
  totalCount: 0,
  syncedCount: 0,
  failedCount: 0,
  manualReviewCount: 0,
  uncertainCount: 0,
  result: null,
  reason: null,
  detail: null,
};

const transactionSyncSlice = createSlice({
  name: "transactionSync",
  initialState,
  reducers: {
    startTransactionSync: (
      state,
      action: PayloadAction<{ userId: string; companyId: string; totalCount: number }>,
    ) => {
      if (state.isRunning) return;
      state.isRunning = true;
      state.userId = action.payload.userId;
      state.companyId = action.payload.companyId;
      state.currentLocalId = null;
      state.lastLocalId = null;
      state.phase = null;
      state.totalCount = action.payload.totalCount;
      state.syncedCount = 0;
      state.failedCount = 0;
      state.manualReviewCount = 0;
      state.uncertainCount = 0;
      state.result = null;
      state.reason = null;
      state.detail = null;
    },
    recordTransactionSyncEvent: (state, action: PayloadAction<SaleOrderSyncEvent>) => {
      if (!state.isRunning) return;
      if (action.payload.type === "current") {
        state.currentLocalId = action.payload.localId;
        state.lastLocalId = action.payload.localId;
        state.phase = action.payload.phase;
        return;
      }
      state.currentLocalId = null;
      state.phase = null;
      if (action.payload.type === "synced") state.syncedCount += 1;
      if (action.payload.type === "failed") state.failedCount += 1;
      if (action.payload.type === "manual_review") state.manualReviewCount += 1;
      if (action.payload.type === "uncertain") state.uncertainCount += 1;
    },
    finishTransactionSync: (state, action: PayloadAction<SaleOrderSyncResult>) => {
      // A selected job may stop before an upload or SQLite state change.
      state.isRunning = false;
      state.currentLocalId = null;
      state.phase = null;
      state.result = action.payload.status;
      state.reason = action.payload.reason ?? null;
      state.detail = action.payload.detail ?? null;
    },
  },
});

export const {
  startTransactionSync,
  recordTransactionSyncEvent,
  finishTransactionSync,
} = transactionSyncSlice.actions;

export default transactionSyncSlice.reducer;
