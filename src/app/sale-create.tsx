import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import { BottomSheetModal } from "@gorhom/bottom-sheet";
import { useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import * as Crypto from "expo-crypto";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { toast } from "sonner-native";

import { ScreenHeader } from "@/components/ScreenHeader";
import { PageError } from "@/components/feedback/PageError";
import { PageLoader } from "@/components/feedback/PageLoader";
import { AdditionalChargesSection } from "@/components/sale-order-create/AdditionalChargesSection";
import { DespatchDetailsSection } from "@/components/sale-order-create/DespatchDetailsSection";
import { SaleOrderDespatchModal } from "@/components/sale-order-create/SaleOrderDespatchModal";
import { SaleItemsSection } from "@/components/sale-create/SaleItemsSection";
import { SaleNarrationSection } from "@/components/sale-create/SaleNarrationSection";
import { SaleProductSelectionModal } from "@/components/sale-create/SaleProductSelectionModal";
import { SaleSummarySection } from "@/components/sale-create/SaleSummarySection";
import { SaleOrderItemEditModal } from "@/components/sale-order-create/SaleOrderItemEditModal";
import { DiscardDraftSheet } from "@/components/voucher-create/DiscardDraftSheet";
import { VoucherCreateHeader } from "@/components/voucher-create/VoucherCreateHeader";
import { VoucherEmptyState } from "@/components/voucher-create/VoucherEmptyState";
import { VoucherErrorState } from "@/components/voucher-create/VoucherErrorState";
import { VoucherLoadingState } from "@/components/voucher-create/VoucherLoadingState";
import { VoucherPartyModal } from "@/components/voucher-create/VoucherPartyModal";
import { VoucherPartySelector } from "@/components/voucher-create/VoucherPartySelector";
import { VoucherSeriesModal } from "@/components/voucher-create/VoucherSeriesModal";
import { VoucherSeriesSelector } from "@/components/voucher-create/VoucherSeriesSelector";
import { VoucherSubmitFooter } from "@/components/voucher-create/VoucherSubmitFooter";
import { QUERY_KEYS } from "@/constants/queryKeys";
import {
  saleDetailQueryKeys,
  saleQueryKeys,
  useCreateSaleMutation,
  useSaleDetailQuery,
  useUpdateSaleMutation,
} from "@/hooks/queries/saleQueries";
import {
  invalidateTodayTransactions,
  useVoucherSeriesListQuery,
  voucherSeriesQueryKeys,
} from "@/hooks/queries/voucherQueries";
import { useGodownListQuery } from "@/hooks/queries/productQueries";
import { useVanAllocationQuery } from "@/hooks/queries/userQueries";
import {
  buildSaleCreatePayload,
  buildSaleUpdatePayload,
  getSaleDraftValidationError,
} from "@/services/sale.service";
import {
  getBackendErrorMessage,
  getTallyModificationMessage,
  getTallyModificationState,
  isTallyAcceptedConflict,
} from "@/utils/tallyProtection";
import {
  removeSalePendingSubmission,
  saveSalePendingSubmission,
  updateSalePendingSubmissionStatus,
} from "@/services/pendingSubmissions/salePendingSubmission.service";
import { subscribeToPendingSubmissionResolution } from "@/services/pendingSubmissions/pendingSubmissionResolutionEvents";
import {
  createVoucherOperationContext,
  isCurrentVoucherOperationContext,
  type VoucherOperationContext,
} from "@/services/voucherOperationContext";
import { store } from "@/store";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import {
  resetSaleDraft,
  clearSaleSubmittedPayload,
  discardSaleEditDraft,
  loadSaleForEdit,
  removeSaleItem,
  setSaleDate,
  setSaleAdditionalCharges,
  setSaleDespatchDetails,
  setSaleDocumentGodown,
  setSaleItems,
  setSaleNarration,
  setSaleParty,
  setSalePriceLevel,
  setSaleSeries,
  setSaleSubmission,
  setSaleSubmissionRecoveryState,
  startSaleDraft,
  updateSaleItem,
} from "@/store/saleDraftSlice";
import type { Party } from "@/types/party";
import type { SaleItem, SaleMode } from "@/types/sale";
import type { VoucherSeriesItem } from "@/types/voucher";
import { getTodayDateString, resolveSaleTaxType } from "@/utils/voucher";

function getCreateErrorMessage(error: unknown): string {
  if (isAxiosError(error) && error.response?.data?.message) {
    return error.response.data.message;
  }
  return error instanceof Error ? error.message : "Failed to create sale";
}

function getUpdateErrorMessage(error: unknown): string {
  if (isAxiosError(error) && error.response?.data?.message) {
    return error.response.data.message;
  }
  return error instanceof Error ? error.message : "Failed to update sale";
}

const SALE_PARTY_CHANGE_BLOCKED_RECEIPT_ALLOCATED =
  "SALE_PARTY_CHANGE_BLOCKED_RECEIPT_ALLOCATED";

function isVoucherContextActive(context: VoucherOperationContext): boolean {
  const currentState = store.getState();
  return isCurrentVoucherOperationContext(
    context,
    currentState.auth.user?._id,
    currentState.company.selectedCompany?._id,
  );
}

function isSalePartyAllocationConflict(error: unknown): boolean {
  return (
    isAxiosError(error) &&
    error.response?.status === 409 &&
    error.response.data?.code === SALE_PARTY_CHANGE_BLOCKED_RECEIPT_ALLOCATED
  );
}

export default function SaleCreateScreen() {
  const params = useLocalSearchParams<{ id?: string; saleMode?: string }>();
  const saleMode: SaleMode =
    params.saleMode === "van_sale" ? "van_sale" : "sale";

  return <SaleCreateForm saleMode={saleMode} />;
}

function SaleCreateForm({ saleMode }: { saleMode: SaleMode }) {
  const params = useLocalSearchParams<{ id?: string; mode?: string }>();
  const router = useRouter();
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  const formScrollViewRef = useRef<ScrollView>(null);
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);
  const dispatch = useAppDispatch();
  const selectedCompany = useAppSelector(
    (state) => state.company.selectedCompany,
  );
  const userId = useAppSelector((state) => state.auth.user?._id ?? "");
  const isVanSale = saleMode === "van_sale";
  const saleDraft = useAppSelector((state) =>
    isVanSale ? state.saleDraft.vanSale : state.saleDraft.sale,
  );
  const companyId = selectedCompany?._id ?? "";
  const appMode = useAppSelector((state) => state.appMode);
  const isOfflineSession = useAppSelector((state) => state.auth.isOfflineSession);
  const isOffline =
    isOfflineSession ||
    (appMode.mode === "offline" && appMode.userId === userId && appMode.companyId === companyId);
  const saleId = params.id ?? "";
  // Passing an ID is enough to opt in, which also makes a manually opened
  // edit URL safe if its `mode` parameter was omitted.
  const isEditMode = params.mode === "edit" || Boolean(saleId);
  const frozenPayload = saleDraft.submittedPayload;
  const isDraftLocked = !isEditMode && frozenPayload !== null;
  const [isSeriesModalOpen, setIsSeriesModalOpen] = useState(false);
  const [isPartyModalOpen, setIsPartyModalOpen] = useState(false);
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const [isDespatchModalOpen, setIsDespatchModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<SaleItem | null>(null);
  // React Query state updates after the event handler, so this also blocks two
  // taps that happen before `isPending` can update the button.
  const isSubmittingRef = useRef(false);
  const didSuccessfullyUpdateRef = useRef(false);
  const isBackConfirmedRef = useRef(false);
  const discardDraftSheetRef = useRef<BottomSheetModal>(null);
  const pendingBackActionRef = useRef<(() => void) | null>(null);
  const createSaleMutation = useCreateSaleMutation();
  const updateSaleMutation = useUpdateSaleMutation();
  const saleQuery = useSaleDetailQuery(saleId, companyId, isEditMode);
  const vanAllocationQuery = useVanAllocationQuery(
    userId,
    companyId,
    isVanSale && !isEditMode && !isOffline,
  );
  const vanGodownsQuery = useGodownListQuery(
    companyId,
    isVanSale && !isOffline,
  );
  const allocatedVanGodownId = vanAllocationQuery.data?.vanGodownId ?? null;
  const allocatedVanGodownName = vanGodownsQuery.data?.find(
    (godown) => godown.id === allocatedVanGodownId,
  )?.label;

  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", () => setIsKeyboardVisible(true));
    const hidden = Keyboard.addListener("keyboardDidHide", () => setIsKeyboardVisible(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  const seriesQuery = useVoucherSeriesListQuery(
    companyId,
    isVanSale ? "vanSale" : "sale",
    Boolean(companyId) && !isEditMode,
  );
  const series = useMemo(
    () => seriesQuery.data?.series ?? [],
    [seriesQuery.data],
  );

  useEffect(() => {
    // A new route session must be treated as unfinished until its update succeeds.
    didSuccessfullyUpdateRef.current = false;
  }, [isEditMode, saleId]);

  const discardAbandonedEditDraft = useCallback(() => {
    if (
      !isEditMode ||
      !saleId ||
      didSuccessfullyUpdateRef.current
    ) {
      return;
    }

    // The reducer checks the current ID atomically, so a removed Sale A route
    // cannot clear an edit draft that Sale B has already loaded.
    dispatch(discardSaleEditDraft(saleId));
  }, [dispatch, isEditMode, saleId]);

  useEffect(() => {
    if (!isEditMode || !saleId) return;

    // This runs only when this route is removed (Back, a native gesture, or
    // another navigation action). It intentionally does not run on blur, so
    // future child Sale routes can keep the active edit draft.
    return navigation.addListener("beforeRemove", discardAbandonedEditDraft);
  }, [discardAbandonedEditDraft, isEditMode, navigation, saleId]);

  useEffect(() => {
    if (isEditMode) return;

    return navigation.addListener("beforeRemove", (event) => {
      if (isBackConfirmedRef.current) return;

      event.preventDefault();
      pendingBackActionRef.current = () => {
        isBackConfirmedRef.current = true;
        navigation.dispatch(event.data.action);
      };
      discardDraftSheetRef.current?.present();
    });
  }, [isEditMode, navigation]);

  const handleScreenBack = () => {
    discardAbandonedEditDraft();
    router.back();
  };

  useEffect(() => {
    if (isEditMode) return;
    if (!companyId) {
      dispatch(resetSaleDraft(saleMode));
      return;
    }

    dispatch(
      startSaleDraft({
        saleMode,
        value: {
          companyId,
          transactionDate: getTodayDateString(),
        },
      }),
    );

    // Child Sale routes can preserve this header later. Leaving this screen
    // discards unfinished values until draft persistence is an approved phase.
    return () => {
      dispatch(resetSaleDraft(saleMode));
    };
  }, [companyId, dispatch, isEditMode, saleMode]);

  useEffect(() => {
    if (
      isEditMode ||
      !isVanSale ||
      !companyId ||
      !allocatedVanGodownId ||
      !vanAllocationQuery.isSuccess
    ) {
      return;
    }

    // An editable draft tied to a previous Van must not silently switch stock
    // locations. Frozen retries keep their original payload for recovery.
    if (
      saleDraft.documentGodownId &&
      saleDraft.documentGodownId !== allocatedVanGodownId &&
      !frozenPayload
    ) {
      dispatch(resetSaleDraft("van_sale"));
      dispatch(
        startSaleDraft({
          saleMode: "van_sale",
          value: { companyId, transactionDate: getTodayDateString() },
        }),
      );
    }

    if (!frozenPayload) {
      dispatch(
        setSaleDocumentGodown({
          saleMode: "van_sale",
          value: allocatedVanGodownId,
        }),
      );
    }
  }, [
    allocatedVanGodownId,
    companyId,
    dispatch,
    frozenPayload,
    isVanSale,
    isEditMode,
    saleDraft.documentGodownId,
    vanAllocationQuery.isSuccess,
  ]);

  useEffect(() => {
    if (!isEditMode || !saleQuery.data || !companyId || saleQuery.isFetching) return;
    const state = getTallyModificationState(
      saleQuery.data.tally_ref,
      saleQuery.data.status === "active",
    );
    if (state !== "allowed") {
      dispatch(discardSaleEditDraft(saleId));
      return;
    }
    dispatch(
      loadSaleForEdit({
        saleMode,
        value: { companyId, sale: saleQuery.data },
      }),
    );
  }, [companyId, dispatch, isEditMode, saleId, saleMode, saleQuery.data, saleQuery.isFetching]);

  useEffect(() => {
    if (isEditMode) return;
    const draftMatchesCompany = saleDraft.companyId === companyId;
    if (!companyId || !draftMatchesCompany || !seriesQuery.isSuccess || isDraftLocked) return;

    if (series.length === 0) {
      if (saleDraft.selectedSeries) {
        dispatch(setSaleSeries({ saleMode, value: null }));
      }
      return;
    }

    const selectedStillExists = series.some(
      (item) => item._id === saleDraft.selectedSeries?._id,
    );
    if (selectedStillExists) return;

    const defaultSeries =
      series.find((item) => item.currentlySelected || item.isDefault) ??
      series[0];
    dispatch(setSaleSeries({ saleMode, value: defaultSeries }));
  }, [companyId, dispatch, isDraftLocked, isEditMode, saleDraft.companyId, saleDraft.selectedSeries, saleMode, series, seriesQuery.isSuccess]);

  useEffect(() => {
    const context = createVoucherOperationContext(userId, companyId);
    return subscribeToPendingSubmissionResolution((event) => {
      if (!isVoucherContextActive(context)) return;
      if (
        event.transactionType !== (isVanSale ? "van_sale" : "sale") ||
        event.userId !== userId ||
        event.companyId !== companyId ||
        event.requestId !== frozenPayload?.request_id
      ) {
        return;
      }

      dispatch(resetSaleDraft(saleMode));
      toast.success(`${isVanSale ? "Van Sale" : "Sale"} was confirmed in the background.`);
    });
  }, [companyId, dispatch, frozenPayload?.request_id, isVanSale, saleMode, userId]);

  const handleConfirmSeries = (nextSeries: VoucherSeriesItem) => {
    dispatch(setSaleSeries({ saleMode, value: nextSeries }));
    setIsSeriesModalOpen(false);
  };

  const handleConfirmParty = (party: Party) => {
    dispatch(
      setSaleParty({
        saleMode,
        value: {
          party,
          taxType: resolveSaleTaxType(selectedCompany?.state, party.state),
        },
      }),
    );
    setIsPartyModalOpen(false);
  };

  const markRecoverableCreateFailure = async (
    requestId: string,
    state: "uncertain" | "conflict",
    context: VoucherOperationContext,
  ) => {
    if (!isVoucherContextActive(context)) return;
    dispatch(setSaleSubmissionRecoveryState({ saleMode, value: state }));
    try {
      await updateSalePendingSubmissionStatus(
        userId,
        companyId,
        requestId,
        state,
        saleMode,
      );
    } catch {
      if (isVoucherContextActive(context)) {
        toast.error("Sale stays locked, but pending submission status could not be updated.");
      }
    }
  };

  const submitFrozenSalePayload = async (
    payload: NonNullable<typeof frozenPayload>,
  ) => {
    const context = createVoucherOperationContext(userId, companyId);
    try {
      // Every Create POST has a durable, exact-body retry record first.
      await saveSalePendingSubmission({
        userId,
        companyId,
        payload,
        status: "uncertain",
      });
      if (!isVoucherContextActive(context)) return;
      dispatch(setSaleSubmissionRecoveryState({ saleMode, value: "submitting" }));
    } catch {
      if (!isVoucherContextActive(context)) return;
      dispatch(setSaleSubmissionRecoveryState({ saleMode, value: "uncertain" }));
      toast.error("Sale was not sent because safe retry storage is unavailable.");
      return;
    }

    try {
      const response = await createSaleMutation.mutateAsync({ companyId, payload });
      if (!isVoucherContextActive(context)) return;
      try {
        await removeSalePendingSubmission(userId, companyId, payload.request_id, saleMode);
      } catch {
        if (isVoucherContextActive(context)) {
          toast.error("Sale was saved, but pending submission cleanup must be retried.");
        }
      }

      if (!isVoucherContextActive(context)) {
        // A company or account change can happen while cleanup is waiting for
        // storage. Put the exact original record back so its recovery data is
        // still available in the context where this Sale was submitted.
        await saveSalePendingSubmission({
          userId,
          companyId,
          payload,
          status: "uncertain",
        }).catch(() => undefined);
        return;
      }

      await Promise.all([
        // Product rows contain stock balances, which changed on the server.
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.products }),
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.parties }),
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.outstanding }),
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.cashBank }),
        queryClient.invalidateQueries({
          queryKey: voucherSeriesQueryKeys.list(companyId, isVanSale ? "vanSale" : "sale"),
        }),
        // Today's Transactions and Daybook both read this voucher timeline.
        queryClient.invalidateQueries({
          queryKey: ["daybook", companyId],
        }),
        invalidateTodayTransactions(queryClient, companyId),
      ]);

      if (!isVoucherContextActive(context)) return;

      const voucherNumber = response.data?.sale?.voucher_number;
      toast.success(
        response.idempotent_replay
          ? voucherNumber
            ? `${isVanSale ? "Van Sale" : "Sale"} ${voucherNumber} recovered successfully`
            : `${isVanSale ? "Van Sale" : "Sale"} recovered successfully`
          : voucherNumber
            ? `${isVanSale ? "Van Sale" : "Sale"} ${voucherNumber} created`
            : `${isVanSale ? "Van Sale" : "Sale"} created`,
      );
      dispatch(resetSaleDraft(saleMode));
      setEditingItem(null);
      setIsProductModalOpen(false);
      setIsDespatchModalOpen(false);
      setIsPartyModalOpen(false);
      setIsSeriesModalOpen(false);
      // A successful create is not an abandoned draft, so its redirect must
      // bypass the Back-only discard warning.
      isBackConfirmedRef.current = true;
      const saleId = response.data?.sale?._id;
      const createdSale = response.data?.sale;
      if (saleId && createdSale) {
        // There is no Sale GET-detail endpoint yet, so retain the server's
        // persisted response in React Query for the immediate detail route.
        queryClient.setQueryData(
          saleDetailQueryKeys.detail(companyId, saleId),
          createdSale,
        );
        router.replace({ pathname: "/sale-detail", params: { id: saleId } });
      } else {
        router.replace("/(app)/home");
      }
    } catch (error) {
      if (!isVoucherContextActive(context)) return;
      const status = isAxiosError(error) ? error.response?.status : undefined;

      if (status === 409) {
        await markRecoverableCreateFailure(payload.request_id, "conflict", context);
        if (!isVoucherContextActive(context)) return;
        toast.error("This request ID belongs to a different Sale. Start a new Sale to continue.");
        return;
      }

      const isDefinitiveClientFailure =
        status !== undefined &&
        status >= 400 &&
        status < 500 &&
        status !== 408 &&
        status !== 401 &&
        status !== 403;
      if (isDefinitiveClientFailure) {
        try {
          await removeSalePendingSubmission(userId, companyId, payload.request_id, saleMode);
        } catch {
          if (isVoucherContextActive(context)) {
            toast.error("Could not clear the local retry record.");
          }
        }
        if (!isVoucherContextActive(context)) return;
        dispatch(clearSaleSubmittedPayload({ saleMode, value: undefined }));
        toast.error(getCreateErrorMessage(error));
        return;
      }

      await markRecoverableCreateFailure(payload.request_id, "uncertain", context);
      if (!isVoucherContextActive(context)) return;
      toast.error("Unable to confirm whether the Sale was saved. Retry uses the same request.");
    }
  };

  const handleCreateSale = async () => {
    if (isSubmittingRef.current || createSaleMutation.isPending || !userId) return;

    isSubmittingRef.current = true;
    try {
      if (frozenPayload) {
        await submitFrozenSalePayload(frozenPayload);
        return;
      }

      if (isVanSale) {
        const latestAllocation = await vanAllocationQuery.refetch();
        const latestGodownId = latestAllocation.data?.vanGodownId ?? null;
        if (!latestAllocation.isSuccess || !latestGodownId) {
          toast.error("Could not confirm the current Van allocation.");
          return;
        }
        if (latestGodownId !== saleDraft.documentGodownId) {
          // A draft may have been built against an old Van allocation while
          // this screen was open. It cannot be submitted against new stock.
          dispatch(resetSaleDraft("van_sale"));
          dispatch(
            startSaleDraft({
              saleMode: "van_sale",
              value: { companyId, transactionDate: getTodayDateString() },
            }),
          );
          dispatch(
            setSaleDocumentGodown({
              saleMode: "van_sale",
              value: latestGodownId,
            }),
          );
          toast.error("Your Van allocation changed. Start a new Van Sale.");
          return;
        }
      }

      const validationError = getSaleDraftValidationError(companyId, saleDraft);
      if (validationError) {
        toast.error(validationError);
        return;
      }

      const selectedSeries = saleDraft.selectedSeries;
      if (!selectedSeries) return;

      const requestId = saleDraft.request_id ?? Crypto.randomUUID();
      const payload = buildSaleCreatePayload({
        ...saleDraft,
        selectedSeries,
        request_id: requestId,
      });
      dispatch(
        setSaleSubmission({
          saleMode,
          value: { request_id: requestId, submittedPayload: payload },
        }),
      );
      await submitFrozenSalePayload(payload);
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleUpdateSale = async () => {
    if (
      isSubmittingRef.current ||
      updateSaleMutation.isPending ||
      !saleId ||
      !companyId
    ) {
      return;
    }

    const validationError = getSaleDraftValidationError(
      companyId,
      saleDraft,
      false,
    );
    if (validationError) {
      toast.error(validationError);
      return;
    }

    const latest = await saleQuery.refetch();
    const tallyState = getTallyModificationState(
      latest.data?.tally_ref,
      latest.data?.status === "active",
    );
    if (tallyState !== "allowed") {
      dispatch(discardSaleEditDraft(saleId));
      toast.error(getTallyModificationMessage(tallyState));
      router.replace({ pathname: "/sale-detail", params: { id: saleId } });
      return;
    }

    isSubmittingRef.current = true;
    try {
      const response = await updateSaleMutation.mutateAsync({
        saleId,
        companyId,
        payload: buildSaleUpdatePayload(saleDraft),
      });
      const updatedSale = response.data?.sale;
      if (updatedSale) {
        queryClient.setQueryData(
          saleDetailQueryKeys.detail(companyId, saleId),
          updatedSale,
        );
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: saleQueryKeys.all }),
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.products }),
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.parties }),
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.outstanding }),
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.cashBank }),
        queryClient.invalidateQueries({ queryKey: ["daybook", companyId] }),
        invalidateTodayTransactions(queryClient, companyId),
        queryClient.invalidateQueries({
          queryKey: ["vouchers", companyId, "sale"],
        }),
      ]);
      toast.success(
        updatedSale?.voucher_number
          ? `${isVanSale ? "Van Sale" : "Sale"} ${updatedSale.voucher_number} updated`
          : `${isVanSale ? "Van Sale" : "Sale"} updated`,
      );
      didSuccessfullyUpdateRef.current = true;
      dispatch(resetSaleDraft(saleMode));
      router.replace({ pathname: "/sale-detail", params: { id: saleId } });
    } catch (error) {
      // Keep the loaded edit draft intact so backend errors can be corrected.
      if (isSalePartyAllocationConflict(error)) {
        // A Receipt can be allocated after this screen loaded. Refresh only
        // server state; the Redux edit draft remains available for correction.
        await saleQuery.refetch();
        toast.error(
          "Customer cannot be changed because a receipt has been allocated to this sale.",
        );
      } else if (isTallyAcceptedConflict(error)) {
        await Promise.all([
          saleQuery.refetch(),
          queryClient.invalidateQueries({ queryKey: saleQueryKeys.all }),
          queryClient.invalidateQueries({ queryKey: ["daybook", companyId] }),
        ]);
        dispatch(discardSaleEditDraft(saleId));
        router.replace({ pathname: "/sale-detail", params: { id: saleId } });
      }
      toast.error(getBackendErrorMessage(error, getUpdateErrorMessage(error)));
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const isSubmitDisabled =
    !companyId ||
    (!isEditMode && !saleDraft.selectedSeries) ||
    !saleDraft.transactionDate ||
    !saleDraft.selectedParty ||
    saleDraft.items.length === 0;

  if (isVanSale && isOffline) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Van Sale" showBack />
        <View className="flex-1 items-center justify-center px-6">
          <PageError
            title="Van Sale is available online only"
            description="Switch to Online mode to confirm your current Van allocation."
            onRetry={() => router.back()}
          />
        </View>
      </View>
    );
  }

  if (isVanSale && !isEditMode && (vanAllocationQuery.isLoading || vanGodownsQuery.isLoading)) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Van Sale" showBack />
        <PageLoader message="Confirming Van allocation..." />
      </View>
    );
  }

  if (isVanSale && !isEditMode && (!vanAllocationQuery.isSuccess || !allocatedVanGodownId)) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Van Sale" showBack />
        <View className="flex-1 items-center justify-center px-6">
          <PageError
            title="Van allocation is unavailable"
            description="A current Van allocation is required before creating a Van Sale."
            onRetry={() => void vanAllocationQuery.refetch()}
          />
        </View>
      </View>
    );
  }

  if (
    isVanSale &&
    !isEditMode &&
    !frozenPayload &&
    saleDraft.documentGodownId !== allocatedVanGodownId
  ) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Van Sale" showBack />
        <PageLoader message="Preparing Van Sale..." />
      </View>
    );
  }

  if (isEditMode && (!saleId || !companyId)) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Edit Sale" onBack={handleScreenBack} />
        <View className="flex-1 items-center justify-center px-6">
          <PageError
            title="Sale is not available"
            description="Open the Sale again from its detail screen."
            onRetry={handleScreenBack}
          />
        </View>
      </View>
    );
  }

  if (isEditMode && saleQuery.isLoading) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Edit Sale" onBack={handleScreenBack} />
        <PageLoader message="Loading sale..." />
      </View>
    );
  }

  if (isEditMode && saleQuery.isFetching) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Edit Sale" onBack={handleScreenBack} />
        <PageLoader message="Verifying Tally acknowledgement..." />
      </View>
    );
  }

  if (isEditMode && (saleQuery.isError || !saleQuery.data)) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Edit Sale" onBack={handleScreenBack} />
        <PageError
          title="Could not load sale"
          description="The Sale may be unavailable or you may not have access."
          onRetry={() => void saleQuery.refetch()}
        />
      </View>
    );
  }

  const loadedSale = saleQuery.data;
  const isPartyLockedByReceipt =
    isEditMode && Boolean(loadedSale?.has_active_receipt_allocation);

  if (
    isEditMode &&
    loadedSale &&
    (loadedSale.status === "cancelled" ||
      getTallyModificationState(loadedSale.tally_ref, loadedSale.status === "active") !== "allowed")
  ) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Edit Sale" onBack={handleScreenBack} />
        <View className="flex-1 items-center justify-center px-6">
          <PageError
            title="This Sale cannot be edited"
            description={
              loadedSale.status === "cancelled"
                ? "Cancelled Sales cannot be changed."
                : getTallyModificationMessage(
                    getTallyModificationState(loadedSale.tally_ref, loadedSale.status === "active"),
                  )
            }
            onRetry={handleScreenBack}
          />
        </View>
      </View>
    );
  }

  const isEditDraftReady =
    !isEditMode ||
    (saleDraft.companyId === companyId && saleDraft.editingSaleId === saleId);

  if (!isEditDraftReady) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Edit Sale" />
        <PageLoader message="Preparing sale..." />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-slate-50">
      <ScreenHeader
        title={isEditMode ? `Edit ${isVanSale ? "Van Sale" : "Sale"}` : isVanSale ? "Create Van Sale" : "Create Sale"}
        onBack={isEditMode ? handleScreenBack : undefined}
      />

      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
      <ScrollView
        ref={formScrollViewRef}
        className="flex-1 px-4 pt-3"
        contentContainerStyle={{ paddingBottom: isKeyboardVisible ? 250 : 60 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <VoucherCreateHeader
          title={isVanSale ? "Van Sale" : "Sale"}
          description={
            isEditMode
              ? `Update the ${isVanSale ? "Van Sale" : "Sale"} details. Voucher identity cannot change.`
              : isVanSale
                ? "Choose the transaction date and Van Sale voucher number."
                : "Choose the transaction date and voucher number."
          }
          transactionDate={saleDraft.transactionDate}
          onTransactionDateChange={(date) => dispatch(setSaleDate({ saleMode, value: date }))}
          isDateDisabled={!companyId || isDraftLocked}
        >
          {isEditMode && saleDraft.selectedSeries ? (
            <VoucherSeriesSelector
              selectedSeries={saleDraft.selectedSeries}
              displayNumber={saleQuery.data?.voucher_number}
              disabled
              onPress={() => undefined}
            />
          ) : !companyId ? (
            <VoucherEmptyState message="Select a company first to load sale voucher series." />
          ) : seriesQuery.isLoading ? (
            <VoucherLoadingState message="Loading voucher series..." />
          ) : seriesQuery.isError ? (
            <VoucherErrorState
              message="Unable to load voucher series right now."
              onRetry={() => void seriesQuery.refetch()}
            />
          ) : !saleDraft.selectedSeries ? (
            <VoucherEmptyState message="No sale voucher series were found for this company." />
          ) : (
            <VoucherSeriesSelector
              selectedSeries={saleDraft.selectedSeries}
              onPress={() => {
                if (!isDraftLocked) setIsSeriesModalOpen(true);
              }}
            />
          )}
        </VoucherCreateHeader>

        {isVanSale ? (
          <View className="mt-4 rounded-2xl bg-[#EAF2F8] px-4 py-3.5">
            <Text className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Van Godown
            </Text>
            <Text className="mt-1 text-[15px] font-bold text-[#134074]">
              {isEditMode
                ? saleQuery.data?.godown_name || `Godown ${saleDraft.documentGodownId}`
                : allocatedVanGodownName || `Godown ${allocatedVanGodownId}`}
            </Text>
          </View>
        ) : null}

        <View className="mt-4">
          <VoucherPartySelector
            selectedParty={saleDraft.selectedParty}
            disabled={!companyId || isDraftLocked}
            locked={isPartyLockedByReceipt}
            lockedMessage="Customer cannot be changed because a receipt has been allocated to this sale."
            onPress={() => setIsPartyModalOpen(true)}
          />
        </View>

        <View className="mt-4">
          <SaleItemsSection
            items={saleDraft.items}
            totals={saleDraft.itemTotals}
            disabled={!companyId || !saleDraft.selectedParty || isDraftLocked}
            isItemEditorOpen={Boolean(editingItem)}
            onAddPress={() => setIsProductModalOpen(true)}
            onEdit={setEditingItem}
            onRemove={(itemId) => dispatch(removeSaleItem({ saleMode, value: itemId }))}
          />
        </View>

        <Text className="ml-1 mt-6 text-[11px] font-bold uppercase tracking-wider text-slate-500">
          Optional details
        </Text>

        <View className="mt-3">
          <DespatchDetailsSection
            details={saleDraft.despatchDetails}
            disabled={!companyId || isDraftLocked}
            onPress={() => setIsDespatchModalOpen(true)}
          />
        </View>

        <View className="mt-3">
          <AdditionalChargesSection
            companyId={companyId}
            hasItems={saleDraft.items.length > 0}
            taxType={saleDraft.taxType}
            selectedCharges={saleDraft.additionalCharges}
            totals={saleDraft.additionalChargeTotals}
            disabled={isDraftLocked}
            onSave={(charges) => dispatch(setSaleAdditionalCharges({ saleMode, value: charges }))}
          />
        </View>

        <View className="mt-3">
          <SaleNarrationSection
            value={saleDraft.narration}
            disabled={!companyId || isDraftLocked}
            onChangeText={(value) => dispatch(setSaleNarration({ saleMode, value }))}
            onFocus={() => setTimeout(() => formScrollViewRef.current?.scrollToEnd({ animated: true }), 120)}
          />
        </View>

        <View className="mt-6">
          <SaleSummarySection
            totals={saleDraft.itemTotals}
            additionalChargeTotals={saleDraft.additionalChargeTotals}
          />
        </View>
      </ScrollView>
      </KeyboardAvoidingView>

      <VoucherSubmitFooter
        actionLabel={isEditMode ? `Update ${isVanSale ? "Van Sale" : "Sale"}` : frozenPayload ? `Retry ${isVanSale ? "Van Sale" : "Sale"}` : `Create ${isVanSale ? "Van Sale" : "Sale"}`}
        pendingLabel={isEditMode ? "Updating..." : "Creating..."}
        summaryLabel="Final amount"
        summaryValue={saleDraft.additionalChargeTotals.finalAmount.toFixed(2)}
        isSubmitting={
          isEditMode
            ? updateSaleMutation.isPending
            : createSaleMutation.isPending
        }
        error={
          isEditMode
            ? updateSaleMutation.error
              ? getUpdateErrorMessage(updateSaleMutation.error)
              : ""
            : createSaleMutation.error
              ? getCreateErrorMessage(createSaleMutation.error)
              : ""
        }
        disabled={isSubmitDisabled}
        onPress={() =>
          void (isEditMode ? handleUpdateSale() : handleCreateSale())
        }
      />

      {saleDraft.selectedSeries ? (
        <VoucherSeriesModal
          visible={isSeriesModalOpen}
          voucherLabel={isVanSale ? "Van Sale" : "Sale"}
          series={series}
          selectedSeries={saleDraft.selectedSeries}
          onClose={() => setIsSeriesModalOpen(false)}
          onConfirm={handleConfirmSeries}
        />
      ) : null}

      <VoucherPartyModal
        visible={isPartyModalOpen}
        companyId={companyId}
        selectedParty={saleDraft.selectedParty}
        onClose={() => setIsPartyModalOpen(false)}
        onConfirm={handleConfirmParty}
      />

      <SaleProductSelectionModal
        visible={isProductModalOpen}
        companyId={companyId}
        partyId={saleDraft.selectedParty?._id ?? ""}
        taxType={saleDraft.taxType}
        items={saleDraft.items}
        selectedPriceLevel={saleDraft.selectedPriceLevel}
        saleMode={saleMode}
        documentGodownId={saleDraft.documentGodownId}
        saleId={isVanSale && isEditMode ? saleId : ""}
        onClose={() => setIsProductModalOpen(false)}
        onPriceLevelChange={(priceLevel) => {
          // This changes only the Sale header choice. Carted rows keep their
          // resolved rate and their own price-level snapshot.
          dispatch(setSalePriceLevel({ saleMode, value: priceLevel }));
        }}
        onCartChange={(items) => {
          dispatch(setSaleItems({ saleMode, value: items }));
        }}
        onCartAddition={(items, priceLevel) => {
          if (priceLevel?._id !== saleDraft.selectedPriceLevel?._id) {
            dispatch(setSalePriceLevel({ saleMode, value: priceLevel }));
          }
          dispatch(setSaleItems({ saleMode, value: items }));
        }}
        preserveBilledQtyOnActualChange={isEditMode}
      />

      <SaleOrderDespatchModal
        visible={isDespatchModalOpen}
        details={saleDraft.despatchDetails}
        onClose={() => setIsDespatchModalOpen(false)}
        onSave={(details) => {
          dispatch(setSaleDespatchDetails({ saleMode, value: details }));
          setIsDespatchModalOpen(false);
        }}
      />

      <SaleOrderItemEditModal
        visible={Boolean(editingItem)}
        item={editingItem}
        taxType={saleDraft.taxType}
        onClose={() => setEditingItem(null)}
        onRemove={(itemId) => {
          dispatch(removeSaleItem({ saleMode, value: itemId }));
          setEditingItem(null);
        }}
        onSave={(item) => dispatch(updateSaleItem({ saleMode, value: item as SaleItem }))}
        preserveBilledQtyOnActualChange={isEditMode}
      />
      <DiscardDraftSheet
        sheetRef={discardDraftSheetRef}
        voucherLabel={isVanSale ? "Van Sale" : "Sale"}
        onConfirm={() => pendingBackActionRef.current?.()}
      />
    </View>
  );
}
