import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import NetInfo, { type NetInfoState } from "@react-native-community/netinfo";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { useLocalSearchParams, useRouter } from "expo-router";
import { toast } from "sonner-native";

import { PageError } from "@/components/feedback/PageError";
import { PageLoader } from "@/components/feedback/PageLoader";
import { ScreenHeader } from "@/components/ScreenHeader";
import { SaleNarrationSection } from "@/components/sale-create/SaleNarrationSection";
import { AdditionalChargesSection } from "@/components/sale-order-create/AdditionalChargesSection";
import { DespatchDetailsSection } from "@/components/sale-order-create/DespatchDetailsSection";
import { ProductSelectionModal } from "@/components/sale-order-create/ProductSelectionModal";
import { SaleOrderDespatchModal } from "@/components/sale-order-create/SaleOrderDespatchModal";
import { SaleOrderItemEditModal } from "@/components/sale-order-create/SaleOrderItemEditModal";
import { SaleOrderItemsSection } from "@/components/sale-order-create/SaleOrderItemsSection";
import { SaleOrderSummarySection } from "@/components/sale-order-create/SaleOrderSummarySection";
import { VoucherCreateHeader } from "@/components/voucher-create/VoucherCreateHeader";
import { VoucherPartyModal } from "@/components/voucher-create/VoucherPartyModal";
import { VoucherPartySelector } from "@/components/voucher-create/VoucherPartySelector";
import { VoucherSeriesSelector } from "@/components/voucher-create/VoucherSeriesSelector";
import { VoucherSeriesModal } from "@/components/voucher-create/VoucherSeriesModal";
import { VoucherSubmitFooter } from "@/components/voucher-create/VoucherSubmitFooter";
import {
  saleOrderQueryKeys,
  useSaleOrderDetailQuery,
} from "@/hooks/queries/saleOrderQueries";
import {
  invalidateTodayTransactions,
  useVoucherSeriesListQuery,
} from "@/hooks/queries/voucherQueries";
import { useAdditionalChargeListQuery } from "@/hooks/queries/additionalChargeQueries";
import { getOfflineSaleOrderForEdit, saveOfflineSaleOrderEdit } from "@/offline/vouchers/offlineSaleOrderEdit.service";
import { correctFailedOfflineSaleOrder, getFailedOfflineSaleOrderForCorrection } from "@/offline/vouchers/offlineSaleOrderCorrection.service";
import {
  checkCorrectionCustomer,
  getUnavailableCorrectionCharges,
  validateCorrectionCustomerBeforeSubmit,
  validateCorrectionMastersBeforeSubmit,
} from "@/offline/vouchers/offlineSaleOrderCorrectionValidation.service";
import {
  checkCorrectionBackendReachability,
  correctionConnectionMessage,
  correctionReachabilityMessage,
  requireCorrectionBackendReachability,
} from "@/offline/vouchers/offlineSaleOrderCorrectionConnectivity.service";
import {
  correctionToastMessages,
  getCorrectionSyncToast,
} from "@/offline/vouchers/offlineSaleOrderCorrectionFeedback.service";
import type { CorrectionToast } from "@/offline/vouchers/offlineSaleOrderCorrectionFeedback.service";
import { getOfflineSaleOrderDetail } from "@/offline/vouchers/offlineSaleOrderRead.service";
import { syncPendingSaleOrders } from "@/offline/vouchers/offlineSaleOrderSync.service";
import {
  buildCreateSaleOrderPayload,
  saleOrderService,
} from "@/services/saleOrder.service";
import type { CreateSaleOrderPayload } from "@/services/saleOrder.service";
import { store } from "@/store";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import {
  loadSaleOrderForEdit,
  removeVoucherItem,
  resetVoucherDraft,
  setVoucherAdditionalCharges,
  setVoucherDate,
  setVoucherDespatchDetails,
  setVoucherNarration,
  setVoucherItems,
  setVoucherParty,
  setVoucherPriceLevel,
  setVoucherSeries,
  updateVoucherItem,
} from "@/store/voucherDraftSlice";
import type { PriceLevel } from "@/types/product";
import type { Party } from "@/types/party";
import type { VoucherSeriesItem } from "@/types/voucher";
import type {
  SaleOrderDespatchDetails,
  SaleOrderItem,
} from "@/types/saleOrder";
import { resolveSaleTaxType } from "@/utils/voucher";
import { getSaleOrderMasterMode } from "@/utils/saleOrderMasterMode";
import {
  getBackendErrorMessage,
  getTallyModificationMessage,
  getTallyModificationState,
  isTallyAcceptedConflict,
} from "@/utils/tallyProtection";

function getUpdateErrorMessage(error: unknown): string {
  if (isAxiosError(error) && error.response?.data?.message) {
    return error.response.data.message;
  }
  return error instanceof Error
    ? error.message
    : "Failed to update sale order";
}

function getCorrectionErrorMessage(error: unknown): string {
  const message = getUpdateErrorMessage(error);
  if (message === correctionConnectionMessage ||
      message.includes("couldn't validate this customer") ||
      (isAxiosError(error) && (!error.response || error.response.status >= 500))) {
    return correctionToastMessages.noConnection;
  }
  return message;
}

type UpdateSaleOrderInput = {
  id: string;
  payload: CreateSaleOrderPayload;
};

function hasInternetConnection(state: NetInfoState): boolean {
  return state.isConnected === true && state.isInternetReachable !== false;
}

export default function SaleOrderEditScreen() {
  const params = useLocalSearchParams<{ id?: string; local?: string; correct?: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const dispatch = useAppDispatch();
  const selectedCompany = useAppSelector(
    (state) => state.company.selectedCompany,
  );
  const isCompanyLoading = useAppSelector(
    (state) => state.company.isLoading,
  );
  const voucherDraft = useAppSelector((state) => state.voucherDraft);
  const formScrollViewRef = useRef<ScrollView>(null);
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", () => setIsKeyboardVisible(true));
    const hidden = Keyboard.addListener("keyboardDidHide", () => setIsKeyboardVisible(false));
    return () => { shown.remove(); hidden.remove(); };
  }, []);
  const userId = useAppSelector((state) => state.auth.user?._id ?? "");
  const isOfflineSession = useAppSelector((state) => state.auth.isOfflineSession);
  const appMode = useAppSelector((state) => state.appMode);
  const companyId = selectedCompany?._id ?? "";
  const saleOrderId = params.id ?? "";
  const masterMode = getSaleOrderMasterMode(appMode, userId, companyId, isOfflineSession);
  const isCorrection = params.correct === "1";
  const isOffline = !isCorrection && (params.local === "1" || masterMode === "offline");
  const onlineEnabled = isCorrection ? masterMode === "online" : !isOffline && masterMode === "online";
  const [isOfflineSaving, setIsOfflineSaving] = useState(false);
  const [offlineSaveError, setOfflineSaveError] = useState("");
  const [correctionNetworkOnline, setCorrectionNetworkOnline] = useState<boolean | null>(null);
  const [correctionConnectivity, setCorrectionConnectivity] = useState<
    "available" | "network" | "backend" | "access" | null
  >(null);
  const [isCheckingCorrectionConnectivity, setIsCheckingCorrectionConnectivity] = useState(false);
  const isOfflineSavingRef = useRef(false);
  const [isDespatchModalOpen, setIsDespatchModalOpen] = useState(false);
  const [isSeriesModalOpen, setIsSeriesModalOpen] = useState(false);
  const [isPartyModalOpen, setIsPartyModalOpen] = useState(false);
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const [editingItemId, setEditingItemId] = useState("");
  const editingItem =
    voucherDraft.items.find((item) => item.id === editingItemId) ?? null;
  const saleOrderQuery = useSaleOrderDetailQuery(
    saleOrderId,
    companyId,
    // Existing online branch: onlineEnabled && Boolean(saleOrderId && companyId).
    onlineEnabled && !isCorrection && Boolean(saleOrderId && companyId),
  );
  const offlineEditQuery = useQuery({
    queryKey: ["offline-vouchers", "sale-order-edit", userId, companyId, saleOrderId],
    queryFn: () => getOfflineSaleOrderForEdit(userId, companyId, saleOrderId),
    enabled: isOffline && masterMode === "offline" && Boolean(userId && companyId && saleOrderId),
    refetchOnMount: "always",
  });
  const correctionQuery = useQuery({
    queryKey: ["offline-vouchers", "sale-order-correction", userId, companyId, saleOrderId],
    queryFn: () => getFailedOfflineSaleOrderForCorrection(userId, companyId, saleOrderId),
    enabled: isCorrection && masterMode === "online" && Boolean(userId && companyId && saleOrderId),
    refetchOnMount: "always",
  });
  const correctionCustomerQuery = useQuery({
    queryKey: ["sale-order-correction", "customer", companyId, voucherDraft.selectedParty?._id ?? ""],
    queryFn: () => checkCorrectionCustomer(companyId, voucherDraft.selectedParty?._id ?? ""),
    enabled: isCorrection && Boolean(companyId && voucherDraft.selectedParty?._id),
    retry: false,
    staleTime: 0,
  });
  const correctionSeriesQuery = useVoucherSeriesListQuery(
    companyId, "saleOrder", isCorrection && masterMode === "online",
  );
  const correctionChargeQuery = useAdditionalChargeListQuery(
    companyId, isCorrection && masterMode === "online",
  );
  const correctionSeries = useMemo(
    () => correctionSeriesQuery.data?.series ?? [],
    [correctionSeriesQuery.data],
  );
  const correctionFailureCode = correctionQuery.data?.failureCode ?? null;
  const canReplaceCorrectionSeries = isCorrection &&
    correctionFailureCode === "SALE_ORDER_SERIES_UNAVAILABLE";
  const correctionSeriesIsInvalid = isCorrection && correctionSeriesQuery.isSuccess &&
    !correctionSeries.some((item) => item._id === voucherDraft.selectedSeries?._id);
  const unavailableCorrectionCharges = isCorrection && correctionChargeQuery.isSuccess
    ? getUnavailableCorrectionCharges(voucherDraft, correctionChargeQuery.data ?? [])
    : [];
  const correctionConnectionUnavailable = correctionNetworkOnline !== true ||
    correctionConnectivity !== "available";
  const saleOrder = isCorrection ? correctionQuery.data?.saleOrder : isOffline ? offlineEditQuery.data?.saleOrder : saleOrderQuery.data;

  useEffect(() => {
    if (!isCorrection || !companyId) return;
    let active = true;
    const updateConnection = (networkState: NetInfoState) => {
      const online = hasInternetConnection(networkState);
      if (!active) return;
      setCorrectionNetworkOnline(online);
      if (!online) {
        setCorrectionConnectivity("network");
        setIsCheckingCorrectionConnectivity(false);
        return;
      }
      setIsCheckingCorrectionConnectivity(true);
      void checkCorrectionBackendReachability(companyId).then((state) => {
        if (active) setCorrectionConnectivity(state);
      }).finally(() => {
        if (active) setIsCheckingCorrectionConnectivity(false);
      });
    };
    void NetInfo.fetch().then(updateConnection);
    const subscription = NetInfo.addEventListener(updateConnection);
    return () => {
      active = false;
      subscription();
    };
  }, [companyId, isCorrection]);

  useEffect(() => {
    if (!saleOrder || !companyId || (!isCorrection && !isOffline && saleOrderQuery.isFetching)) return;

    if (!isCorrection && !isOffline &&
      getTallyModificationState(saleOrder.tally_ref, saleOrder.status === "open") !==
      "allowed"
    ) {
      dispatch(resetVoucherDraft());
      return;
    }

    dispatch(loadSaleOrderForEdit({
      companyId, saleOrder,
      requestId: isCorrection ? correctionQuery.data?.requestId : isOffline ? offlineEditQuery.data?.requestId : undefined,
      isOffline: isOffline || isCorrection,
    }));
  }, [companyId, correctionQuery.data?.requestId, dispatch, isCorrection, isOffline, offlineEditQuery.data?.requestId, saleOrder, saleOrderQuery.isFetching]);

  useEffect(() => {
    // The edit draft is temporary and must not leak into another voucher flow.
    return () => {
      dispatch(resetVoucherDraft());
    };
  }, [dispatch]);

  const updateSaleOrderMutation = useMutation({
    mutationFn: ({ id, payload }: UpdateSaleOrderInput) =>
      saleOrderService.updateSaleOrder(id, payload),
    onSuccess: async (data) => {
      const updatedSaleOrder = data.data?.saleOrder;
      if (updatedSaleOrder) {
        queryClient.setQueryData(
          saleOrderQueryKeys.detail(saleOrderId, companyId),
          updatedSaleOrder,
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

      toast.success(data.message || "Sale order updated");
      dispatch(resetVoucherDraft());
      router.replace({
        pathname: "/sale-order-detail",
        params: { id: saleOrderId },
      });
    },
    onError: async (error) => {
      if (isTallyAcceptedConflict(error)) {
        await Promise.all([
          saleOrderQuery.refetch(),
          queryClient.invalidateQueries({ queryKey: saleOrderQueryKeys.all }),
          queryClient.invalidateQueries({ queryKey: ["daybook", companyId] }),
        ]);
        dispatch(resetVoucherDraft());
        router.replace({ pathname: "/sale-order-detail", params: { id: saleOrderId } });
      }
      toast.error(getBackendErrorMessage(error, getUpdateErrorMessage(error)));
    },
  });

  const handleConfirmProducts = (
    items: SaleOrderItem[],
    priceLevel: PriceLevel | null,
  ) => {
    dispatch(setVoucherPriceLevel(priceLevel));
    dispatch(setVoucherItems(items));
    setIsProductModalOpen(false);
  };

  const handleConfirmParty = (party: Party) => {
    dispatch(
      setVoucherParty({
        party,
        taxType: resolveSaleTaxType(selectedCompany?.state, party.state),
      }),
    );
    setIsPartyModalOpen(false);
  };

  const handleIncrementItem = (item: SaleOrderItem) => {
    dispatch(
      updateVoucherItem({
        ...item,
        actualQty: item.actualQty + 1,
        billedQty: item.actualQty + 1,
      }),
    );
  };

  const handleDecrementItem = (item: SaleOrderItem) => {
    dispatch(
      updateVoucherItem({
        ...item,
        actualQty: Math.max(item.actualQty - 1, 0),
        billedQty: Math.max(item.actualQty - 1, 0),
      }),
    );
  };

  const handleRemoveItem = (itemId: string) => {
    dispatch(removeVoucherItem(itemId));
    setEditingItemId("");
  };

  const handleUpdateSaleOrder = () => {
    if (!saleOrderId || !companyId) {
      toast.error("Sale order is not available");
      return;
    }
    if (!voucherDraft.selectedSeries) {
      toast.error("The saved voucher series is not available");
      return;
    }
    if (!voucherDraft.transactionDate) {
      toast.error("Select a transaction date");
      return;
    }
    if (!voucherDraft.selectedParty?._id) {
      toast.error("The saved customer is not available");
      return;
    }
    if (voucherDraft.items.length === 0) {
      toast.error("Add at least one product");
      return;
    }
    const selectedSeries = voucherDraft.selectedSeries;
    const selectedParty = voucherDraft.selectedParty;

    if (isCorrection) {
      if (isOfflineSavingRef.current || masterMode !== "online") return;
      isOfflineSavingRef.current = true;
      setIsOfflineSaving(true);
      setOfflineSaveError("");
      void (async () => {
        try {
          await requireCorrectionBackendReachability(companyId);
          // Always validate again at submit time; the query result may be stale.
          await validateCorrectionCustomerBeforeSubmit(companyId, voucherDraft);
          const [freshSeries, freshCharges] = await Promise.all([
            correctionSeriesQuery.refetch(), correctionChargeQuery.refetch(),
          ]);
          if (freshSeries.isError || freshCharges.isError) {
            throw new Error("Current voucher series and additional charges could not be validated.");
          }
          validateCorrectionMastersBeforeSubmit(
            voucherDraft,
            freshSeries.data?.series ?? [],
            freshCharges.data ?? [],
          );
          const correction = await correctFailedOfflineSaleOrder(userId, companyId, saleOrderId, voucherDraft);
          let feedback: CorrectionToast;
          if (correction.status === "synced") {
            feedback = { type: "success" as const, message: correctionToastMessages.alreadySaved };
          } else if (correction.status === "manual_review") {
            feedback = { type: "error" as const, message: correctionToastMessages.unsafe };
          } else {
            await syncPendingSaleOrders(userId, companyId, undefined, saleOrderId);
            // The upload response alone is not proof. Read the persisted local
            // outcome before describing the result to the user.
            let persistedSyncStatus: string | null = null;
            try {
              const savedOrder = await getOfflineSaleOrderDetail(
                userId, companyId, saleOrderId, true,
              );
              persistedSyncStatus = savedOrder.syncStatus;
            } catch {
              // A failed local read must never turn an unknown result into success.
            }
            feedback = getCorrectionSyncToast(persistedSyncStatus);
          }
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["offline-vouchers"] }),
            queryClient.invalidateQueries({ queryKey: ["transaction-sync"] }),
            invalidateTodayTransactions(queryClient, companyId),
          ]);
          if (feedback.type === "success") toast.success(feedback.message);
          else toast.error(feedback.message);
          dispatch(resetVoucherDraft());
          router.replace({ pathname: "/sale-order-detail", params: { id: saleOrderId, local: "1" } });
        } catch (error) {
          const message = getCorrectionErrorMessage(error);
          setOfflineSaveError(message);
          toast.error(message);
        } finally {
          isOfflineSavingRef.current = false;
          setIsOfflineSaving(false);
        }
      })();
      return;
    }
    if (isOffline) {
      if (isOfflineSavingRef.current || !offlineEditQuery.data || masterMode !== "offline") return;
      isOfflineSavingRef.current = true;
      setIsOfflineSaving(true);
      setOfflineSaveError("");
      void (async () => {
        try {
          await saveOfflineSaleOrderEdit(
            userId, companyId, voucherDraft, offlineEditQuery.data,
          );
          const current = store.getState();
          if (current.auth.user?._id !== userId ||
              current.company.selectedCompany?._id !== companyId ||
              current.appMode.mode !== "offline") return;
          await queryClient.invalidateQueries({ queryKey: ["offline-vouchers"] });
          toast.success("Sales Order updated offline.");
          dispatch(resetVoucherDraft());
          router.replace({ pathname: "/sale-order-detail", params: { id: saleOrderId, local: "1" } });
        } catch (error) {
          const message = getUpdateErrorMessage(error);
          setOfflineSaveError(message);
          toast.error(message);
        } finally {
          isOfflineSavingRef.current = false;
          setIsOfflineSaving(false);
        }
      })();
      return;
    }

    void saleOrderQuery.refetch().then((latest) => {
      const state = getTallyModificationState(
        latest.data?.tally_ref,
        latest.data?.status === "open",
      );
      if (state !== "allowed") {
        dispatch(resetVoucherDraft());
        toast.error(getTallyModificationMessage(state));
        router.replace({ pathname: "/sale-order-detail", params: { id: saleOrderId } });
        return;
      }

      // Updating mutable fields must keep the existing series and voucher identity.
      const payload = buildCreateSaleOrderPayload({
        companyId,
        transactionDate: voucherDraft.transactionDate,
        selectedSeries,
        party: selectedParty,
        taxType: voucherDraft.taxType,
        selectedPriceLevel: voucherDraft.selectedPriceLevel,
        despatchDetails: voucherDraft.despatchDetails,
        narration: voucherDraft.narration,
        items: voucherDraft.items,
        itemTotals: voucherDraft.itemTotals,
        additionalCharges: voucherDraft.additionalCharges,
        additionalChargeTotals: voucherDraft.additionalChargeTotals,
      });

      updateSaleOrderMutation.mutate({
        id: saleOrderId,
        payload,
      });
    });
  };

  if (isCompanyLoading) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Edit Sale Order" />
        <PageLoader message="Loading company..." />
      </View>
    );
  }

  if (!saleOrderId || !companyId) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Edit Sale Order" />
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-[15px] font-bold text-slate-800">
            Sale order is not available
          </Text>
          <Text className="mt-2 text-center text-[12px] text-slate-500">
            Open the order again from its detail screen.
          </Text>
        </View>
      </View>
    );
  }

  if (masterMode === "unavailable") {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Edit Sale Order" />
        <PageLoader message="Preparing voucher mode..." />
      </View>
    );
  }

  if (isCorrection && masterMode !== "online") {
    return (
      <View className="flex-1 bg-white"><ScreenHeader title="Correct Failed Sale Order" />
        <PageError title="Internet connection required" description="Connect to the internet to reconcile and correct this Sale Order."
          onRetry={() => router.back()} />
      </View>
    );
  }

  if (isOffline && masterMode !== "offline") {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Edit Sale Order" />
        <PageError title="Offline edit is unavailable"
          description="Return to Offline mode to edit this local Sale Order."
          onRetry={() => router.back()} />
      </View>
    );
  }

  if (isCorrection ? correctionQuery.isLoading : isOffline ? offlineEditQuery.isLoading : saleOrderQuery.isLoading) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Edit Sale Order" />
        <PageLoader message="Loading sale order..." />
      </View>
    );
  }

  if (!isCorrection && !isOffline && saleOrderQuery.isFetching) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Edit Sale Order" />
        <PageLoader message="Verifying Tally acknowledgement..." />
      </View>
    );
  }

  if ((isCorrection ? correctionQuery.isError : isOffline ? offlineEditQuery.isError : saleOrderQuery.isError) || !saleOrder) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Edit Sale Order" />
        <PageError
          title="Could not load sale order"
          description={isCorrection && correctionQuery.error instanceof Error ? correctionQuery.error.message : isOffline && offlineEditQuery.error instanceof Error
            ? offlineEditQuery.error.message
            : "The voucher may be unavailable or you may not have access."}
          onRetry={() => void (isCorrection ? correctionQuery.refetch() : isOffline ? offlineEditQuery.refetch() : saleOrderQuery.refetch())}
        />
      </View>
    );
  }

  if (!isCorrection && !isOffline &&
    getTallyModificationState(saleOrder.tally_ref, saleOrder.status === "open") !==
    "allowed"
  ) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title={isCorrection ? "Correct Failed Sale Order" : "Edit Sale Order"} />
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-center text-[15px] font-bold text-slate-800">
            {saleOrder.status !== "open"
              ? `Cannot edit a ${saleOrder.status} sale order.`
              : getTallyModificationMessage(
                  getTallyModificationState(saleOrder.tally_ref, true),
                )}
          </Text>
          <Text className="mt-2 text-center text-[12px] text-slate-500">
            Refresh the transaction to view its latest status.
          </Text>
        </View>
      </View>
    );
  }

  const isDraftReady =
    voucherDraft.companyId === companyId &&
    voucherDraft.voucherType === "saleOrder" &&
    voucherDraft.editingVoucherId === saleOrderId &&
    Boolean(voucherDraft.selectedParty);

  if (!isDraftReady) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Edit Sale Order" />
        <PageLoader message="Preparing sale order..." />
      </View>
    );
  }

  const isUpdateDisabled =
    !voucherDraft.transactionDate ||
    !voucherDraft.selectedSeries?._id ||
    !voucherDraft.selectedParty?._id ||
    voucherDraft.items.length === 0;

  return (
    <View className="flex-1 bg-white/80">
      <ScreenHeader title="Edit Sale Order" />

      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView
        ref={formScrollViewRef}
        className="flex-1 px-4 pt-2"
        contentContainerStyle={{ paddingBottom: isKeyboardVisible ? 250 : 164 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <VoucherCreateHeader
          title="Sale Order"
          description={isCorrection ? "Correct the rejected details, then save and submit." : "Update the date and order details."}
          transactionDate={voucherDraft.transactionDate}
          onTransactionDateChange={(date) => dispatch(setVoucherDate(date))}
        >
          {voucherDraft.selectedSeries ? (
            <VoucherSeriesSelector
              selectedSeries={voucherDraft.selectedSeries}
              displayNumber={canReplaceCorrectionSeries ? undefined : saleOrder.voucher_number}
              disabled={!canReplaceCorrectionSeries || correctionSeriesQuery.isLoading ||
                correctionSeriesQuery.isError || correctionSeries.length === 0}
              onPress={() => setIsSeriesModalOpen(true)}
            />
          ) : (
            <Text className="py-4 text-[12px] text-slate-500">
              Loading saved voucher series...
            </Text>
          )}
        </VoucherCreateHeader>
        {isCorrection ? (
          <View className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
            <Text className="text-[12px] leading-5 text-amber-900">
              Current customers, products, and charges are loaded from the server. If a saved selection is missing or inactive, replace it before submitting.
            </Text>
          </View>
        ) : null}
        {correctionSeriesIsInvalid ? (
          <View className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2">
            <Text className="text-[12px] font-semibold leading-5 text-rose-800">
              The saved voucher series is unavailable. Select another series before submitting.
            </Text>
          </View>
        ) : null}
        {unavailableCorrectionCharges.length > 0 ? (
          <View className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2">
            <Text className="text-[12px] font-semibold leading-5 text-rose-800">
              {unavailableCorrectionCharges.length} saved charge{unavailableCorrectionCharges.length === 1 ? " is" : "s are"} unavailable. Open Additional charges and remove or replace {unavailableCorrectionCharges.length === 1 ? "it" : "them"}.
            </Text>
          </View>
        ) : null}
        {isCorrection && correctionConnectionUnavailable ? (
          <View className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
            <Text className="text-[12px] font-semibold leading-5 text-amber-900">
              {isCheckingCorrectionConnectivity || correctionNetworkOnline === null
                ? "Checking internet connection..."
                : correctionConnectivity
                ? correctionReachabilityMessage(correctionConnectivity)
                : "Checking internet connection..."}
            </Text>
          </View>
        ) : null}

        <View className="mt-4">
          <VoucherPartySelector
            selectedParty={voucherDraft.selectedParty}
            onPress={() => setIsPartyModalOpen(true)}
          />
        </View>
        {isCorrection && correctionCustomerQuery.isFetching ? (
          <Text className="mt-2 text-[12px] text-slate-500">Checking selected customer...</Text>
        ) : null}
        {isCorrection && correctionCustomerQuery.data?.isValid === false ? (
          <View className="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2">
            <Text className="text-[12px] font-semibold leading-5 text-rose-800">
              {correctionCustomerQuery.data.message}
            </Text>
          </View>
        ) : null}
        {isCorrection && correctionCustomerQuery.isError ? (
          <View className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
            <Text className="text-[12px] font-semibold leading-5 text-amber-900">
              We could not validate this customer. Check your internet connection and try again.
            </Text>
          </View>
        ) : null}

        <View className="mt-4">
          <DespatchDetailsSection
            details={voucherDraft.despatchDetails}
            onPress={() => setIsDespatchModalOpen(true)}
          />
        </View>

        <View className="mt-4">
          <SaleOrderItemsSection
            items={voucherDraft.items}
            totals={voucherDraft.itemTotals}
            isItemEditorOpen={Boolean(editingItem)}
            onAddPress={() => setIsProductModalOpen(true)}
            onEdit={(item) => setEditingItemId(item.id)}
            onIncrement={handleIncrementItem}
            onDecrement={handleDecrementItem}
            onRemove={handleRemoveItem}
          />
        </View>

        <View className="mt-4">
          <AdditionalChargesSection
            useSaleOrderCalculation
            companyId={companyId}
            offlineUserId={isOffline ? userId : undefined}
            onlineEnabled={onlineEnabled}
            hasItems={voucherDraft.items.length > 0}
            taxType={voucherDraft.taxType}
            selectedCharges={voucherDraft.additionalCharges}
            totals={voucherDraft.additionalChargeTotals}
            showUnavailableSelected={isCorrection}
            onSave={(charges) =>
              dispatch(setVoucherAdditionalCharges(charges))
            }
          />
        </View>

        <View className="mt-4">
          <SaleNarrationSection
            value={voucherDraft.narration}
            onChangeText={(value) => dispatch(setVoucherNarration(value))}
            onFocus={() => setTimeout(() => formScrollViewRef.current?.scrollToEnd({ animated: true }), 120)}
          />
        </View>

        <View className="mt-4">
          <SaleOrderSummarySection
            itemTotals={voucherDraft.itemTotals}
            additionalChargeTotals={voucherDraft.additionalChargeTotals}
          />
        </View>
      </ScrollView>
      </KeyboardAvoidingView>

      <VoucherSubmitFooter
        actionLabel={isCorrection ? "Save & Submit" : isOffline ? "Save Offline" : "Update sale order"}
        pendingLabel={isCorrection ? "Reconciling and submitting..." : isOffline ? "Saving offline..." : "Updating..."}
        summaryLabel="Final amount"
        summaryValue={voucherDraft.additionalChargeTotals.finalAmount.toFixed(2)}
        isSubmitting={isCorrection || isOffline ? isOfflineSaving : updateSaleOrderMutation.isPending}
        error={
          isCorrection || isOffline
            ? offlineSaveError
            : updateSaleOrderMutation.error
              ? getUpdateErrorMessage(updateSaleOrderMutation.error)
              : ""
        }
        disabled={isUpdateDisabled || isOfflineSaving || (isCorrection && (
          masterMode !== "online" || correctionCustomerQuery.isFetching ||
          correctionConnectionUnavailable || isCheckingCorrectionConnectivity ||
          correctionCustomerQuery.isError || correctionCustomerQuery.data?.isValid === false ||
          correctionSeriesQuery.isLoading || correctionSeriesQuery.isError ||
          correctionChargeQuery.isLoading || correctionChargeQuery.isError ||
          correctionSeriesIsInvalid || unavailableCorrectionCharges.length > 0
        ))}
        onPress={handleUpdateSaleOrder}
      />

      <SaleOrderDespatchModal
        visible={isDespatchModalOpen}
        details={voucherDraft.despatchDetails}
        onClose={() => setIsDespatchModalOpen(false)}
        onSave={(details: SaleOrderDespatchDetails) => {
          dispatch(setVoucherDespatchDetails(details));
          setIsDespatchModalOpen(false);
        }}
      />

      {isCorrection && voucherDraft.selectedSeries ? (
        <VoucherSeriesModal
          visible={isSeriesModalOpen}
          voucherLabel="Sale Order"
          series={correctionSeries}
          selectedSeries={voucherDraft.selectedSeries}
          onClose={() => setIsSeriesModalOpen(false)}
          onConfirm={(series: VoucherSeriesItem) => {
            if (!correctionSeries.some((item) => item._id === series._id)) return;
            dispatch(setVoucherSeries(series));
            setIsSeriesModalOpen(false);
          }}
        />
      ) : null}

      <VoucherPartyModal
        visible={isPartyModalOpen}
        companyId={companyId}
        offlineUserId={isOffline ? userId : undefined}
        onlineEnabled={onlineEnabled}
        selectedParty={voucherDraft.selectedParty}
        onClose={() => setIsPartyModalOpen(false)}
        onConfirm={handleConfirmParty}
      />

      <ProductSelectionModal
        visible={isProductModalOpen}
        companyId={companyId}
        offlineUserId={isOffline ? userId : undefined}
        onlineEnabled={onlineEnabled}
        partyId={voucherDraft.selectedParty?._id ?? ""}
        taxType={voucherDraft.taxType}
        selectedPriceLevel={voucherDraft.selectedPriceLevel}
        items={voucherDraft.items}
        onClose={() => setIsProductModalOpen(false)}
        onConfirm={handleConfirmProducts}
      />

      <SaleOrderItemEditModal
        useSaleOrderCalculation
        visible={Boolean(editingItem)}
        item={editingItem}
        taxType={voucherDraft.taxType}
        onClose={() => setEditingItemId("")}
        onSave={(item) => dispatch(updateVoucherItem(item))}
        onRemove={handleRemoveItem}
      />
    </View>
  );
}
