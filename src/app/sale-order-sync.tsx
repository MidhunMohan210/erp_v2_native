import { ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Building2, CalendarDays, CircleAlert, FileText, Hash } from "lucide-react-native";

import { PageError } from "@/components/feedback/PageError";
import { PageLoader } from "@/components/feedback/PageLoader";
import { ScreenHeader } from "@/components/ScreenHeader";
import { useSaleOrderSyncRowsQuery } from "@/hooks/queries/transactionSyncQueries";
import { getOfflineLocalReference } from "@/offline/vouchers/offlineSaleOrderRead.service";
import type { SaleOrderSyncRow } from "@/offline/vouchers/offlineVoucherRepository";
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

function statusBadgeColors(status: SaleOrderSyncRow["status"]) {
  if (status === "synced") return { background: "bg-emerald-50", text: "text-emerald-700" };
  if (status === "pending") return { background: "bg-amber-50", text: "text-amber-700" };
  if (status === "uncertain") return { background: "bg-[#eef3f8]", text: "text-[#134074]" };
  if (status === "failed" || status === "manual_review") {
    return { background: "bg-rose-50", text: "text-rose-700" };
  }
  return { background: "bg-slate-100", text: "text-slate-600" };
}

function SyncOrderCard({ order }: { order: SaleOrderSyncRow }) {
  const badgeColors = statusBadgeColors(order.status);
  return (
    <View className="mb-3 rounded-[22px] border border-slate-200 bg-white p-4 shadow-sm">
      <View className="flex-row items-start">
        <View className="h-11 w-11 items-center justify-center rounded-2xl bg-[#eef3f8]">
          <FileText color="#134074" size={21} />
        </View>
        <View className="ml-3 flex-1">
          <Text className="text-[15px] font-bold text-slate-900">
            {getOfflineLocalReference(order.localId)}
          </Text>
          <Text className="mt-0.5 text-[11px] text-slate-500">Sales Order</Text>
        </View>
        <View className={`rounded-full px-3 py-1.5 ${badgeColors.background}`}>
          <Text className={`text-[11px] font-bold ${badgeColors.text}`}>
            {statusLabels[order.status]}
          </Text>
        </View>
      </View>

      <View className="my-4 h-px bg-slate-100" />
      <View className="flex-row justify-between">
        <View className="flex-1">
          <View className="flex-row items-center">
            <CalendarDays color="#94a3b8" size={15} />
            <Text className="ml-1.5 text-[11px] font-semibold text-slate-500">DATE</Text>
          </View>
          <Text className="mt-1.5 text-[13px] font-semibold text-slate-800">
            {order.voucherDate.slice(0, 10)}
          </Text>
        </View>
        <View className="items-end">
          <Text className="text-[11px] font-semibold text-slate-500">AMOUNT</Text>
          <Text className="mt-1.5 text-[16px] font-bold text-slate-900">
            ₹{Number(order.amount).toFixed(2)}
          </Text>
        </View>
      </View>

      {order.voucherNumber ? (
        <View className="mt-4 flex-row items-center rounded-xl bg-emerald-50 px-3 py-2.5">
          <Hash color="#16803d" size={17} />
          <Text className="ml-2 flex-1 text-[12px] font-semibold text-emerald-800">
            Official voucher number: {order.voucherNumber}
          </Text>
        </View>
      ) : null}
      {order.reason ? (
        <View className="mt-4 flex-row items-start rounded-xl bg-amber-50 px-3 py-3">
          <CircleAlert color="#b45309" size={17} />
          <Text className="ml-2 flex-1 text-[12px] leading-5 text-amber-900">
            {order.reason}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export default function SaleOrderSyncScreen() {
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

  return (
    <View className="flex-1 bg-slate-50">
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
        <ScrollView
          className="flex-1 px-6"
          contentContainerStyle={{ paddingTop: 20, paddingBottom: insets.bottom + 40 }}
          showsVerticalScrollIndicator={false}
        >
          <View className="flex-row items-center gap-3 rounded-[22px] border border-slate-200 bg-white p-4 shadow-sm">
            <View className="h-11 w-11 items-center justify-center rounded-2xl bg-[#eef3f8]">
              <Building2 color="#134074" size={21} />
            </View>
            <View className="flex-1">
              <Text className="text-[10px] font-bold tracking-[1.5px] text-slate-400">ACTIVE COMPANY</Text>
              <Text className="mt-0.5 text-base font-bold text-slate-900">{company?.name}</Text>
            </View>
          </View>
          <View className="mb-3 mt-6 flex-row items-end justify-between">
            <View>
              <Text className="text-[18px] font-bold text-slate-900">Sales Orders</Text>
              <Text className="mt-1 text-[13px] text-slate-500">
                Saved locally on this device
              </Text>
            </View>
            <View className="rounded-full bg-[#eef3f8] px-3 py-1.5">
              <Text className="text-[12px] font-bold text-[#134074]">
                {orders.data?.length ?? 0} total
              </Text>
            </View>
          </View>
          {orders.data?.length === 0 ? (
            <View className="items-center rounded-[22px] border border-slate-200 bg-white px-6 py-10 shadow-sm">
              <View className="h-14 w-14 items-center justify-center rounded-2xl bg-[#eef3f8]">
                <FileText color="#134074" size={26} />
              </View>
              <Text className="mt-4 text-[16px] font-bold text-slate-900">No local Sales Orders</Text>
              <Text className="mt-2 text-center text-[13px] leading-5 text-slate-500">
                Orders saved on this device for the selected company will appear here.
              </Text>
            </View>
          ) : orders.data?.map((order) => (
            <SyncOrderCard key={order.localId} order={order} />
          ))}
        </ScrollView>
      )}
    </View>
  );
}
