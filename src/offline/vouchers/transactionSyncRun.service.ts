import { queryClient } from "@/lib/queryClient";
import { syncPendingSaleOrders, type SaleOrderSyncResult } from "@/offline/vouchers/offlineSaleOrderSync.service";
import { assertOnlineSaleOrderSyncAccess, listSaleOrderSyncRows } from "@/offline/vouchers/offlineVoucherRepository";
import { store } from "@/store";
import {
  finishTransactionSync, recordTransactionSyncEvent, startTransactionSync,
} from "@/store/transactionSyncSlice";

function refreshSyncQueries(userId: string, companyId: string): void {
  void queryClient.invalidateQueries({ queryKey: ["transaction-sync", "summary", userId, companyId] });
  void queryClient.invalidateQueries({ queryKey: ["transaction-sync", "sale-orders", userId, companyId] });
  void queryClient.invalidateQueries({
    queryKey: ["offline-vouchers"],
    predicate: (query) => query.queryKey[2] === userId && query.queryKey[3] === companyId,
  });
}

/** Keep a manual run alive after its dashboard unmounts. */
export async function runTransactionSyncAll(
  userId: string,
  companyId: string,
): Promise<SaleOrderSyncResult> {
  // The backend accepts frozen offline tax only in development/testing.
  if (!__DEV__) return { status: "stopped", syncedCount: 0, reason: "production_disabled" };
  if (store.getState().transactionSync.isRunning) return { status: "busy", syncedCount: 0 };
  let totalCount: number;
  try {
    await assertOnlineSaleOrderSyncAccess(userId, companyId);
    const orders = await listSaleOrderSyncRows(userId, companyId);
    totalCount = orders.filter((order) =>
      order.status === "pending" || order.status === "uncertain").length;
  } catch {
    return { status: "stopped", syncedCount: 0, reason: "access_changed" };
  }
  if (store.getState().transactionSync.isRunning) return { status: "busy", syncedCount: 0 };
  store.dispatch(startTransactionSync({ userId, companyId, totalCount }));
  let result: SaleOrderSyncResult;
  try {
    result = await syncPendingSaleOrders(userId, companyId, (event) => {
      store.dispatch(recordTransactionSyncEvent(event));
      refreshSyncQueries(userId, companyId);
      if (event.type === "synced") {
        void queryClient.invalidateQueries({ queryKey: ["daybook", companyId] });
        void queryClient.invalidateQueries({ queryKey: ["today-transactions", companyId] });
      }
    });
  } catch {
    result = { status: "stopped", syncedCount: store.getState().transactionSync.syncedCount,
      reason: "commit_uncertain" };
  }
  store.dispatch(finishTransactionSync(result));
  refreshSyncQueries(userId, companyId);
  return result;
}
