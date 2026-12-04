import { useEffect, useMemo, useState } from "react";
import { useLocalSearchParams } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Building2, Check, ChevronDown, Store, Truck } from "lucide-react-native";
import { isAxiosError } from "axios";
import { toast } from "sonner-native";
import { Feather } from "@expo/vector-icons";

import { ScreenHeader } from "@/components/ScreenHeader";
import { PageError } from "@/components/feedback/PageError";
import { PageLoader } from "@/components/feedback/PageLoader";
import { QUERY_KEYS } from "@/constants/queryKeys";
import { useAuthorizedCompaniesQuery } from "@/hooks/queries/useAuthorizedCompaniesQuery";
import { useGodownListQuery } from "@/hooks/queries/productQueries";
import {
  invalidateVanSaleProductQueries,
  useVanAllocationQuery,
  vanAllocationQueryKeys,
} from "@/hooks/queries/userQueries";
import { userService } from "@/services/user.service";
import { getVanChoiceState, getVanCompanies } from "@/services/userVanAllocation";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import { resetSaleDraft } from "@/store/saleDraftSlice";

function errorMessage(error: unknown): string {
  if (isAxiosError(error) && typeof error.response?.data?.message === "string") {
    return error.response.data.message;
  }
  return error instanceof Error ? error.message : "Could not update Van allocation. Please try again.";
}

export default function UserVanScreen() {
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const staffId = typeof params.id === "string" ? params.id : params.id?.[0];
  const dispatch = useAppDispatch();
  const isAdmin = useAppSelector((state) => state.auth.user?.role === "admin");
  const isStaff = useAppSelector((state) => state.auth.user?.role === "staff");
  const currentUserId = useAppSelector((state) => state.auth.user?._id ?? "");
  const hasFrozenVanSubmission = useAppSelector(
    (state) => state.saleDraft.vanSale.submittedPayload !== null,
  );
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [selectedGodownId, setSelectedGodownId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [companyPickerOpen, setCompanyPickerOpen] = useState(false);

  const userQuery = useQuery({
    queryKey: [...QUERY_KEYS.users, staffId],
    queryFn: () => userService.getUserById(staffId as string),
    enabled: isAdmin && Boolean(staffId),
  });
  // A staff member's company allocation is their existing Van Sale permission.
  // The backend verifies that allocation again before it accepts a change.
  const canManageThisAllocation = staffId ? isAdmin : isAdmin || isStaff;
  const companiesQuery = useAuthorizedCompaniesQuery(canManageThisAllocation);
  const allocationsQuery = useQuery({
    queryKey: [...QUERY_KEYS.users, staffId, "companies"],
    queryFn: () => userService.getStaffCompanies(staffId as string),
    enabled: isAdmin && Boolean(staffId),
  });

  const companies = useMemo(() => getVanCompanies(
    companiesQuery.data ?? [],
    staffId ? allocationsQuery.data ?? [] : undefined,
  ), [companiesQuery.data, allocationsQuery.data, staffId]);
  const baseReady = companiesQuery.isSuccess && !companiesQuery.isFetching && (!staffId ||
    (userQuery.isSuccess && !userQuery.isFetching &&
      allocationsQuery.isSuccess && !allocationsQuery.isFetching));

  useEffect(() => {
    if (!baseReady || companies.some((company) => company._id === companyId)) return;
    setCompanyId(companies[0]?._id ?? null);
    setSelectedGodownId(null);
    setSaveError("");
  }, [baseReady, companies, companyId]);

  const hasCompany = companies.some((company) => company._id === companyId);
  const activeCompanyId = hasCompany ? companyId ?? "" : "";
  const allocationUserId = staffId ?? currentUserId;
  const vanQueryKey = vanAllocationQueryKeys.current(
    allocationUserId,
    activeCompanyId,
  );
  const vanQuery = useVanAllocationQuery(
    allocationUserId,
    activeCompanyId,
    canManageThisAllocation && baseReady && Boolean(activeCompanyId),
    staffId,
  );
  const godownsQuery = useGodownListQuery(
    activeCompanyId,
    canManageThisAllocation && baseReady && Boolean(activeCompanyId),
  );

  useEffect(() => {
    if (vanQuery.isSuccess && godownsQuery.isSuccess) {
      setSelectedGodownId(vanQuery.data.vanGodownId);
    }
  }, [activeCompanyId, vanQuery.isSuccess, vanQuery.data?.vanGodownId, godownsQuery.isSuccess]);

  const savedGodownId = vanQuery.data?.vanGodownId ?? null;
  const godowns = godownsQuery.data ?? [];
  const choice = getVanChoiceState(savedGodownId, selectedGodownId, godowns);
  const detailReady = vanQuery.isSuccess && !vanQuery.isFetching &&
    godownsQuery.isSuccess && !godownsQuery.isFetching;
  const companyName = companies.find((company) => company._id === activeCompanyId)?.name ?? "Select company";
  const savedVanName = godowns.find((godown) => godown.id === savedGodownId)?.label;

  const handleSubmit = async (remove: boolean) => {
    if (!activeCompanyId || isSaving || !detailReady ||
        (remove ? !choice.canRemove : !choice.canSave || !selectedGodownId)) return;
    setIsSaving(true);
    setSaveError("");
    let clearedVanDraft = false;
    try {
      const result = remove
        ? await userService.removeVanAllocation(activeCompanyId, staffId)
        : await userService.setVanAllocation(activeCompanyId, selectedGodownId as string, staffId);
      queryClient.setQueryData(vanQueryKey, result);
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: vanQueryKey }),
        invalidateVanSaleProductQueries(queryClient, activeCompanyId),
      ]);
      // Only the affected user's Van draft becomes unsafe. Pending submission
      // records keep their frozen request body for read-only reconciliation.
      if (
        allocationUserId === currentUserId &&
        result.vanGodownId !== savedGodownId &&
        !hasFrozenVanSubmission
      ) {
        dispatch(resetSaleDraft("van_sale"));
        clearedVanDraft = true;
      }
      setSelectedGodownId(result.vanGodownId);
      if (staffId) {
        void queryClient.invalidateQueries({ queryKey: [...QUERY_KEYS.users, staffId, "companies"] });
      }
      toast.success(
        clearedVanDraft
          ? "Van allocation saved. Your unsent Van Sale draft was cleared because the Van Godown changed."
          : remove ? "Van allocation removed" : "Van allocation saved",
      );
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setIsSaving(false);
    }
  };

  const title = staffId ? "Set Van" : "Set My Van";
  if (!canManageThisAllocation) {
    return <View className="flex-1 bg-white"><ScreenHeader title={title} showBack />
      <View className="flex-1 items-center justify-center px-6"><Text className="text-sm text-slate-600">Admin access required.</Text></View>
    </View>;
  }

  const baseError = companiesQuery.isError || (Boolean(staffId) &&
    (userQuery.isError || allocationsQuery.isError));
  const baseLoading = !baseReady && !baseError;

  return (
    <View className="flex-1 bg-white">
      <ScreenHeader title={title} showBack />
      {baseError ? (
        <PageError title="Could not load Van setup" description="Check the connection and try again."
          onRetry={() => {
            void companiesQuery.refetch();
            if (staffId) {
              void userQuery.refetch();
              void allocationsQuery.refetch();
            }
          }} />
      ) : baseLoading ? (
        <PageLoader message="Loading companies..." />
      ) : companies.length === 0 ? (
        <View className="flex-1 items-center justify-center px-6">
          <Building2 color="#134074" size={30} />
          <Text className="mt-3 text-center text-base font-bold text-slate-900">No companies available</Text>
          <Text className="mt-1 text-center text-sm text-slate-500">
            {staffId ? "Allocate a company to this user before setting a Van." : "Create a company before setting your Van."}
          </Text>
        </View>
      ) : (
        <>
          <ScrollView className="flex-1" contentContainerClassName="px-4 py-5"
            contentContainerStyle={{ flexGrow: 1 }}>
            <Text className="mb-1 text-xl font-bold text-slate-900">Van allocation</Text>
            <Text className="mb-5 text-sm text-slate-500">
              Assign a Van Godown to {staffId ? userQuery.data?.name || userQuery.data?.userName || "this user" : "yourself"}.
            </Text>
            <Text className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Company</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Select company"
              accessibilityState={{ expanded: companyPickerOpen, disabled: isSaving }}
              disabled={isSaving} onPress={() => setCompanyPickerOpen((open) => !open)}
              className="mb-3 flex-row items-center rounded-2xl border border-slate-300 bg-white px-4 py-3.5">
              <Text className="flex-1 text-[15px] font-medium text-slate-900">{companyName}</Text>
              <ChevronDown color="#64748b" size={19} />
            </Pressable>
            {companyPickerOpen ? (
              <View className="mb-4 overflow-hidden rounded-2xl border border-slate-100 bg-white px-4">
                {companies.map((company, index) => (
                  <View key={company._id}>
                    <Pressable accessibilityRole="button"
                      accessibilityState={{ selected: company._id === activeCompanyId, disabled: isSaving }}
                      disabled={isSaving} onPress={() => {
                        setCompanyId(company._id);
                        setSelectedGodownId(null);
                        setSaveError("");
                        setCompanyPickerOpen(false);
                      }} className="flex-row items-center py-3.5">
                      <Text className="flex-1 text-sm text-slate-900">{company.name}</Text>
                      {company._id === activeCompanyId ? <Check color="#134074" size={18} /> : null}
                    </Pressable>
                    {index < companies.length - 1 ? <View className="h-px bg-slate-100" /> : null}
                  </View>
                ))}
              </View>
            ) : null}

            {activeCompanyId ? (
              <View className="mt-2 flex-1">
                <View className="mb-5 flex-row items-center rounded-2xl bg-[#eaf1fb] px-4 py-4">
                  <Truck color="#134074" size={23} />
                  <View className="ml-3 flex-1">
                    <Text className="text-xs text-slate-500">Selected Van</Text>
                    <Text className="mt-0.5 text-[15px] font-semibold text-[#134074]">
                      {vanQuery.isError || godownsQuery.isError
                        ? "Unavailable"
                        : detailReady
                          ? savedVanName || (savedGodownId ? "Assigned Godown unavailable" : "No Van selected")
                          : "Loading..."}
                    </Text>
                  </View>
                </View>
                <View className="mb-3 flex-row items-center justify-between">
                  <Text className="text-[16px] font-bold text-slate-900">Select Godown</Text>
                  <Text className="text-xs text-slate-500">Single selection</Text>
                </View>
                {vanQuery.isError || godownsQuery.isError ? (
                  <View className="min-h-[260px] flex-1 items-center justify-center px-5">
                    <View className="mb-4 h-14 w-14 items-center justify-center rounded-full bg-rose-50">
                      <Feather name="wifi-off" size={24} color="#f43f5e" />
                    </View>
                    <Text accessibilityRole="alert" className="mb-2 text-center text-[16px] font-bold text-slate-800">
                      Could not load Van setup
                    </Text>
                    <Text className="mb-6 text-center text-[14px] leading-5 text-slate-400">
                      Check the connection and try again.
                    </Text>
                    <Pressable accessibilityRole="button" onPress={() => {
                      void vanQuery.refetch();
                      void godownsQuery.refetch();
                    }} className="rounded-2xl bg-[#134074] px-6 py-3">
                      <Text className="text-[14px] font-semibold text-white">Try Again</Text>
                    </Pressable>
                  </View>
                ) : !detailReady ? (
                  <View className="items-center rounded-2xl bg-white py-8"><ActivityIndicator color="#134074" />
                    <Text className="mt-2 text-sm text-slate-500">Loading Godowns...</Text></View>
                ) : (
                  <>
                    {choice.staleGodownId ? (
                      <View className="mb-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                        <Text className="text-sm font-semibold text-amber-900">Assigned Godown is unavailable</Text>
                        <Text className="mt-1 text-sm text-amber-800">Choose another Godown or remove this Van allocation.</Text>
                      </View>
                    ) : null}
                    {godowns.length === 0 ? (
                      <View className="rounded-2xl bg-white p-5"><Text className="text-center text-sm text-slate-500">
                        No Godowns are available for this company.
                      </Text></View>
                    ) : (
                      <View className="overflow-hidden rounded-3xl border border-slate-100 bg-white px-4">
                        {godowns.map((godown, index) => {
                          const selected = selectedGodownId === godown.id;
                          return (
                            <View key={godown.id}>
                              <Pressable accessibilityRole="radio"
                                accessibilityLabel={godown.label}
                                accessibilityState={{ selected, disabled: isSaving }}
                                disabled={isSaving}
                                onPress={() => { setSelectedGodownId(godown.id); setSaveError(""); }}
                                className="flex-row items-center py-4">
                                <View className={`mr-3 h-6 w-6 items-center justify-center rounded-full border ${selected
                                  ? "border-[#134074] bg-[#134074]" : "border-slate-300"}`}>
                                  {selected ? <View className="h-2.5 w-2.5 rounded-full bg-white" /> : null}
                                </View>
                                <View className="mr-3 h-9 w-9 items-center justify-center rounded-xl bg-[#eaf1fb]">
                                  <Store color="#134074" size={20} />
                                </View>
                                <Text className="flex-1 text-[15px] font-semibold text-slate-900">{godown.label}</Text>
                              </Pressable>
                              {index < godowns.length - 1 ? <View className="h-px bg-slate-100" /> : null}
                            </View>
                          );
                        })}
                      </View>
                    )}
                    {saveError ? <Text accessibilityRole="alert" className="mt-2 text-sm text-rose-600">{saveError}</Text> : null}
                  </>
                )}
              </View>
            ) : null}
          </ScrollView>
          <View className="border-t border-slate-100 bg-white px-4 pt-3"
            style={{ paddingBottom: insets.bottom + 16 }}>
            <Pressable accessibilityRole="button" onPress={() => void handleSubmit(false)}
              disabled={!detailReady || !choice.canSave || isSaving}
              className={`items-center rounded-2xl py-4 ${detailReady && choice.canSave && !isSaving
                ? "bg-[#134074]" : "bg-slate-300"}`}>
              {isSaving ? <ActivityIndicator color="#ffffff" /> :
                <Text className="text-[15px] font-bold text-white">Save Allocation</Text>}
            </Pressable>
            {choice.canRemove && detailReady ? (
              <Pressable accessibilityRole="button" onPress={() => void handleSubmit(true)}
                disabled={isSaving}
                className={`mt-3 items-center rounded-2xl border border-rose-200 bg-rose-50 py-3.5 ${
                  isSaving ? "opacity-50" : ""
                }`}>
                <Text className="text-[15px] font-semibold text-rose-700">Remove allocation</Text>
              </Pressable>
            ) : null}
          </View>
        </>
      )}
    </View>
  );
}
