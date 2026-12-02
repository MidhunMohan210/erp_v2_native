import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Building2, ChevronRight, Truck } from "lucide-react-native";

import { ScreenHeader } from "@/components/ScreenHeader";
import { PageError } from "@/components/feedback/PageError";
import { PageLoader } from "@/components/feedback/PageLoader";
import { QUERY_KEYS } from "@/constants/queryKeys";
import { userService } from "@/services/user.service";
import { useAppSelector } from "@/store/hooks";

export default function ConfigureUserScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const userId = typeof params.id === "string" ? params.id : params.id?.[0];
  const isAdmin = useAppSelector((state) => state.auth.user?.role === "admin");
  const userQuery = useQuery({
    queryKey: [...QUERY_KEYS.users, userId],
    queryFn: () => userService.getUserById(userId as string),
    enabled: isAdmin && Boolean(userId),
  });
  const name = userQuery.data?.name || userQuery.data?.userName || "Staff user";

  return (
    <View className="flex-1 bg-white">
      <ScreenHeader title="Configure User" showBack />
      {!isAdmin || !userId ? (
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-center text-sm text-slate-600">
            {!isAdmin ? "Admin access required." : "Choose a user first."}
          </Text>
        </View>
      ) : userQuery.isLoading ? (
        <PageLoader message="Loading user..." />
      ) : userQuery.isError ? (
        <PageError title="Could not load user" description="Check the connection and try again."
          onRetry={() => void userQuery.refetch()} />
      ) : (
        <ScrollView className="flex-1" contentContainerClassName="px-4 py-5">
          <View className="flex-row items-center rounded-3xl bg-[#134074] p-5">
            <View className="h-14 w-14 items-center justify-center rounded-full bg-white">
              <Text className="text-xl font-bold text-[#134074]">{name.charAt(0).toUpperCase()}</Text>
            </View>
            <View className="ml-4 flex-1">
              <Text numberOfLines={1} className="text-xl font-bold text-white">{name}</Text>
              <Text className="mt-1 text-sm text-blue-100">Staff member</Text>
            </View>
          </View>

          <Text className="mb-3 mt-6 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Access &amp; allocation
          </Text>
          <View className="overflow-hidden rounded-3xl border border-slate-100 bg-white px-4">
            <Pressable accessibilityRole="button" onPress={() => router.push({
              pathname: "/user-companies", params: { id: userId },
            })} className="flex-row items-center py-4">
              <View className="h-11 w-11 items-center justify-center rounded-2xl bg-[#eaf1fb]">
                <Building2 color="#134074" size={22} />
              </View>
              <View className="ml-3 flex-1">
                <Text className="text-[16px] font-semibold text-slate-900">Set Companies</Text>
                <Text className="mt-0.5 text-sm text-slate-500">Manage company access</Text>
              </View>
              <ChevronRight color="#94a3b8" size={20} />
            </Pressable>
            <View className="h-px bg-slate-100" />
            <Pressable accessibilityRole="button" onPress={() => router.push({
              pathname: "/user-van", params: { id: userId },
            })} className="flex-row items-center py-4">
              <View className="h-11 w-11 items-center justify-center rounded-2xl bg-[#eaf1fb]">
                <Truck color="#134074" size={22} />
              </View>
              <View className="ml-3 flex-1">
                <Text className="text-[16px] font-semibold text-slate-900">Set Van</Text>
                <Text className="mt-0.5 text-sm text-slate-500">Manage assigned Van Godowns</Text>
              </View>
              <ChevronRight color="#94a3b8" size={20} />
            </Pressable>
          </View>
        </ScrollView>
      )}
    </View>
  );
}
