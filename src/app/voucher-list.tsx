import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PageError } from "@/components/feedback/PageError";
import { ScreenHeader } from "@/components/ScreenHeader";
import { Field, PrimaryButton, SectionCard } from "@/components/vouchers/VoucherUi";
import { useVoucherListQuery } from "@/hooks/queries/voucherQueries";
import { useOfflineSaleOrderListQuery } from "@/hooks/queries/offlineSaleOrderQueries";
import { useAppSelector } from "@/store/hooks";
import { getSaleOrderMasterMode } from "@/utils/saleOrderMasterMode";
import type { SaleMode, VoucherSeriesType, VoucherType } from "@/types/voucher";
import { getTodayDateString, getVoucherTypeLabel } from "@/utils/voucher";

export default function VoucherListScreen() {
  const params = useLocalSearchParams<{ voucherType?: VoucherSeriesType }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const selectedCompany = useAppSelector((state) => state.company.selectedCompany);
  const isCompanyLoading = useAppSelector((state) => state.company.isLoading);
  const userId = useAppSelector((state) => state.auth.user?._id ?? "");
  const isOfflineSession = useAppSelector((state) => state.auth.isOfflineSession);
  const appMode = useAppSelector((state) => state.appMode);
  const masterMode = getSaleOrderMasterMode(appMode, userId, selectedCompany?._id ?? "", isOfflineSession);
  const isOffline = masterMode === "offline";

  const listVoucherType = params.voucherType === "vanSale"
    ? "vanSale"
    : params.voucherType === "sale"
      ? "sale"
      : params.voucherType === "receipt"
        ? "receipt"
        : "saleOrder";
  const voucherType = (listVoucherType === "vanSale" ? "sale" : listVoucherType) as VoucherType;
  const saleType: SaleMode | undefined = listVoucherType === "vanSale"
    ? "van_sale"
    : listVoucherType === "sale"
      ? "sale"
      : undefined;
  const voucherLabel = getVoucherTypeLabel(listVoucherType);
  const [date, setDate] = useState(getTodayDateString());

  const voucherQuery = useVoucherListQuery(
    selectedCompany?._id ?? "",
    voucherType,
    date,
    masterMode === "online" && Boolean(selectedCompany?._id),
    saleType,
  );
  const offlineQuery = useOfflineSaleOrderListQuery(
    userId, selectedCompany?._id ?? "", date,
    isOffline && voucherType === "saleOrder",
  );
  const vouchers = isOffline
    ? voucherType === "saleOrder" ? offlineQuery.data?.pages.flatMap((page) => page.vouchers) ?? [] : []
    : voucherQuery.data?.vouchers ?? [];
  const listError = isOffline ? offlineQuery.isError : voucherQuery.isError;
  const refreshList = () => {
    if (isOffline) {
      if (voucherType === "saleOrder") void offlineQuery.refetch();
    } else {
      void voucherQuery.refetch();
    }
  };

  return (
    <View className="flex-1 bg-white">
      <ScreenHeader
        title={`${voucherLabel} List`}
        menuItems={[
          {
            label: voucherType === "saleOrder" ? "Create sale order" : voucherType === "receipt" ? "Create receipt" : "Create sale",
            onPress: () =>
              router.push(
                voucherType === "saleOrder"
                  ? "/sale-order-create"
                  : voucherType === "receipt"
                    ? "/receipt-create"
                    : listVoucherType === "vanSale"
                      ? { pathname: "/sale-create", params: { saleMode: "van_sale" } }
                      : "/sale-create",
              ),
          },
        ]}
      />

      {isCompanyLoading ? (
        <View className="px-4 pt-4">
          <Text className="text-[14px] text-slate-500">Loading company...</Text>
        </View>
      ) : !selectedCompany?._id ? (
        <View className="px-4 pt-4">
          <SectionCard title="No company selected">
            <Text className="text-[14px] text-slate-500">
              Select a company first to view vouchers.
            </Text>
          </SectionCard>
        </View>
      ) : masterMode === "unavailable" ? (
        <View className="px-4 pt-4">
          <Text className="text-[14px] text-slate-500">Preparing voucher mode...</Text>
        </View>
      ) : listError ? (
        <PageError
          title="Could not load vouchers"
          description={isOffline ? "Could not read saved vouchers. Try again." : "Please check the connection and try again."}
          onRetry={refreshList}
        />
      ) : (
        <ScrollView
          className="flex-1 px-4 pt-4"
          contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
        >
          <SectionCard
            title="Date Filter"
            description={isOffline ? "Show locally saved Sale Orders for this date." : "The backend list uses a day range. Enter a date in YYYY-MM-DD format."}
          >
            <Field
              label="Date"
              value={date}
              onChangeText={setDate}
              placeholder="YYYY-MM-DD"
            />
            <PrimaryButton
              label="Refresh List"
              secondary
              onPress={refreshList}
            />
          </SectionCard>

          {vouchers.length === 0 ? (
            <SectionCard
              title="No vouchers found"
              description={isOffline && voucherType !== "saleOrder"
                ? "Offline receipt listing is not available yet."
                : `No ${voucherLabel.toLowerCase()} entries were found for ${date}.`}
            />
          ) : (
            vouchers.map((item) => (
              <Pressable
                key={item._id}
                accessibilityRole={voucherType === "saleOrder" || voucherType === "sale" ? "button" : undefined}
                onPress={
                  voucherType === "saleOrder"
                    ? () =>
                        router.push({
                          pathname: "/sale-order-detail",
                          params: item.is_offline_local ? { id: item._id, local: "1" } : { id: item._id },
                        })
                    : voucherType === "sale"
                      ? () =>
                          router.push({ pathname: "/sale-detail", params: { id: item._id } })
                    : undefined
                }
              >
                <SectionCard
                  title={item.voucher_number || "Voucher"}
                  description={item.party_name || "No party name"}
                >
                  <Text className="text-[13px] text-slate-600">
                    Amount: {Number(item.amount || 0).toFixed(2)}
                  </Text>
                  <Text className="mt-1 text-[13px] text-slate-600">
                    Status: {item.is_offline_local && item.status === "cancelled" ? "Cancelled" : item.status || "N/A"}
                  </Text>
                  <Text className="mt-1 text-[13px] text-slate-600">
                    Date: {item.date ? String(item.date).slice(0, 10) : "--"}
                  </Text>
                  {item.local_reference ? (
                    <Text className="mt-1 text-[12px] font-semibold text-amber-700">
                      {item.local_reference}
                    </Text>
                  ) : null}
                </SectionCard>
              </Pressable>
            ))
          )}
          {isOffline && voucherType === "saleOrder" && offlineQuery.hasNextPage ? (
            <PrimaryButton
              label={offlineQuery.isFetchingNextPage ? "Loading..." : "Load More"}
              secondary
              onPress={() => void offlineQuery.fetchNextPage()}
            />
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}
