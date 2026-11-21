import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Building2, Check, CircleAlert, FileText } from "lucide-react-native";

import { PageError } from "@/components/feedback/PageError";
import { PageLoader } from "@/components/feedback/PageLoader";
import { ScreenHeader } from "@/components/ScreenHeader";
import { useSaleOrderSyncRowsQuery } from "@/hooks/queries/transactionSyncQueries";
import { getOfflineLocalReference } from "@/offline/vouchers/offlineSaleOrderRead.service";
import type { SaleOrderSyncRow } from "@/offline/vouchers/offlineVoucherRepository";
import { issueFieldsDescription, type CorrectionIssueSnapshot } from "@/offline/vouchers/saleOrderCorrectionIssues.service";
import { useAppSelector } from "@/store/hooks";
import { getSaleOrderMasterMode } from "@/utils/saleOrderMasterMode";

const statusLabels = {
  pending: "Pending",
  synced: "Synced",
  uncertain: "Uncertain",
  failed: "Failed",
  manual_review: "Manual Review",
  cancelled: "Cancelled",
};

type SyncFilter = "all" | "pending" | "uncertain" | "attention" | "synced";

function matchesFilter(order: SaleOrderSyncRow, filter: SyncFilter): boolean {
  if (filter === "all") return true;
  if (filter === "attention") return order.status === "failed" || order.status === "manual_review";
  return order.status === filter;
}

function formatVoucherDate(date: string): string {
  // Noon avoids shifting a date-only voucher across time zones.
  const value = new Date(`${date.slice(0, 10)}T12:00:00`);
  return Number.isNaN(value.getTime()) ? date.slice(0, 10) :
    value.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function statusBadgeColors(status: SaleOrderSyncRow["status"]) {
  if (status === "synced") return { background: "bg-emerald-50", text: "text-emerald-700" };
  if (status === "pending") return { background: "bg-amber-50", text: "text-amber-700" };
  if (status === "uncertain") return { background: "bg-[#eef3f8]", text: "text-[#134074]" };
  if (status === "failed" || status === "manual_review") {
    return { background: "bg-rose-50", text: "text-rose-700" };
  }
  return { background: "bg-slate-100", text: "text-slate-600" };
}

function SyncOrderRow({ order, shaded, onDetailsPress }: {
  order: SaleOrderSyncRow & { issueSnapshot: CorrectionIssueSnapshot | null };
  shaded: boolean; onDetailsPress: (order: SaleOrderSyncRow) => void;
}) {
  const badgeColors = statusBadgeColors(order.status);
  const failed = order.status === "failed";
  const canOpenDetails = failed || order.status === "manual_review";
  const content = (
    <>
      <View className="flex-row items-start justify-between gap-3">
        <Text className="min-w-0 flex-1 text-[16px] font-bold text-[#17203a]">
          {order.voucherNumber ?? "Number Pending"}
        </Text>
        <View className={`flex-row items-center rounded-full px-2.5 py-1 ${badgeColors.background}`}>
          {order.status === "synced" ? <Check color="#16803d" size={13} /> : null}
          <Text className={`${order.status === "synced" ? "ml-1" : ""} text-[11px] font-bold ${badgeColors.text}`}>
            {statusLabels[order.status]}
          </Text>
        </View>
      </View>
      <View className="mt-3 flex-row flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Text className="min-w-0 shrink text-[12px] text-slate-500">
          {formatVoucherDate(order.voucherDate)} · {getOfflineLocalReference(order.localId)}
        </Text>
        <Text className="text-[15px] font-bold text-[#17203a]">
          ₹{Number(order.amount).toFixed(2)}
        </Text>
      </View>
      {failed && order.issueSnapshot?.issues.length ? (
        <View className="mt-3 rounded-xl bg-amber-50 px-3 py-2.5">
          <Text className="text-[12px] font-bold text-amber-900">
            {order.issueSnapshot.issues.length} {order.issueSnapshot.issues.length === 1 ? "issue" : "issues"} need attention
          </Text>
          <Text numberOfLines={2} className="mt-0.5 text-[11px] leading-4 text-amber-800">
            Check {issueFieldsDescription(order.issueSnapshot.issues)}. Other selections may also need checking.
          </Text>
          {order.issueSnapshot.stale ? <Text className="mt-1 text-[10px] text-amber-800">May be outdated · View issues to check again</Text> : null}
          <Text className="mt-1 text-[11px] font-bold text-[#134074]">View issues →</Text>
        </View>
      ) : order.reason ? (
        <View className="mt-3 flex-row items-start gap-2">
          <CircleAlert color="#b45309" size={15} />
          <Text className="min-w-0 flex-1 text-[12px] leading-5 text-amber-900">
            {order.reason}
          </Text>
        </View>
      ) : null}
      {order.status === "manual_review" ? (
        <Text className="mt-2 text-[11px] font-bold text-[#134074]">View details →</Text>
      ) : null}
    </>
  );
  if (canOpenDetails) {
    return (
      <Pressable accessibilityRole="button"
        accessibilityLabel={failed ? "View sale order issues" : "View Manual Review sale order details"}
        onPress={() => onDetailsPress(order)}
        className={`border-b border-[#E3EAF2] px-3 py-4 ${shaded ? "bg-[#F7F9FC]" : "bg-white"}`}>
        {content}
      </Pressable>
    );
  }
  return <View className={`border-b border-[#E3EAF2] px-3 py-4 ${shaded ? "bg-[#F7F9FC]" : "bg-white"}`}>{content}</View>;
}

export default function SaleOrderSyncScreen() {
  const [filter, setFilter] = useState<SyncFilter>("all");
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const userId = useAppSelector((state) => state.auth.user?._id ?? "");
  const isAuthenticated = useAppSelector((state) => state.auth.isAuthenticated);
  const isOfflineSession = useAppSelector((state) => state.auth.isOfflineSession);
  const company = useAppSelector((state) => state.company.selectedCompany);
  const isCompanyLoading = useAppSelector((state) => state.company.isLoading);
  const appMode = useAppSelector((state) => state.appMode);
  const companyId = company?._id ?? "";
  const mode = getSaleOrderMasterMode(appMode, userId, companyId, isOfflineSession);
  const ready = isAuthenticated && mode !== "unavailable" && !isCompanyLoading;
  const orders = useSaleOrderSyncRowsQuery(userId, companyId, ready);
  const allOrders = orders.data ?? [];
  const visibleOrders = allOrders.filter((order) => matchesFilter(order, filter));
  const filters: { key: SyncFilter; label: string; count: number }[] = [
    { key: "all", label: "All", count: allOrders.length },
    { key: "pending", label: "Pending", count: allOrders.filter((order) => order.status === "pending").length },
    { key: "uncertain", label: "Uncertain", count: allOrders.filter((order) => order.status === "uncertain").length },
    { key: "attention", label: "Attention", count: allOrders.filter((order) => matchesFilter(order, "attention")).length },
    { key: "synced", label: "Synced", count: allOrders.filter((order) => order.status === "synced").length },
  ];
  const openDetails = (order: SaleOrderSyncRow) => {
    if (order.status !== "failed" && order.status !== "manual_review") return;
    router.push({ pathname: "/sale-order-detail", params: { id: order.localId, local: "1" } });
  };

  return (
    <View className="flex-1 bg-white">
      <ScreenHeader title="Sales Order Sync" />
      {!isAuthenticated || !userId ? (
        <View className="px-5 pt-5">
          <Text className="text-slate-500">Sign in to view local Sales Orders.</Text>
        </View>
      ) : isCompanyLoading ? (
        <PageLoader message="Loading company..." />
      ) : !companyId ? (
        <View className="px-5 pt-5">
          <Text className="text-slate-500">Select a company to view local Sales Orders.</Text>
        </View>
      ) : !ready || orders.isLoading ? (
        <PageLoader message="Loading local Sales Orders..." />
      ) : orders.isError ? (
        <PageError
          title="Could not load Sales Orders"
          description="Could not read saved Sales Orders for this company."
          onRetry={() => void orders.refetch()}
        />
      ) : (
        <View className="flex-1 border-t border-[#E3EAF2]">
          <View className="flex-row items-center gap-2 px-5 pt-[18px]">
            <Building2 color="#64748b" size={17} />
            <Text className="min-w-0 flex-1 text-[13px] text-slate-600" numberOfLines={2}>
              {company?.name} · {allOrders.length} local {allOrders.length === 1 ? "order" : "orders"}
            </Text>
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            className="mt-5 flex-grow-0"
            contentContainerStyle={{ gap: 8, paddingLeft: 20, paddingRight: 20 }}
          >
            {filters.map((option) => (
              <Pressable
                key={option.key}
                accessibilityRole="button"
                accessibilityState={{ selected: filter === option.key }}
                onPress={() => setFilter(option.key)}
                className={`rounded-full px-3 py-2 ${filter === option.key ? "bg-[#134074]" : "bg-[#F1F5F9]"}`}
              >
                <Text className={`text-[12px] font-semibold ${filter === option.key ? "text-white" : "text-slate-700"}`}>
                  {option.label} {option.count}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          <ScrollView
            className="mt-5 flex-1 px-5"
            contentContainerStyle={{ paddingBottom: insets.bottom + 36 }}
            showsVerticalScrollIndicator={false}
          >
            {visibleOrders.length === 0 ? (
              <View className="items-center border-t border-[#E3EAF2] px-5 py-10">
                <View className="h-12 w-12 items-center justify-center rounded-xl bg-[#EDF3F8]">
                  <FileText color="#134074" size={23} />
                </View>
                <Text className="mt-3 text-[15px] font-bold text-[#17203a]">
                  {allOrders.length === 0 ? "No local Sales Orders" : "No orders in this status"}
                </Text>
                <Text className="mt-1 text-center text-[12px] leading-5 text-slate-500">
                  {allOrders.length === 0
                    ? "Orders saved on this device for the selected company will appear here."
                    : "Choose another status to view saved orders."}
                </Text>
              </View>
            ) : (
              <View className="border-t border-[#E3EAF2]">
                {visibleOrders.map((order, index) => (
                  <SyncOrderRow key={order.localId} order={order} shaded={index % 2 === 1} onDetailsPress={openDetails} />
                ))}
              </View>
            )}
          </ScrollView>
        </View>
      )}
    </View>
  );
}
