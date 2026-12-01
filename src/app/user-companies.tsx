import { useEffect, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Building2, Check } from "lucide-react-native";
import { toast } from "sonner-native";

import { ScreenHeader } from "@/components/ScreenHeader";
import { PageError } from "@/components/feedback/PageError";
import { PageLoader } from "@/components/feedback/PageLoader";
import { QUERY_KEYS } from "@/constants/queryKeys";
import { companyService } from "@/services/company.service";
import { userService } from "@/services/user.service";
import {
  getAllocatedCompanyIds,
  saveCompanyAllocations,
} from "@/services/userCompanyAllocation";
import { useAppSelector } from "@/store/hooks";

export default function UserCompaniesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const userId = typeof params.id === "string" ? params.id : params.id?.[0];
  const isAdmin = useAppSelector((state) => state.auth.user?.role === "admin");
  const [initializedUserId, setInitializedUserId] = useState<string | null>(null);
  const [allocatedIds, setAllocatedIds] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  const userQuery = useQuery({
    queryKey: [...QUERY_KEYS.users, userId],
    queryFn: () => userService.getUserById(userId as string),
    enabled: isAdmin && Boolean(userId),
  });
  const companiesQuery = useQuery({
    queryKey: QUERY_KEYS.companies,
    queryFn: companyService.getCompanies,
    enabled: isAdmin && Boolean(userId),
  });
  const allocationsQuery = useQuery({
    queryKey: [...QUERY_KEYS.users, userId, "companies"],
    queryFn: () => userService.getStaffCompanies(userId as string),
    enabled: isAdmin && Boolean(userId),
  });

  useEffect(() => {
    if (!userId || !allocationsQuery.data || initializedUserId === userId) return;
    const ids = getAllocatedCompanyIds(allocationsQuery.data);
    setAllocatedIds(ids);
    setSelectedIds(ids);
    setInitializedUserId(userId);
  }, [allocationsQuery.data, initializedUserId, userId]);

  const hasChanges =
    selectedIds.length !== allocatedIds.length ||
    selectedIds.some((id) => !allocatedIds.includes(id));

  const handleSave = async () => {
    if (!userId || isSaving || (!hasChanges && !saveError)) return;
    setIsSaving(true);
    setSaveError("");

    if (!hasChanges) {
      const refreshed = await allocationsQuery.refetch();
      setIsSaving(false);
      if (refreshed.isSuccess) {
        toast.success("Companies updated");
        router.back();
      } else {
        setSaveError("Could not refresh allocations. Retry to check the latest result.");
      }
      return;
    }

    const result = await saveCompanyAllocations(allocatedIds, selectedIds, {
      allocate: (companyId) => userService.allocateCompany(userId, companyId),
      revoke: (companyId) => userService.revokeCompany(userId, companyId),
    });

    // Keep successful changes as the retry baseline even if refreshing fails.
    setAllocatedIds(result.currentCompanyIds);
    const refreshed = await allocationsQuery.refetch();
    if (refreshed.isSuccess && refreshed.data) {
      setAllocatedIds(getAllocatedCompanyIds(refreshed.data));
    }

    setIsSaving(false);
    if (result.failedCompanyIds.length > 0) {
      const failedNames = result.failedCompanyIds.map((id) =>
        companiesQuery.data?.find((company) => company._id === id)?.name || id,
      );
      setSaveError(`Could not update: ${failedNames.join(", ")}. ${
        result.succeeded ? "Other changes were saved. " : ""
      }Retry to finish.`);
      return;
    }
    if (!refreshed.isSuccess) {
      setSaveError("Changes were sent, but we could not refresh allocations. Retry to check the latest result.");
      return;
    }

    toast.success("Companies updated");
    router.back();
  };

  if (!isAdmin) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Set Companies" showBack />
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-center text-sm text-slate-600">Admin access required.</Text>
        </View>
      </View>
    );
  }

  if (!userId) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Set Companies" showBack />
        <Text className="p-6 text-center text-sm text-slate-600">Choose a user first.</Text>
      </View>
    );
  }

  const isLoading =
    userQuery.isLoading || companiesQuery.isLoading || allocationsQuery.isLoading ||
    initializedUserId !== userId;
  const isError =
    userQuery.isError || companiesQuery.isError ||
    (allocationsQuery.isError && !allocationsQuery.data);

  return (
    <View className="flex-1 bg-slate-50">
      <ScreenHeader title="Set Companies" showBack />
      {isError ? (
        <PageError
          title="Could not load company access"
          description="Please check the connection and try again."
          onRetry={() => {
            void userQuery.refetch();
            void companiesQuery.refetch();
            void allocationsQuery.refetch();
          }}
        />
      ) : isLoading ? (
        <PageLoader message="Loading companies..." />
      ) : (
        <>
          <ScrollView className="flex-1" contentContainerClassName="px-4 py-5">
            <Text className="mb-1 text-lg font-extrabold text-slate-900">
              {userQuery.data?.userName || userQuery.data?.name || "Staff user"}
            </Text>
            <Text className="mb-5 text-sm text-slate-500">
              Select companies for this user. Access restrictions are not active yet.
            </Text>

            {companiesQuery.data?.length === 0 ? (
              <View className="items-center rounded-3xl bg-white px-6 py-8">
                <Building2 color="#134074" size={28} />
                <Text className="mt-3 text-base font-bold text-slate-900">No companies available</Text>
                <Text className="mt-1 text-center text-sm text-slate-500">
                  Create a company before allocating access.
                </Text>
              </View>
            ) : (
              companiesQuery.data?.map((company) => {
                const checked = selectedIds.includes(company._id);
                return (
                  <Pressable
                    key={company._id}
                    accessibilityRole="checkbox"
                    accessibilityLabel={company.name}
                    accessibilityState={{ checked, disabled: isSaving }}
                    disabled={isSaving}
                    onPress={() => {
                      setSaveError("");
                      setSelectedIds((current) =>
                        checked
                          ? current.filter((id) => id !== company._id)
                          : [...current, company._id],
                      );
                    }}
                    className="mb-3 flex-row items-center rounded-2xl border border-slate-100 bg-white p-4"
                  >
                    <View className={`mr-3 h-6 w-6 items-center justify-center rounded-md border ${
                      checked ? "border-[#134074] bg-[#134074]" : "border-slate-300 bg-white"
                    }`}>
                      {checked ? <Check color="#ffffff" size={16} strokeWidth={3} /> : null}
                    </View>
                    <Text className="flex-1 text-[15px] font-semibold text-slate-900">
                      {company.name}
                    </Text>
                  </Pressable>
                );
              })
            )}
            {saveError ? (
              <Text accessibilityRole="alert" className="mt-2 text-sm text-rose-600">
                {saveError}
              </Text>
            ) : null}
          </ScrollView>

          <View className="border-t border-slate-100 bg-white px-4 pt-3" style={{ paddingBottom: insets.bottom + 16 }}>
            <Pressable
              accessibilityRole="button"
              onPress={() => void handleSave()}
              disabled={(!hasChanges && !saveError) || isSaving}
              className={`items-center rounded-2xl py-4 ${
                (!hasChanges && !saveError) || isSaving ? "bg-slate-300" : "bg-[#134074]"
              }`}
            >
              {isSaving ? <ActivityIndicator color="#ffffff" /> : (
                <Text className="text-[15px] font-bold text-white">
                  {saveError ? "Retry changes" : "Save companies"}
                </Text>
              )}
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}
