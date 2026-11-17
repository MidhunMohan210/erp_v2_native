import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ArrowRight, Building2, CheckCircle2, CircleAlert, Clock3,
  ListChecks, ScrollText, ShieldAlert,
} from "lucide-react-native";
import { toast } from "sonner-native";

import { PageError } from "@/components/feedback/PageError";
import { PageLoader } from "@/components/feedback/PageLoader";
import { ScreenHeader } from "@/components/ScreenHeader";
import {
  useTransactionSyncAccessQuery,
  useTransactionSyncSummaryQuery,
} from "@/hooks/queries/transactionSyncQueries";
import { runTransactionSyncAll } from "@/offline/vouchers/transactionSyncRun.service";
import { getOfflineLocalReference } from "@/offline/vouchers/offlineSaleOrderRead.service";
import type { SaleOrderSyncResult } from "@/offline/vouchers/offlineSaleOrderSync.service";
import { getCurrentAuthGeneration } from "@/services/authSessionGeneration";
import { useAppSelector } from "@/store/hooks";
import { getSaleOrderMasterMode } from "@/utils/saleOrderMasterMode";

type SyncStatusItemProps = {
  label: string;
  count: number;
  dotColor: string;
};

function SyncStatusItem({ label, count, dotColor }: SyncStatusItemProps) {
  return (
    <View accessibilityLabel={`${count} ${label}`} className="min-w-[98px] flex-1 px-3.5 py-3.5">
      <View className="flex-row items-center gap-1.5">
        <View className={`h-1.5 w-1.5 rounded-full ${dotColor}`} />
        <Text className="text-[11px] font-semibold text-slate-500">{label}</Text>
      </View>
      <Text className="mt-1.5 text-[23px] font-extrabold text-[#17203a]">{count}</Text>
    </View>
  );
}

function syncStopMessage(
  reason: SaleOrderSyncResult["reason"] | null,
  detail: SaleOrderSyncResult["detail"] | null,
): string {
  if (detail === "invalid_payload") {
    return "A saved order has incomplete or mismatched sync details. No API request was sent; the order is preserved for review.";
  }
  if (detail === "job_changed") {
    return "A saved order changed before upload. No API request was sent; check its local status and try again.";
  }
  if (detail === "local_database_error") {
    return "The local order could not be marked for upload. No API request was sent; its data is preserved.";
  }
  if (reason === "manual_review") {
    return "A saved order needs manual review before it can be sent. Its local data is preserved.";
  }
  if (reason === "claim_failed") {
    return "A saved order could not be prepared for upload. It remains pending on this device.";
  }
  if (reason === "access_changed") {
    return "Online access changed. Confirm your login and company access before trying again.";
  }
  if (reason === "upload_uncertain" || reason === "requires_recovery" ||
      reason === "commit_uncertain") {
    return "An upload could not be confirmed. The saved order will be checked on your next manual Sync All.";
  }
  return "Sync stopped. Your local orders are preserved.";
}

export default function TransactionSyncScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const userId = useAppSelector((state) => state.auth.user?._id ?? "");
  const isAuthenticated = useAppSelector((state) => state.auth.isAuthenticated);
  const isOfflineSession = useAppSelector((state) => state.auth.isOfflineSession);
  const company = useAppSelector((state) => state.company.selectedCompany);
  const isCompanyLoading = useAppSelector((state) => state.company.isLoading);
  const appMode = useAppSelector((state) => state.appMode);
  const sync = useAppSelector((state) => state.transactionSync);
  const companyId = company?._id ?? "";
  const mode = getSaleOrderMasterMode(appMode, userId, companyId, isOfflineSession);
  const ready = isAuthenticated && mode !== "unavailable" && !isCompanyLoading;
  const summary = useTransactionSyncSummaryQuery(userId, companyId, ready);
  const onlineContext = ready && mode === "online" && !isOfflineSession;
  const access = useTransactionSyncAccessQuery(
    userId, companyId, getCurrentAuthGeneration(), onlineContext,
  );
  const syncContextMatches = sync.userId === userId && sync.companyId === companyId;
  const isRunning = syncContextMatches && sync.isRunning;
  const canSync = __DEV__ && onlineContext && access.isSuccess && !access.isFetching && !isRunning;
  const unsuccessfulCount = sync.failedCount + sync.manualReviewCount + sync.uncertainCount;
  const pendingCount = summary.data?.pending ?? 0;
  const syncedCount = summary.data?.synced ?? 0;
  const uncertainCount = summary.data?.uncertain ?? 0;
  const attentionCount = summary.data?.needsAttention ?? 0;
  const hasEligibleWork = pendingCount + uncertainCount > 0;
  const statusTitle = isRunning ? "Sync in Progress" :
    attentionCount > 0 ? "Needs Attention" :
    uncertainCount > 0 ? "Verification Required" :
    pendingCount > 0 ? "Pending" : "All Caught Up";
  const statusMessage = isRunning ? "Checking saved orders for this company." : attentionCount > 0
    ? `${attentionCount} ${attentionCount === 1 ? "order needs" : "orders need"} review.`
    : uncertainCount > 0
      ? `${uncertainCount} ${uncertainCount === 1 ? "order needs" : "orders need"} server verification.`
      : pendingCount > 0
        ? `${pendingCount} ${pendingCount === 1 ? "order is" : "orders are"} waiting to sync.`
        : "No orders are waiting to sync.";
  const statusColor = isRunning ? "text-[#134074]" :
    attentionCount > 0 ? "text-rose-800" :
    uncertainCount > 0 ? "text-[#134074]" :
    pendingCount > 0 ? "text-amber-800" : "text-emerald-800";
  const statusIconBackground = isRunning ? "bg-[#EAF2F8]" :
    attentionCount > 0 ? "bg-rose-50" :
    uncertainCount > 0 ? "bg-[#EAF2F8]" :
    pendingCount > 0 ? "bg-amber-50" : "bg-emerald-50";
  const statusIconColor = isRunning ? "#134074" :
    attentionCount > 0 ? "#be123c" :
    uncertainCount > 0 ? "#134074" :
    pendingCount > 0 ? "#b45309" : "#16803d";
  const StatusIcon = isRunning ? ListChecks :
    attentionCount > 0 ? ShieldAlert :
    uncertainCount > 0 ? CircleAlert :
    pendingCount > 0 ? Clock3 : CheckCircle2;

  const handleSyncAll = async () => {
    if (!canSync) return;
    const result = await runTransactionSyncAll(userId, companyId);
    if (result.reason === "access_changed" && !sync.isRunning) {
      toast.error("Online company access is no longer available.");
    }
  };

  return (
    <View className="flex-1 bg-[#F5F7FB]">
      <ScreenHeader title="Transaction Sync" />
      {!isAuthenticated || !userId ? (
        <View className="px-5 pt-5">
          <Text className="text-slate-500">Sign in to view local transactions.</Text>
        </View>
      ) : isCompanyLoading ? (
        <PageLoader message="Loading company..." />
      ) : !companyId ? (
        <View className="px-5 pt-5">
          <Text className="text-slate-500">Select a company to view local transactions.</Text>
        </View>
      ) : !ready || summary.isLoading ? (
        <PageLoader message="Loading transaction status..." />
      ) : summary.isError ? (
        <PageError
          title="Could not load transaction status"
          description="Could not read saved transactions for this company."
          onRetry={() => void summary.refetch()}
        />
      ) : (
        <ScrollView
          className="flex-1 px-5"
          contentContainerStyle={{ paddingTop: 18, paddingBottom: insets.bottom + 36 }}
          showsVerticalScrollIndicator={false}
        >
          <View className="max-w-full flex-row items-center gap-2 self-start rounded-full border border-[#E3EAF2] bg-white px-3 py-2 shadow-sm">
            <View className="h-6 w-6 items-center justify-center rounded-full bg-[#EAF2F8]">
              <Building2 color="#134074" size={13} />
            </View>
            <Text className="min-w-0 shrink text-[12px] font-bold text-[#334155]" numberOfLines={2}>
              {company?.name}
            </Text>
          </View>

          <View className="mt-4 flex-row items-center rounded-[20px] border border-[#E3EAF2] bg-white p-4 shadow-sm">
            <View className={`h-11 w-11 items-center justify-center rounded-2xl ${statusIconBackground}`}>
              <StatusIcon color={statusIconColor} size={21} strokeWidth={2.1} />
            </View>
            <View className="ml-3 min-w-0 flex-1">
              <Text className={`text-[15px] font-extrabold ${statusColor}`}>{statusTitle}</Text>
              <Text className="mt-0.5 text-[12px] leading-5 text-slate-500">{statusMessage}</Text>
            </View>
          </View>

          <View className="mt-3 overflow-hidden rounded-[20px] border border-[#E3EAF2] bg-white shadow-sm">
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }}>
              <SyncStatusItem label="Pending" count={pendingCount} dotColor="bg-amber-500" />
              <SyncStatusItem label="Synced" count={syncedCount} dotColor="bg-emerald-500" />
              <SyncStatusItem label="Uncertain" count={uncertainCount} dotColor="bg-[#134074]" />
              <SyncStatusItem label="Attention" count={attentionCount} dotColor="bg-rose-500" />
            </ScrollView>
          </View>

          {isRunning ? (
            <View className="mt-4 rounded-[20px] bg-[#134074] px-4 py-4 shadow-sm">
              <View className="flex-row items-center gap-3">
                <View className="h-10 w-10 items-center justify-center rounded-xl bg-white/15">
                  <ActivityIndicator color="#ffffff" size="small" />
                </View>
                <View className="min-w-0 flex-1">
                  <Text className="text-[14px] font-extrabold text-white">Syncing transactions</Text>
                  <Text className="mt-0.5 text-[11px] text-blue-100">
                    {sync.syncedCount} synced · {unsuccessfulCount} need follow-up
                  </Text>
                </View>
              </View>
              {sync.currentLocalId ? (
                <Text className="mt-3 text-[12px] font-semibold text-white">
                  {sync.phase === "verifying" ? "Verifying" : "Uploading"} {getOfflineLocalReference(sync.currentLocalId)}
                </Text>
              ) : null}
            </View>
          ) : hasEligibleWork ? (
            <View className="mt-4">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Sync all pending transactions"
                accessibilityState={{ disabled: !canSync }}
                disabled={!canSync}
                onPress={() => void handleSyncAll()}
                className={`min-h-16 flex-row items-center rounded-[20px] px-4 py-3.5 shadow-sm ${canSync ? "bg-[#134074]" : "bg-slate-300"}`}
              >
                <View className="h-10 w-10 items-center justify-center rounded-xl bg-white/15">
                  <ListChecks color="#ffffff" size={20} />
                </View>
                <View className="ml-3 min-w-0 flex-1">
                  <Text className="text-[15px] font-extrabold text-white">Sync All</Text>
                  <Text className="mt-0.5 text-[11px] text-blue-100">
                    {uncertainCount > 0 ? "Verify and sync saved orders" : "Send saved orders securely"}
                  </Text>
                </View>
                <ArrowRight color="#ffffff" size={19} />
              </Pressable>
              {!__DEV__ ? (
                <Text className="mt-2 text-center text-[12px] text-slate-500">Sync is not available in this build.</Text>
              ) : !onlineContext ? (
                <Text className="mt-2 text-center text-[12px] text-slate-500">Switch to Online mode to sync transactions.</Text>
              ) : access.isError ? (
                <Text className="mt-2 text-center text-[12px] text-rose-700">Confirmed company access is required to sync.</Text>
              ) : null}
            </View>
          ) : (
            <View className="mt-4 flex-row items-center rounded-2xl border border-[#E3EAF2] bg-white px-4 py-3">
              {attentionCount > 0 ? <CircleAlert color="#be123c" size={18} /> : <CheckCircle2 color="#16803d" size={18} />}
              <Text className="ml-2 min-w-0 flex-1 text-[12px] font-medium text-slate-600">
                {attentionCount > 0 ? "No orders are ready to sync. Review the orders needing attention." : "Sync queue is up to date."}
              </Text>
            </View>
          )}

          <View className="mb-3 mt-7 flex-row flex-wrap items-center justify-between gap-2">
            <Text className="text-[17px] font-extrabold text-[#17203a]">Transactions</Text>
            <Text className="text-[11px] font-semibold text-slate-400">ON THIS DEVICE</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="View Sales Order sync status"
            onPress={() => router.push("/sale-order-sync")}
            className="min-h-20 flex-row items-center rounded-[20px] border border-[#E3EAF2] bg-white p-4 shadow-sm"
          >
            <View className="h-11 w-11 items-center justify-center rounded-2xl bg-[#EAF2F8]">
              <ScrollText color="#134074" size={21} />
            </View>
            <View className="ml-3 min-w-0 flex-1">
              <Text className="text-[15px] font-extrabold text-[#17203a]">Sales Orders</Text>
              <Text className="mt-0.5 text-[12px] text-slate-500">
                {summary.data?.saleOrderCount ?? 0} saved on this device
              </Text>
            </View>
            <View className="h-8 w-8 items-center justify-center rounded-full bg-[#F3F6FA]">
              <ArrowRight color="#134074" size={17} />
            </View>
          </Pressable>
          {summary.data?.saleOrderCount === 0 ? (
            <Text className="mt-3 px-1 text-[12px] text-slate-500">
              Local Sales Orders for this company will appear here.
            </Text>
          ) : null}

          {syncContextMatches && sync.result ? (
            <View className="mt-5 border-t border-[#E3EAF2] px-1 pt-4">
              <View className="flex-row flex-wrap items-center gap-2">
                <View className={`h-2 w-2 rounded-full ${sync.result === "complete" ? "bg-emerald-500" : "bg-amber-500"}`} />
                <Text className="text-[12px] font-bold text-slate-700">
                  Last sync run · {sync.result === "complete" ? "Finished" : "Stopped"}
                </Text>
              </View>
              <Text className="mt-1.5 text-[11px] leading-5 text-slate-500">
                {sync.syncedCount} synced · {sync.failedCount} failed · {sync.manualReviewCount} need review · {sync.uncertainCount} uncertain
              </Text>
              {sync.result === "stopped" ? (
                <Text className="mt-2 text-[11px] leading-5 text-amber-800">
                  {sync.lastLocalId ? `${getOfflineLocalReference(sync.lastLocalId)} · ` : ""}
                  {syncStopMessage(sync.reason, sync.detail)}
                </Text>
              ) : null}
            </View>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}
