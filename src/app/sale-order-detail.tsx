import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import {
  Ban,
  Box,
  Calculator,
  ReceiptText,
  Pencil,
  RotateCcw,
  Printer,
  Truck,
  UserRound,
} from "lucide-react-native";
import { BottomSheetModal } from "@gorhom/bottom-sheet";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { useLocalSearchParams, useRouter } from "expo-router";
import { toast } from "sonner-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PageError } from "@/components/feedback/PageError";
import { PageLoader } from "@/components/feedback/PageLoader";
import { PrintFormatSheet } from "@/components/saleOrderPrint/PrintFormatSheet";
import { ScreenHeader } from "@/components/ScreenHeader";
import { VoucherCancellationSheet } from "@/components/vouchers/VoucherCancellationSheet";
import { SaleOrderIssuesCard } from "@/components/vouchers/SaleOrderIssuesCard";
import { TallyProtectionNotice } from "@/components/vouchers/TallyProtectionNotice";
import {
  VoucherDetailCard,
  VoucherDetailHero,
  VoucherDetailMetric,
  VoucherDetailRow,
  VoucherProductCard,
} from "@/components/vouchers/VoucherDetailUI";
import {
  saleOrderQueryKeys,
  useSaleOrderDetailQuery,
} from "@/hooks/queries/saleOrderQueries";
import { useOfflineSaleOrderDetailQuery } from "@/hooks/queries/offlineSaleOrderQueries";
import { invalidateTodayTransactions } from "@/hooks/queries/voucherQueries";
import { cancelUnattemptedOfflineSaleOrder } from "@/offline/vouchers/offlineVoucherRepository";
import { getOfflineSaleOrderSyncLabel } from "@/offline/vouchers/offlineSaleOrderRead.service";
import { markCorrectionIssueSnapshotStale, readCorrectionIssueSnapshot, verifySavedCorrectionIssues } from "@/offline/vouchers/saleOrderCorrectionIssues.service";
import {
  checkCorrectionBackendReachability,
  correctionReachabilityMessage,
} from "@/offline/vouchers/offlineSaleOrderCorrectionConnectivity.service";
import type { CancelOfflineSaleOrderInput } from "@/offline/vouchers/offlineVoucherRepository";
import { saleOrderService } from "@/services/saleOrder.service";
import { useAppSelector } from "@/store/hooks";
import { getSaleOrderMasterMode } from "@/utils/saleOrderMasterMode";
import type { SaleOrderPrintFormat } from "@/types/saleOrderPrint";
import {
  getBackendErrorMessage,
  getTallyModificationMessage,
  getTallyModificationState,
  isTallyAcceptedConflict,
} from "@/utils/tallyProtection";

function formatAmount(value?: number) {
  return `Rs. ${Number(value ?? 0).toFixed(2)}`;
}

function formatQuantity(value?: number) {
  return Number(value ?? 0).toString();
}

function formatPercent(value?: number) {
  return Number(value ?? 0).toString();
}

function formatDate(value?: string) {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--";
  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatEventTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Time unavailable";
  return date.toLocaleString("en-IN", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

function syncEventTitle(eventType: string): string {
  if (eventType === "server_rejection") return "Submission rejected";
  if (eventType === "correction_saved") return "Correction saved";
  if (eventType === "upload_uncertain") return "Upload needs verification";
  if (eventType === "access_failure") return "Access required";
  if (eventType === "system_failure") return "Sync unavailable";
  if (eventType === "reconciliation_matched") return "Server order found";
  if (eventType === "reconciliation_not_found") return "Server order not found";
  if (eventType === "reconciliation_conflict") return "Identity conflict";
  if (eventType === "reconciliation_unverifiable") return "Verification needs support";
  if (eventType === "sync_succeeded") return "Synchronization complete";
  return "Synchronization update";
}

function getCancellationErrorMessage(error: unknown): string {
  if (isAxiosError(error) && error.response?.data?.message) {
    return error.response.data.message;
  }

  return error instanceof Error
    ? error.message
    : "Failed to cancel sale order";
}

export default function SaleOrderDetailScreen() {
  const params = useLocalSearchParams<{ id?: string; local?: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const cancellationSheetRef = useRef<BottomSheetModal>(null);
  const offlineCancelInProgress = useRef(false);
  const correctionNavigationInProgress = useRef(false);
  const [isPrintFormatSheetVisible, setIsPrintFormatSheetVisible] =
    useState(false);
  const [isCheckingCorrectionReachability, setIsCheckingCorrectionReachability] =
    useState(false);
  const selectedCompany = useAppSelector(
    (state) => state.company.selectedCompany,
  );
  const isCompanyLoading = useAppSelector(
    (state) => state.company.isLoading,
  );
  const userId = useAppSelector((state) => state.auth.user?._id ?? "");
  const isOfflineSession = useAppSelector((state) => state.auth.isOfflineSession);
  const appMode = useAppSelector((state) => state.appMode);
  const masterMode = getSaleOrderMasterMode(appMode, userId, selectedCompany?._id ?? "", isOfflineSession);
  const isOffline = masterMode === "offline" || params.local === "1";
  const saleOrderQuery = useSaleOrderDetailQuery(
    params.id ?? "",
    selectedCompany?._id ?? "",
    masterMode === "online" && !isOffline && Boolean(params.id && selectedCompany?._id),
  );
  const saleOrderId = params.id ?? "";
  const companyId = selectedCompany?._id ?? "";
  const offlineQuery = useOfflineSaleOrderDetailQuery(
    userId, companyId, saleOrderId, isOffline && (masterMode === "offline" || masterMode === "online"),
    masterMode === "online",
  );
  const correctionIssuesQuery = useQuery({
    queryKey: ["sale-order-correction-issues", userId, companyId, saleOrderId,
      offlineQuery.data?.requestId, offlineQuery.data?.updatedAt],
    enabled: Boolean(userId && companyId && saleOrderId &&
      offlineQuery.data?.canCorrect),
    retry: false,
    queryFn: async () => {
      const detail = offlineQuery.data!;
      const previous = await readCorrectionIssueSnapshot(userId, companyId, saleOrderId, detail.requestId);
      if (masterMode !== "online") return { snapshot: previous, stale: true };
      try {
        const snapshot = await verifySavedCorrectionIssues(
          userId, companyId, saleOrderId, detail.requestId, detail.saleOrder,
        );
        await queryClient.invalidateQueries({ queryKey: ["transaction-sync", "sale-orders", userId, companyId] });
        return { snapshot, stale: false };
      } catch {
        // An incomplete or offline check cannot replace the last complete check.
        const snapshot = await markCorrectionIssueSnapshotStale(userId, companyId, saleOrderId, detail.requestId);
        await queryClient.invalidateQueries({ queryKey: ["transaction-sync", "sale-orders", userId, companyId] });
        return { snapshot: snapshot ?? previous, stale: true };
      }
    },
  });
  const cancelSaleOrderMutation = useMutation({
    mutationFn: () =>
      saleOrderService.cancelSaleOrder(saleOrderId, {
        cmp_id: companyId,
      }),
    onSuccess: async (data) => {
      const cancelledSaleOrder = data.data?.saleOrder;

      if (cancelledSaleOrder) {
        queryClient.setQueryData(
          saleOrderQueryKeys.detail(saleOrderId, companyId),
          cancelledSaleOrder,
        );
      }

      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: saleOrderQueryKeys.all,
        }),
        queryClient.invalidateQueries({
          queryKey: ["vouchers", companyId, "saleOrder"],
        }),
        queryClient.invalidateQueries({
          queryKey: ["daybook", companyId],
        }),
        invalidateTodayTransactions(queryClient, companyId),
      ]);

      cancellationSheetRef.current?.dismiss();
      toast.success(data.message || "Sale order cancelled");
    },
    onError: async (error) => {
      if (isTallyAcceptedConflict(error)) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: saleOrderQueryKeys.all }),
          queryClient.invalidateQueries({ queryKey: ["daybook", companyId] }),
        ]);
        await saleOrderQuery.refetch();
        cancellationSheetRef.current?.dismiss();
      }
      toast.error(getBackendErrorMessage(error, getCancellationErrorMessage(error)));
    },
  });
  const cancelOfflineSaleOrderMutation = useMutation({
    mutationFn: (input: CancelOfflineSaleOrderInput) =>
      cancelUnattemptedOfflineSaleOrder(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["offline-vouchers"],
        predicate: (query) => query.queryKey[2] === userId && query.queryKey[3] === companyId,
      });
      cancellationSheetRef.current?.dismiss();
      toast.success("Sale order cancelled");
    },
    onError: async (error) => {
      toast.error(getCancellationErrorMessage(error));
      // A failed claim may mean another local operation changed eligibility.
      const latest = await offlineQuery.refetch();
      if (!latest.data?.canCancel) cancellationSheetRef.current?.dismiss();
    },
  });

  if (isCompanyLoading) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Sale Order Details" />
        <PageLoader message="Loading company..." />
      </View>
    );
  }

  if (!params.id || !selectedCompany?._id) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Sale Order" />
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-[15px] font-bold text-slate-800">
            Sale order is not available
          </Text>
          <Text className="mt-2 text-center text-[12px] text-slate-500">
            Open the voucher again from Daybook or the sale-order list.
          </Text>
        </View>
      </View>
    );
  }

  if (masterMode === "unavailable" && !isOffline) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Sale Order Details" />
        <PageLoader message="Preparing voucher mode..." />
      </View>
    );
  }

  if (isOffline ? offlineQuery.isLoading : saleOrderQuery.isLoading) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Sale Order Details" />
        <PageLoader message="Loading sale order..." />
      </View>
    );
  }

  if (isOffline ? offlineQuery.isError || !offlineQuery.data : saleOrderQuery.isError || !saleOrderQuery.data) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Sale Order" />
        <PageError
          title="Could not load sale order"
          description="The voucher may be unavailable or you may not have access."
          onRetry={() => void (isOffline ? offlineQuery.refetch() : saleOrderQuery.refetch())}
        />
      </View>
    );
  }

  const saleOrder = isOffline ? offlineQuery.data!.saleOrder : saleOrderQuery.data!;
  let displayedStatus: string = saleOrder.status;
  if (isOffline && offlineQuery.data) {
    displayedStatus = offlineQuery.data.syncStatus === "manual_review"
      ? "Manual Review"
      : getOfflineSaleOrderSyncLabel(offlineQuery.data.syncStatus, saleOrder.status);
  }
  const totals = saleOrder.totals;
  const party = saleOrder.party_snapshot;
  const despatch = saleOrder.despatch_details;
  const despatchRows = [
    ["Challan number", despatch.challan_no],
    ["Container number", despatch.container_no],
    ["Despatch through", despatch.despatch_through],
    ["Destination", despatch.destination],
    ["Vehicle number", despatch.vehicle_no],
    ["Order number", despatch.order_no],
    ["Payment terms", despatch.terms_of_pay],
    ["Delivery terms", despatch.terms_of_delivery],
  ].filter((row) => Boolean(row[1]));
  const editTallyState = getTallyModificationState(
    saleOrder.tally_ref,
    saleOrder.status === "open",
  );
  const cancelTallyState = getTallyModificationState(
    saleOrder.tally_ref,
    saleOrder.status === "open",
  );
  const handleEditSaleOrder = async () => {
    if (isOffline) {
      const latest = await offlineQuery.refetch();
      if (latest.error || !latest.data?.canEdit) {
        toast.error(latest.error instanceof Error
          ? latest.error.message
          : "This Sale Order has entered synchronization and cannot be edited offline.");
        return;
      }
      router.push({ pathname: "/sale-order-edit", params: { id: saleOrderId, local: "1" } });
      return;
    }
    const latest = await saleOrderQuery.refetch();
    const state = getTallyModificationState(
      latest.data?.tally_ref,
      latest.data?.status === "open",
    );
    if (state !== "allowed") {
      toast.error(getTallyModificationMessage(state));
      return;
    }
    router.push({ pathname: "/sale-order-edit", params: { id: saleOrder._id } });
  };
  const handleCorrectFailedSaleOrder = async () => {
    if (correctionNavigationInProgress.current || masterMode !== "online") return;
    correctionNavigationInProgress.current = true;
    setIsCheckingCorrectionReachability(true);
    try {
      const latest = await offlineQuery.refetch();
      if (latest.error || !latest.data?.canCorrect) {
        toast.error(latest.error instanceof Error
          ? latest.error.message
          : "This Sale Order is not confirmed as correctable in the Native editor.");
        return;
      }
      const state = await checkCorrectionBackendReachability(companyId);
      if (state !== "available") {
        toast.error(correctionReachabilityMessage(state));
        return;
      }
      router.push({ pathname: "/sale-order-edit", params: { id: saleOrderId, local: "1", correct: "1" } });
    } finally {
      correctionNavigationInProgress.current = false;
      setIsCheckingCorrectionReachability(false);
    }
  };
  const handleCancelSaleOrder = async () => {
    if (isOffline) {
      if (offlineCancelInProgress.current) return;
      offlineCancelInProgress.current = true;
      try {
        const latest = await offlineQuery.refetch();
        if (latest.error || !latest.data?.canCancel || !latest.data.outboxId) {
          toast.error(latest.error instanceof Error
            ? latest.error.message
            : "This Sale Order is no longer eligible for offline cancellation.");
          cancellationSheetRef.current?.dismiss();
          return;
        }
        await cancelOfflineSaleOrderMutation.mutateAsync({
          localId: saleOrderId,
          outboxId: latest.data.outboxId,
          userId,
          companyId,
          voucherType: "sale_order",
          requestId: latest.data.requestId,
          expectedUpdatedAt: latest.data.updatedAt,
        });
      } catch {
        // The mutation's error handler shows the failure and refreshes eligibility.
      } finally {
        offlineCancelInProgress.current = false;
      }
      return;
    }
    if (cancelSaleOrderMutation.isPending) return;
    const latest = await saleOrderQuery.refetch();
    const state = getTallyModificationState(
      latest.data?.tally_ref,
      latest.data?.status === "open",
    );
    if (state !== "allowed") {
      toast.error(getTallyModificationMessage(state));
      return;
    }
    cancelSaleOrderMutation.mutate();
  };
  const handleContinueToPrintPreview = (format: SaleOrderPrintFormat) => {
    setIsPrintFormatSheetVisible(false);
    router.push({
      pathname: "/sale-order-print-preview",
      params: {
        id: saleOrder._id,
        format,
      },
    });
  };

  return (
    <View className="flex-1 bg-[#F5F7FB]">
      <ScreenHeader
        title="Sale Order Details"
      />
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 16,
          paddingBottom: insets.bottom + 32,
        }}
        showsVerticalScrollIndicator={false}
      >
        <VoucherDetailHero
          voucherType="Sale order"
          voucherNumber={saleOrder.voucher_number}
          status={displayedStatus}
          statusTone={saleOrder.status === "cancelled" ? "cancelled" :
            isOffline && offlineQuery.data?.syncStatus === "synced" ? "active" :
            isOffline || saleOrder.status === "converted" ? "warning" : "active"}
          amount={formatAmount(totals.final_amount)}
          date={formatDate(saleOrder.date)}
          customer={party.name || "No customer"}
        />
        {isOffline ? (
          <View className="mb-4 rounded-[20px] border border-slate-100 bg-white px-4 py-2 shadow-sm">
            <VoucherDetailRow label="Local ID" value={offlineQuery.data?.localReference ?? ""} />
          </View>
        ) : null}
        {isOffline && offlineQuery.data?.syncStatus === "failed" && offlineQuery.data.canCorrect ? (
          <SaleOrderIssuesCard
            issues={correctionIssuesQuery.data?.snapshot?.issues ?? []}
            verifiedAt={correctionIssuesQuery.data?.snapshot?.verifiedAt}
            stale={correctionIssuesQuery.data?.stale || correctionIssuesQuery.data?.snapshot?.stale || masterMode !== "online"}
            checking={correctionIssuesQuery.isPending && masterMode === "online"}
            note={offlineQuery.data.failureReason
              ? `Original rejection: ${offlineQuery.data.failureReason}` : undefined}
          />
        ) : null}
        {isOffline && offlineQuery.data?.syncStatus === "failed" && !offlineQuery.data.canCorrect ? (
          <View className="mb-4 rounded-2xl border border-rose-200 bg-rose-50 p-4">
            <Text className="text-[13px] font-bold text-rose-800">Server rejected this Sale Order</Text>
            <Text className="mt-1 text-[12px] leading-5 text-rose-700">
              {offlineQuery.data.failureReason ?? "Review the order details and correct the rejected values."}
            </Text>
          </View>
        ) : null}
        {isOffline && offlineQuery.data?.syncStatus === "manual_review" ? (
          <View className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <Text className="text-[13px] font-bold text-amber-900">Manual review required</Text>
            <Text className="mt-1 text-[12px] leading-5 text-amber-800">
              {offlineQuery.data.manualReviewReason}
            </Text>
            <Text className="mt-2 text-[12px] leading-5 text-amber-800">
              This order is read-only. Contact support and share the local reference shown above.
            </Text>
          </View>
        ) : null}
        {isOffline && offlineQuery.data && offlineQuery.data.syncEvents.length > 0 ? (
          <View className="mb-4 rounded-[20px] border border-slate-100 bg-white p-4 shadow-sm">
            <Text className="text-[14px] font-extrabold text-slate-900">Sync history</Text>
            <Text className="mt-1 text-[11px] leading-4 text-slate-500">
              Latest updates appear first.
            </Text>
            <View className="mt-3">
              {offlineQuery.data.syncEvents.map((event, index) => (
                <View
                  key={event.eventId}
                  className={index === 0 ? "pb-3" : "border-t border-slate-100 py-3"}
                >
                  <View className="flex-row items-start justify-between gap-3">
                    <Text className="min-w-0 flex-1 text-[12px] font-bold text-slate-800">
                      {syncEventTitle(event.eventType)}
                    </Text>
                    <Text className="text-[10px] text-slate-400">
                      {formatEventTime(event.createdAt)}
                    </Text>
                  </View>
                  <Text className="mt-1 text-[12px] leading-5 text-slate-600">
                    {event.message}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        <View className="mb-4 flex-row gap-2">
          {isOffline && offlineQuery.data?.canCorrect ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Edit and correct failed sale order"
              disabled={masterMode !== "online" || offlineQuery.isFetching || isCheckingCorrectionReachability}
              onPress={() => void handleCorrectFailedSaleOrder()}
              className={`flex-1 items-center justify-center rounded-2xl border border-[#134074] px-2 py-3 ${masterMode === "online" ? "bg-[#134074]" : "bg-[#134074] opacity-45"}`}
            >
              {isCheckingCorrectionReachability ? (
                <ActivityIndicator color="#ffffff" size="small" />
              ) : (
                <RotateCcw color="#ffffff" size={17} strokeWidth={2.2} />
              )}
              <Text className="mt-1 text-center text-[11px] font-extrabold text-white">
                {isCheckingCorrectionReachability ? "Checking connection..." : "Edit & Correct"}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Edit sale order"
            disabled={isOffline
              ? !offlineQuery.data?.canEdit || offlineQuery.isFetching
              : editTallyState !== "allowed"}
            onPress={() => void handleEditSaleOrder()}
            className={`flex-1 items-center justify-center rounded-2xl border px-2 py-3 ${
              (isOffline ? offlineQuery.data?.canEdit && !offlineQuery.isFetching : editTallyState === "allowed")
                ? "border-[#134074] bg-[#134074]"
                : "border-[#134074] bg-[#134074] opacity-45"
            }`}
          >
            <Pencil
              color="#ffffff"
              size={17}
              strokeWidth={2.2}
            />
            <Text
              className={`mt-1 text-center text-[11px] font-extrabold ${
                editTallyState === "allowed"
                  ? "text-white"
                  : "text-white"
              }`}
            >
              Edit
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancel sale order"
            disabled={isOffline
              ? !offlineQuery.data?.canCancel || offlineQuery.isFetching || cancelOfflineSaleOrderMutation.isPending
              : cancelTallyState !== "allowed"}
            onPress={() => cancellationSheetRef.current?.present()}
            className={`flex-1 items-center justify-center rounded-2xl border px-2 py-3 ${
              (isOffline
                ? offlineQuery.data?.canCancel && !offlineQuery.isFetching && !cancelOfflineSaleOrderMutation.isPending
                : cancelTallyState === "allowed")
                ? "border-rose-200 bg-rose-50"
                : "border-rose-200 bg-rose-50 opacity-45"
            }`}
          >
            <Ban
              color="#be123c"
              size={17}
              strokeWidth={2.2}
            />
            <Text
              className={`mt-1 text-center text-[11px] font-extrabold ${
                cancelTallyState === "allowed"
                  ? "text-rose-700"
                  : "text-rose-700"
              }`}
            >
              Cancel
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Print sale order"
            disabled={isOffline}
            onPress={isOffline ? undefined : () => setIsPrintFormatSheetVisible(true)}
            className={`flex-1 items-center justify-center rounded-2xl border border-blue-100 bg-white px-2 py-3 ${isOffline ? "opacity-45" : ""}`}
          >
            <Printer color="#134074" size={17} strokeWidth={2.2} />
            <Text className="mt-1 text-center text-[11px] font-extrabold text-[#134074]">
              Print / Export
            </Text>
          </Pressable>
        </View>
        {!isOffline && editTallyState === "accepted" ? (
          <TallyProtectionNotice />
        ) : !isOffline && editTallyState === "unverified" && saleOrder.status === "open" ? (
          <Text className="-mt-2 mb-4 text-center text-[12px] leading-5 text-slate-500">
            {getTallyModificationMessage("unverified")}
          </Text>
        ) : null}

        <View className="mb-4 flex-row gap-2">
          <VoucherDetailMetric label="Items" value={String(saleOrder.items.length)} />
          <VoucherDetailMetric label="Tax type" value={saleOrder.tax_type === "cgst_sgst" ? "CGST + SGST" : "IGST"} />
        </View>

        <VoucherDetailCard
          title="Customer"
          icon={<UserRound color="#2563eb" size={19} />}
          iconBackgroundClass="bg-blue-50"
        >
          <Text className="text-[15px] font-extrabold text-slate-900">
            {party.name || "--"}
          </Text>
          {party.mobile ? (
            <VoucherDetailRow label="Mobile" value={party.mobile} />
          ) : null}
          {party.gst_no ? (
            <VoucherDetailRow label="GSTIN" value={party.gst_no} />
          ) : null}
          {party.billing_address ? (
            <View className="mt-2 rounded-2xl bg-slate-50 p-3">
              <Text className="text-[10px] font-bold uppercase tracking-[0.7px] text-slate-400">Billing address</Text>
              <Text className="mt-1 text-[12px] leading-5 text-slate-700">{party.billing_address}</Text>
            </View>
          ) : null}
          {party.shipping_address ? (
            <View className="mt-2 rounded-2xl bg-slate-50 p-3">
              <Text className="text-[10px] font-bold uppercase tracking-[0.7px] text-slate-400">Shipping address</Text>
              <Text className="mt-1 text-[12px] leading-5 text-slate-700">{party.shipping_address}</Text>
            </View>
          ) : null}
          {!isOffline ? <VoucherDetailRow
            label="Tally status"
            value={saleOrder.tally_ref?.tally_status ?? "Unavailable"}
          /> : null}
        </VoucherDetailCard>

        <VoucherDetailCard
          title={`Products (${saleOrder.items.length})`}
          icon={<Box color="#0f766e" size={19} />}
          iconBackgroundClass="bg-teal-50"
        >
          {saleOrder.items.map((item, index) => (
            <View
              key={item._id}
              className={index > 0 ? "mt-2.5" : ""}
            >
              <VoucherProductCard
                name={item.item_name}
                amount={formatAmount(item.total_amount)}
                quantity={`Billed ${formatQuantity(item.billed_qty)} ${item.unit || ""} · Actual ${formatQuantity(item.actual_qty)}`}
              >
                  <Text className="text-[11px] leading-5 text-slate-600">
                    Rate {formatAmount(item.rate)} ·{" "}
                    {saleOrder.tax_type === "igst" ? "IGST" : "GST"} (
                    {formatPercent(item.tax_rate)}%)
                  </Text>
                  {isOffline && item.discount_amount > 0 ? (
                    <Text className="text-[11px] leading-5 text-slate-600">
                      Discount {formatAmount(item.discount_amount)}
                    </Text>
                  ) : null}
                  {item.cess_rate || item.addl_cess_rate ? (
                    <Text className="text-[11px] leading-5 text-slate-600">
                      {item.cess_rate
                        ? `Cess (${formatPercent(item.cess_rate)}%)`
                        : ""}
                      {item.cess_rate && item.addl_cess_rate ? " · " : ""}
                      {item.addl_cess_rate
                        ? `Addl. Cess (${formatPercent(item.addl_cess_rate)}%)`
                        : ""}
                    </Text>
                  ) : null}
                  {item.hsn || item.description ? (
                    <Text className="text-[11px] leading-5 text-slate-600">
                      {[item.hsn ? `HSN ${item.hsn}` : "", item.description]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  ) : null}
              </VoucherProductCard>
            </View>
          ))}
        </VoucherDetailCard>

        <VoucherDetailCard
          title="Additional charges"
          icon={<ReceiptText color="#b45309" size={19} />}
          iconBackgroundClass="bg-amber-50"
        >
          {saleOrder.additional_charges.length === 0 ? (
            <Text className="text-[12px] text-slate-500">
              No additional charges.
            </Text>
          ) : (
            saleOrder.additional_charges.map((charge, index) => {
              // Show one GST rate in the tile. The saved voucher and summary
              // still retain the complete tax calculation.
              const gstRate = saleOrder.tax_type === "igst"
                ? Number(charge.igst ?? 0)
                : Number(charge.cgst ?? 0) + Number(charge.sgst ?? 0);

              return (
                <View
                  key={charge._id}
                  className={`flex-row items-start justify-between gap-3 ${
                    index > 0 ? "mt-3 border-t border-slate-100 pt-3" : ""
                  }`}
                >
                  <View className="flex-1">
                    <Text className="text-[12px] font-extrabold text-slate-900">
                      {charge.option}
                    </Text>
                    <Text className="mt-1 text-[11px] capitalize text-slate-500">
                      {charge.action}
                      {` · GST (${formatPercent(gstRate)}%)`}
                    </Text>
                  </View>
                  <Text className="text-[12px] font-extrabold text-[#134074]">
                    {formatAmount(charge.final_value)}
                  </Text>
                </View>
              );
            })
          )}
        </VoucherDetailCard>

        <VoucherDetailCard
          title="Calculation summary"
          icon={<Calculator color="#4f46e5" size={19} />}
          iconBackgroundClass="bg-indigo-50"
        >
          <VoucherDetailRow label="Subtotal" value={formatAmount(totals.sub_total)} />
          <VoucherDetailRow
            label="Discount"
            value={formatAmount(totals.total_discount)}
          />
          <VoucherDetailRow
            label="Taxable amount"
            value={formatAmount(totals.taxable_amount)}
          />
          {totals.total_igst_amt ? (
            <VoucherDetailRow
              label="IGST"
              value={formatAmount(totals.total_igst_amt)}
            />
          ) : null}
          {totals.total_cgst_amt ? (
            <VoucherDetailRow
              label="CGST"
              value={formatAmount(totals.total_cgst_amt)}
            />
          ) : null}
          {totals.total_sgst_amt ? (
            <VoucherDetailRow
              label="SGST"
              value={formatAmount(totals.total_sgst_amt)}
            />
          ) : null}
          {totals.total_cess_amt ? (
            <VoucherDetailRow
              label="Cess"
              value={formatAmount(totals.total_cess_amt)}
            />
          ) : null}
          {totals.total_addl_cess_amt ? (
            <VoucherDetailRow
              label="Additional cess"
              value={formatAmount(totals.total_addl_cess_amt)}
            />
          ) : null}
          <VoucherDetailRow
            label="Tax amount"
            value={formatAmount(totals.total_tax_amount)}
          />
          <VoucherDetailRow
            label="Additional charges"
            value={formatAmount(totals.total_additional_charge)}
          />
          {totals.total_additional_charge_tax_amount ? (
            <VoucherDetailRow
              label="Additional-charge tax"
              value={formatAmount(totals.total_additional_charge_tax_amount)}
            />
          ) : null}
          {totals.total_additional_charge_igst_amt ? (
            <VoucherDetailRow
              label="Additional-charge IGST"
              value={formatAmount(totals.total_additional_charge_igst_amt)}
            />
          ) : null}
          {totals.total_additional_charge_cgst_amt ? (
            <VoucherDetailRow
              label="Additional-charge CGST"
              value={formatAmount(totals.total_additional_charge_cgst_amt)}
            />
          ) : null}
          {totals.total_additional_charge_sgst_amt ? (
            <VoucherDetailRow
              label="Additional-charge SGST"
              value={formatAmount(totals.total_additional_charge_sgst_amt)}
            />
          ) : null}
          {totals.total_additional_charge_cess_amt ? (
            <VoucherDetailRow
              label="Additional-charge cess"
              value={formatAmount(totals.total_additional_charge_cess_amt)}
            />
          ) : null}
          <View className="mt-2 border-t border-slate-200 pt-2">
            <VoucherDetailRow
              strong
              label="Final amount"
              value={formatAmount(totals.final_amount)}
            />
          </View>
        </VoucherDetailCard>

        <VoucherDetailCard
          title="Despatch details"
          icon={<Truck color="#0f766e" size={19} />}
          iconBackgroundClass="bg-teal-50"
        >
          {despatchRows.length === 0 ? (
            <Text className="text-[12px] text-slate-500">
              No despatch details.
            </Text>
          ) : (
            despatchRows.map(([label, value]) => (
              <VoucherDetailRow
                key={label}
                label={label ?? ""}
                value={value ?? "--"}
              />
            ))
          )}
        </VoucherDetailCard>
        {saleOrder.narration?.trim() ? (
          <VoucherDetailCard
            title="Narration"
            icon={<ReceiptText color="#7c3aed" size={19} />}
            iconBackgroundClass="bg-violet-50"
          >
            <Text className="text-[12px] leading-5 text-slate-600">
              {saleOrder.narration.trim()}
            </Text>
          </VoucherDetailCard>
        ) : null}
      </ScrollView>

      <VoucherCancellationSheet
        sheetRef={cancellationSheetRef}
        voucherLabel="sale order"
        voucherNumber={saleOrder.voucher_number}
        onConfirm={() => void handleCancelSaleOrder()}
        isLoading={isOffline ? cancelOfflineSaleOrderMutation.isPending : cancelSaleOrderMutation.isPending}
      />

      {!isOffline ? <PrintFormatSheet
        visible={isPrintFormatSheetVisible}
        onClose={() => setIsPrintFormatSheetVisible(false)}
        onContinue={handleContinueToPrintPreview}
      /> : null}
    </View>
  );
}
