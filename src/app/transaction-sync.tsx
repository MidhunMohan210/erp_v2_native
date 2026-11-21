import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import Svg, { Circle as SvgCircle } from "react-native-svg";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ArrowRight, Building2, CheckCircle2, CircleAlert, Clock3,
  ListChecks, LogIn, RefreshCw, ScrollText, ShieldAlert,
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
import { store } from "@/store";
import { useAppSelector } from "@/store/hooks";
import { getSaleOrderMasterMode } from "@/utils/saleOrderMasterMode";

type SyncStatusItemProps = {
  label: string;
  count: number;
  icon: ReactNode;
  last?: boolean;
};

function SyncStatusItem({ label, count, icon, last = false }: SyncStatusItemProps) {
  return (
    <View
      accessibilityLabel={`${count} ${label}`}
      className={`min-w-[86px] flex-1 items-center px-2 py-2 ${last ? "" : "border-r border-[#E3EAF2]"}`}
    >
      {icon}
      <Text className="mt-2 text-center text-[11px] font-medium text-slate-500">{label}</Text>
      <Text className="mt-1 text-[23px] font-extrabold text-[#17203a]">{count}</Text>
    </View>
  );
}

// The ring circumference lets strokeDashoffset show the completed percentage.
const progressCircleLength = 2 * Math.PI * 14;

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
  if (reason === "production_disabled") {
    return "Offline Sale Order sync is unavailable. Your saved orders are preserved; try again later.";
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
  const unsuccessfulCount = sync.failedCount + sync.manualReviewCount + sync.uncertainCount;
  const pendingCount = summary.data?.pending ?? 0;
  const syncedCount = summary.data?.synced ?? 0;
  const uncertainCount = summary.data?.uncertain ?? 0;
  const attentionCount = summary.data?.needsAttention ?? 0;
  const hasEligibleWork = pendingCount + uncertainCount > 0;
  const canSync = __DEV__ && hasEligibleWork && onlineContext &&
    access.isSuccess && !access.isFetching && !isRunning;
  const processedCount = sync.syncedCount + unsuccessfulCount;
  const progressPercent = sync.totalCount > 0
    ? Math.min(100, Math.round((processedCount / sync.totalCount) * 100)) : 0;
  const lastSyncParts = [`${sync.syncedCount} synced`];
  if (sync.failedCount > 0) lastSyncParts.push(`${sync.failedCount} failed`);
  if (sync.manualReviewCount > 0) lastSyncParts.push(`${sync.manualReviewCount} need review`);
  if (sync.uncertainCount > 0) lastSyncParts.push(`${sync.uncertainCount} uncertain`);

  const handleSyncAll = async () => {
    if (!canSync) return;
    const runGeneration = getCurrentAuthGeneration();
    const result = await runTransactionSyncAll(userId, companyId);
    if (result.reason === "access_changed" && !sync.isRunning) {
      // The API interceptor clears auth for HTTP 401. A still-authenticated
      // user instead needs to resolve access to the selected company.
      const currentAuth = store.getState().auth;
      if (!currentAuth.isAuthenticated) {
        toast.error("Session expired. Please sign in again.");
      } else if (currentAuth.user?._id === userId &&
                 getCurrentAuthGeneration() === runGeneration) {
        toast.error("Online company access is no longer available.");
      }
    }
  };

  return (
    <View className="flex-1 bg-white">
      <ScreenHeader title="Transaction Sync" />
      {!isAuthenticated || !userId ? (
        <View className="flex-1 justify-center bg-[#F5F7FB] px-5 pb-16">
          <View className="rounded-[24px] border border-[#E3EAF2] bg-white px-6 py-7 shadow-sm">
            <View className="h-14 w-14 items-center justify-center rounded-2xl bg-[#EDF3F8]">
              <ShieldAlert color="#134074" size={27} strokeWidth={1.9} />
            </View>
            <Text className="mt-5 text-[21px] font-extrabold text-[#17203a]">
              Session expired
            </Text>
            <Text className="mt-2 text-[14px] leading-6 text-slate-600">
              Sign in again to resume synchronization.
            </Text>
            <View className="mt-5 flex-row items-start rounded-2xl bg-[#F1F6FA] px-4 py-3">
              <CheckCircle2 color="#134074" size={18} strokeWidth={2} />
              <Text className="ml-2 flex-1 text-[12px] leading-5 text-slate-600">
                Your saved offline orders remain on this device.
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Go to Login"
              onPress={() => router.replace("/(auth)/login")}
              className="mt-6 min-h-12 flex-row items-center justify-center rounded-2xl bg-[#134074] px-5 py-3 active:opacity-90"
            >
              <LogIn color="#ffffff" size={18} strokeWidth={2.1} />
              <Text className="ml-2 text-[14px] font-bold text-white">Go to Login</Text>
            </Pressable>
          </View>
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
          className="flex-1 border-t border-[#E3EAF2] px-5"
          contentContainerStyle={{ paddingTop: 18, paddingBottom: insets.bottom + 36 }}
          showsVerticalScrollIndicator={false}
        >
          <View className="flex-row items-center gap-3 py-1">
            <View className="h-10 w-10 items-center justify-center rounded-xl bg-[#EDF3F8]">
              <Building2 color="#134074" size={20} />
            </View>
            <Text className="min-w-0 flex-1 text-[16px] font-bold text-[#17203a]" numberOfLines={2}>
              {company?.name}
            </Text>
          </View>

          <View className="mt-6">
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, alignItems: "center" }}>
              <SyncStatusItem label="Pending" count={pendingCount}
                icon={<View className="h-9 w-9 items-center justify-center rounded-full bg-amber-50"><Clock3 color="#b45309" size={19} /></View>} />
              <SyncStatusItem label="Synced" count={syncedCount}
                icon={<View className="h-9 w-9 items-center justify-center rounded-full bg-emerald-50"><CheckCircle2 color="#16803d" size={19} /></View>} />
              <SyncStatusItem label="Uncertain" count={uncertainCount}
                icon={<View className="h-9 w-9 items-center justify-center rounded-full bg-[#EDF3F8]"><CircleAlert color="#134074" size={19} /></View>} />
              <SyncStatusItem label="Attention" count={attentionCount} last
                icon={<View className="h-9 w-9 items-center justify-center rounded-full bg-rose-50"><ShieldAlert color="#be123c" size={19} /></View>} />
            </ScrollView>
          </View>

          <View className="mt-7">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={isRunning ? `Syncing ${progressPercent} percent` : "Sync all pending transactions"}
              accessibilityState={{ disabled: !canSync, busy: isRunning }}
              disabled={!canSync}
              onPress={() => void handleSyncAll()}
              className={`min-h-[60px] items-center justify-center rounded-[16px] px-4 py-3 ${canSync || isRunning ? "bg-[#134074]" : "bg-[#134074] opacity-50"}`}
            >
              {isRunning ? (
                <View className="flex-row items-center justify-center">
                  <Svg width={36} height={36} viewBox="0 0 36 36">
                    <SvgCircle cx={18} cy={18} r={14} fill="none" stroke="#ffffff"
                      strokeOpacity={0.3} strokeWidth={3} />
                    <SvgCircle cx={18} cy={18} r={14} fill="none" stroke="#ffffff"
                      strokeWidth={3} strokeLinecap="round"
                      strokeDasharray={`${progressCircleLength} ${progressCircleLength}`}
                      strokeDashoffset={progressCircleLength * (1 - progressPercent / 100)}
                      transform="rotate(-90 18 18)" />
                  </Svg>
                  <Text className="ml-3 text-[15px] font-bold text-white">Syncing {progressPercent}%</Text>
                </View>
              ) : (
                <View className="flex-row items-center justify-center">
                  <ListChecks color="#ffffff" size={20} />
                  <Text className="ml-2 text-[15px] font-bold text-white">Sync All</Text>
                </View>
              )}
            </Pressable>
            {isRunning ? (
              <View className="mt-2 px-1">
                {sync.currentLocalId ? (
                  <Text className="text-[12px] text-slate-600">
                    {sync.phase === "verifying" ? "Verifying" : "Uploading"} {getOfflineLocalReference(sync.currentLocalId)}
                  </Text>
                ) : null}
                <Text className="mt-1 text-[11px] text-slate-500">
                  {processedCount} of {sync.totalCount} checked · {sync.syncedCount} synced
                </Text>
              </View>
            ) : !hasEligibleWork && attentionCount > 0 ? (
              <Text className="mt-2 text-center text-[12px] text-slate-500">
                Review the orders needing attention before they can sync.
              </Text>
            ) : hasEligibleWork && !__DEV__ ? (
              <Text className="mt-2 text-center text-[12px] text-slate-500">Sync is not available in this build.</Text>
            ) : hasEligibleWork && !onlineContext ? (
              <Text className="mt-2 text-center text-[12px] text-slate-500">Switch to Online mode to sync transactions.</Text>
            ) : hasEligibleWork && access.isError ? (
              <Text className="mt-2 text-center text-[12px] text-rose-700">Confirmed company access is required to sync.</Text>
            ) : null}
          </View>

          <Text className="mb-3 mt-10 text-[18px] font-bold text-[#17203a]">Transactions</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="View Sales Order sync status"
            onPress={() => router.push("/sale-order-sync")}
            className="min-h-[78px] flex-row items-center border-y border-[#E3EAF2] py-3"
          >
            <View className="h-11 w-11 items-center justify-center rounded-xl bg-[#EDF3F8]">
              <ScrollText color="#134074" size={21} />
            </View>
            <View className="ml-4 min-w-0 flex-1">
              <Text className="text-[15px] font-bold text-[#17203a]">Sales Orders</Text>
              <Text className="mt-0.5 text-[12px] text-slate-500">
                {summary.data?.saleOrderCount ?? 0} saved on this device
              </Text>
            </View>
            <ArrowRight color="#134074" size={20} />
          </Pressable>
          {summary.data?.saleOrderCount === 0 ? (
            <Text className="mt-3 px-1 text-[12px] text-slate-500">
              Local Sales Orders for this company will appear here.
            </Text>
          ) : null}

          {syncContextMatches && sync.result ? (
            <View className="mt-4 px-1">
              <View className="flex-row items-start gap-3">
                <RefreshCw color="#64748b" size={17} />
                <View className="h-5 w-px bg-[#D8DFE8]" />
                <Text className="min-w-0 flex-1 text-[11px] leading-5 text-slate-500">
                  Last sync · {lastSyncParts.join(" · ")}
                </Text>
              </View>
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
