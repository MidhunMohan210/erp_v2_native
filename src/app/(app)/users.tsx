import { useMemo, useRef, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronRight,
  Settings2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BottomSheetModal } from "@gorhom/bottom-sheet";
import axios from "axios";
import * as Haptics from "expo-haptics";
import { toast } from "sonner-native";
import { useRouter } from "expo-router";

import DeleteConfirmSheet from "@/components/DeleteConfirmSheet";
import { PageError } from "@/components/feedback/PageError";
import { PageLoader } from "@/components/feedback/PageLoader";
import { ScreenHeader } from "@/components/ScreenHeader";
import { QUERY_KEYS } from "@/constants/queryKeys";
import { userService } from "@/services/user.service";
import type { StaffUser } from "@/types/user";
import { useAppSelector } from "@/store/hooks";
import { HeaderMenu } from "@/components/headers/HeaderMenu";

function UserCard({
  user,
  onEdit,
  onDelete,
  onConfigure,
}: {
  user: StaffUser;
  onEdit: () => void;
  onDelete: () => void;
  onConfigure?: () => void;
}) {
  const displayName = user.name || user.userName || "Unnamed user";
  const contactLine = user.email || user.mobileNumber || "Contact unavailable";
  const allocationsQuery = useQuery({
    queryKey: [...QUERY_KEYS.users, user._id, "companies"],
    queryFn: () => userService.getStaffCompanies(user._id),
    enabled: Boolean(onConfigure),
  });
  const allocations = allocationsQuery.data ?? [];
  const vanCount = allocations.filter((item) => item.vanGodownId).length;

  return (
    <View className="mb-3 rounded-3xl border border-slate-200 bg-white p-4">
      <View className="flex-row items-center justify-between">
        <View className="flex-1 flex-row items-center pr-3">
          <View className="h-12 w-12 items-center justify-center rounded-2xl bg-[#eaf1fb]">
            <Text className="text-xl font-bold text-[#134074]">{displayName.charAt(0).toUpperCase()}</Text>
          </View>

          <View className="ml-3 flex-1">
            <Text numberOfLines={1} className="text-[16px] font-bold text-slate-900">{displayName}</Text>
            <Text className="mt-0.5 text-sm text-slate-500">Staff member</Text>
            <Text numberOfLines={1} className="mt-0.5 text-sm text-slate-500">{contactLine}</Text>
          </View>
        </View>

        <HeaderMenu items={[
          { label: "Edit user", icon: Pencil, onPress: onEdit },
          { label: "Delete user", icon: Trash2, onPress: onDelete, destructive: true },
        ]} />
      </View>
      {onConfigure ? (
        <>
          <View className="mt-4 flex-row border-t border-slate-100 pt-3">
            <View className="flex-1">
              <Text className="text-xs text-slate-500">Company access</Text>
              <Text className="mt-1 text-sm font-semibold text-[#134074]">{allocationsQuery.isLoading ? "Loading..." : allocationsQuery.isError ? "Unavailable" : `${allocations.length} ${allocations.length === 1 ? "company" : "companies"}`}</Text>
            </View>
            <View className="flex-1">
              <Text className="text-xs text-slate-500">Van allocation</Text>
              <Text className="mt-1 text-sm font-semibold text-slate-900">{allocationsQuery.isLoading ? "Loading..." : allocationsQuery.isError ? "Unavailable" : vanCount ? `${vanCount} assigned` : "Not assigned"}</Text>
            </View>
          </View>
          <Pressable accessibilityRole="button" onPress={onConfigure}
            className="mt-4 flex-row items-center justify-center rounded-2xl bg-[#134074] py-3.5">
            <Settings2 color="#ffffff" size={17} />
            <Text className="ml-2 text-[15px] font-semibold text-white">Configure User</Text>
            <ChevronRight color="#ffffff" size={19} className="ml-1" />
          </Pressable>
        </>
      ) : null}
    </View>
  );
}

export default function UsersScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const deleteSheetRef = useRef<BottomSheetModal>(null);
  const [query, setQuery] = useState("");
  const [userToDelete, setUserToDelete] = useState<StaffUser | null>(null);
  const isAdmin = useAppSelector((state) => state.auth.user?.role === "admin");

  const usersQuery = useQuery({
    queryKey: QUERY_KEYS.users,
    queryFn: userService.getUsers,
    enabled: isAdmin,
  });

  const deleteUserMutation = useMutation({
    mutationFn: (userId: string) => userService.deleteUser(userId),
    onSuccess: async () => {
      deleteSheetRef.current?.dismiss();
      await queryClient.invalidateQueries({ queryKey: QUERY_KEYS.users });
      setUserToDelete(null);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    },
    onError: async (error) => {
      deleteSheetRef.current?.dismiss();

      const message =
        axios.isAxiosError(error) && error.response?.data?.message
          ? error.response.data.message
          : error instanceof Error
            ? error.message
            : "We could not delete the user. Please try again.";

      toast.error(message);
      setUserToDelete(null);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    },
  });

  const filteredUsers = useMemo(() => {
    const search = query.trim().toLowerCase();
    const users = usersQuery.data ?? [];

    if (!search) {
      return users;
    }

    return users.filter((user) =>
      [user.name, user.userName, user.email, user.mobileNumber, user.role]
        .filter(Boolean)
        .some((value) => value?.toLowerCase().includes(search)),
    );
  }, [query, usersQuery.data]);

  const handleAddUser = () => {
    router.push("/user-create");
  };

  const handleEditUser = (user: StaffUser) => {
    router.push({
      pathname: "/user-create",
      params: { id: user._id },
    });
  };

  const handleDeleteUser = (user: StaffUser) => {
    setUserToDelete(user);
    deleteSheetRef.current?.present();
  };

  const handleConfirmDelete = () => {
    if (!userToDelete || deleteUserMutation.isPending) {
      return;
    }

    deleteUserMutation.mutate(userToDelete._id);
  };

  if (!isAdmin) {
    return (
      <View className="flex-1 bg-white">
        <ScreenHeader title="Users" />
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-sm text-slate-600">Admin access required.</Text>
        </View>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-white">
      <ScreenHeader
        title="Users"
        menuItems={[
          {
            label: "Add user",
            icon: Plus,
            onPress: handleAddUser,
          },
          {
            label: "Refresh list",
            icon: RefreshCw,
            onPress: () => void usersQuery.refetch(),
          },
        ]}
        showSearch
        searchValue={query}
        onSearchChange={setQuery}
        searchPlaceholder="Search users"
      />

      {usersQuery.isLoading ? (
        <PageLoader message="Loading users..." />
      ) : usersQuery.isError ? (
        <PageError
          title="Could not load users"
          description="Please check the connection and try again."
          onRetry={() => void usersQuery.refetch()}
        />
      ) : (
        <FlatList
          className="flex-1"
          contentContainerClassName="bg-white px-4 pt-[14px]"
          contentContainerStyle={{ paddingBottom: insets.bottom + 110 }}
          data={filteredUsers}
          keyExtractor={(item) => item._id}
          nestedScrollEnabled
          renderItem={({ item }) => (
            <UserCard
              user={item}
              onEdit={() => handleEditUser(item)}
              onDelete={() => handleDeleteUser(item)}
              onConfigure={isAdmin ? () => router.push({
                pathname: "/configure-user",
                params: { id: item._id },
              }) : undefined}
            />
          )}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View className="mt-6 items-center rounded-[18px] bg-white px-5 py-7">
              <Text className="text-[18px] font-bold text-[#0f172a]">
                No users found
              </Text>
              <Text className="mt-1.5 text-center text-[14px] text-slate-500">
                Try a different search term or refresh the list.
              </Text>
            </View>
          }
        />
      )}

      <DeleteConfirmSheet
        sheetRef={deleteSheetRef}
        title="Delete User"
        description={
          userToDelete
            ? `${userToDelete.name || userToDelete.userName || "This user"} will be permanently removed.`
            : "This user will be permanently removed."
        }
        onConfirm={handleConfirmDelete}
        isLoading={deleteUserMutation.isPending}
      />
    </View>
  );
}
