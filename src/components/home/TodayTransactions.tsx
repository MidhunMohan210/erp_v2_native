import { useRouter } from "expo-router";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import {
  ClipboardList,
  FileText,
  ReceiptText,
  ShoppingBag,
  Truck,
} from "lucide-react-native";

import { useOfflineSaleOrderListQuery } from "@/hooks/queries/offlineSaleOrderQueries";
import { useTodayTransactionsQuery } from "@/hooks/queries/voucherQueries";
import { useAppSelector } from "@/store/hooks";
import type { VoucherListItem, VoucherType } from "@/types/voucher";
import { getTimelineVoucherLabel, getTodayDateString, getVoucherTypeLabel } from "@/utils/voucher";
import { getSaleOrderMasterMode } from "@/utils/saleOrderMasterMode";

function formatAmount(amount?: number): string {
  return Number(amount ?? 0).toFixed(2);
}

function getTransactionTypeLabel(
  voucherType: string,
  saleType?: VoucherListItem["sale_type"],
): string {
  if (voucherType === "sale" && saleType === "van_sale") {
    return getTimelineVoucherLabel(voucherType, saleType);
  }
  if (
    voucherType === "saleOrder" ||
    voucherType === "receipt" ||
    voucherType === "sale"
  ) {
    return getVoucherTypeLabel(voucherType as VoucherType);
  }

  return "Transaction";
}

function TransactionIcon({ transaction }: { transaction: VoucherListItem }) {
  const voucherType = transaction.voucher_type.toLowerCase();
  const iconProps = { color: "#134074", size: 19, strokeWidth: 2.3 };

  if (voucherType === "sale" && transaction.sale_type === "van_sale") {
    return <Truck {...iconProps} />;
  }
  if (voucherType === "sale") return <ShoppingBag {...iconProps} />;
  if (voucherType === "receipt") return <ReceiptText {...iconProps} />;
  if (voucherType === "saleorder" || voucherType === "sale_order") {
    return <ClipboardList {...iconProps} />;
  }

  return <FileText {...iconProps} />;
}

type TransactionRowProps = {
  transaction: VoucherListItem;
  onPress: () => void;
};

function TransactionRow({ transaction, onPress }: TransactionRowProps) {
  const voucherTypeLabel = getTransactionTypeLabel(
    transaction.voucher_type,
    transaction.sale_type,
  );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${voucherTypeLabel} ${
        transaction.voucher_number || "details"
      }`}
      onPress={onPress}
      className="flex-row items-center rounded-2xl bg-white px-4 py-3.5"
    >
      <View className="h-10 w-10 items-center justify-center rounded-xl bg-[#EAF2F8]">
        <TransactionIcon transaction={transaction} />
      </View>

      <View className="ml-3 min-w-0 flex-1">
        <Text className="text-[13px] font-semibold text-slate-800" numberOfLines={1}>
          {transaction.party_name || voucherTypeLabel}
        </Text>
        <Text className="mt-0.5 text-[10px] text-slate-400" numberOfLines={1}>
          {transaction.voucher_number || "Voucher"} · {voucherTypeLabel}
        </Text>
        {transaction.is_offline_local ? (
          <View className="mt-0.5 flex-row items-center">
            <Text className="text-[10px] font-semibold text-slate-500">
              {transaction.local_reference}{" · "}
            </Text>
            <Text className={`text-[10px] font-semibold ${transaction.status === "cancelled" ? "text-rose-700" : transaction.status === "Synced" ? "text-emerald-700" : "text-amber-700"}`}>
              {transaction.status === "cancelled" ? "Cancelled" : transaction.status}
            </Text>
          </View>
        ) : null}
      </View>

      <Text className="ml-3 text-[13px] font-bold text-slate-800">
        ₹{formatAmount(transaction.amount)}
      </Text>
    </Pressable>
  );
}

export function TodayTransactions() {
  const router = useRouter();
  const selectedCompany = useAppSelector(
    (state) => state.company.selectedCompany,
  );
  const companyId = selectedCompany?._id ?? "";
  const userId = useAppSelector((state) => state.auth.user?._id ?? "");
  const isOfflineSession = useAppSelector((state) => state.auth.isOfflineSession);
  const appMode = useAppSelector((state) => state.appMode);
  const masterMode = getSaleOrderMasterMode(
    appMode, userId, companyId, isOfflineSession,
  );
  const isOffline = masterMode === "offline";
  const today = getTodayDateString();
  const onlineQuery = useTodayTransactionsQuery(companyId, masterMode === "online");
  const offlineQuery = useOfflineSaleOrderListQuery(userId, companyId, today, isOffline);
  const transactionsQuery = isOffline ? offlineQuery : onlineQuery;
  const transactions = masterMode === "unavailable"
    ? []
    : transactionsQuery.data?.pages.flatMap((page) => page.vouchers) ?? [];

  const openTransaction = (transaction: VoucherListItem) => {
    if (transaction.voucher_type === "saleOrder") {
      router.push({
        pathname: "/sale-order-detail",
        params: transaction.is_offline_local
          ? { id: transaction._id, local: "1" }
          : { id: transaction._id },
      });
      return;
    }

    if (transaction.voucher_type === "sale") {
      router.push({
        pathname: "/sale-detail",
        params: { id: transaction._id },
      });
      return;
    }

    if (transaction.voucher_type === "receipt") {
      router.push({
        pathname: "/receipt-detail",
        params: { id: transaction._id },
      });
    }
  };

  const handleLoadMore = () => {
    if (masterMode !== "unavailable" &&
        transactionsQuery.hasNextPage && !transactionsQuery.isFetchingNextPage) {
      transactionsQuery.fetchNextPage();
    }
  };

  return (
    <View className="mx-5 mt-4 flex-1" style={{ minHeight: 0 }}>
      <View className="flex-row items-center justify-between mx-3">
        <Text className="text-[16px] font-bold text-slate-700 ">
          Today&apos;s Transactions
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="View all transactions"
          onPress={() =>
            router.push({
              pathname: "/daybook",
              params: { dateRange: "today" },
            })
          }
        >
          <Text className="text-[12px] font-semibold text-[#134074]">View all</Text>
        </Pressable>
      </View>

      <ScrollView
        scrollEnabled
        showsVerticalScrollIndicator={false}
        className="mt-3"
        style={{ flex: 1 }}
        refreshControl={
          <RefreshControl
            refreshing={
              transactionsQuery.isRefetching &&
              !transactionsQuery.isFetchingNextPage
            }
            onRefresh={() => {
              if (masterMode !== "unavailable") void transactionsQuery.refetch();
            }}
            tintColor="#134074"
            colors={["#134074"]}
          />
        }
        contentContainerStyle={{
          gap: 12,
          paddingBottom: 130,
          flexGrow: transactions.length === 0 ? 1 : undefined,
        }}
        onMomentumScrollEnd={(event) => {
          const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
          const distanceFromBottom =
            contentSize.height - layoutMeasurement.height - contentOffset.y;

          if (distanceFromBottom < 40) {
            handleLoadMore();
          }
        }}
      >
        {transactionsQuery.isLoading ? (
          <View className="items-center py-5">
            <ActivityIndicator color="#134074" />
          </View>
        ) : isOffline && transactionsQuery.isError ? (
          <View className="flex-1 items-center justify-center px-6">
            <Text className="text-center text-[12px] text-slate-500">
              Could not read saved transactions.
            </Text>
            <Pressable onPress={() => void transactionsQuery.refetch()} className="mt-3 px-4 py-2">
              <Text className="text-[12px] font-semibold text-[#134074]">Try again</Text>
            </Pressable>
          </View>
        ) : transactions.length > 0 ? (
          transactions.map((transaction) => (
            <TransactionRow
              key={transaction._id}
              transaction={transaction}
              onPress={() => openTransaction(transaction)}
            />
          ))
        ) : (
          <View className="flex-1 items-center justify-center px-6">
            <View className="h-10 w-10 items-center justify-center rounded-full bg-[#EAF2F8]">
              <FileText color="#134074" size={14} />
            </View>
            <Text className="mt-4 text-[14px] font-bold text-slate-700">
              No transactions today
            </Text>
            <Text className="mt-1 text-center text-[12px] text-slate-400">
              Transactions created today will appear here.
            </Text>
          </View>
        )}

        {transactionsQuery.isFetchingNextPage ? (
          <View className="items-center py-3">
            <ActivityIndicator color="#134074" />
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}
