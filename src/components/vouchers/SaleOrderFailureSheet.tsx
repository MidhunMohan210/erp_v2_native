import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetView,
} from "@gorhom/bottom-sheet";
import { CircleAlert } from "lucide-react-native";
import type React from "react";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type SaleOrderFailureSheetProps = {
  sheetRef: React.RefObject<BottomSheetModal | null>;
  voucherNumber: string;
  amount: number;
  reason: string;
  onSeeDetails: () => void;
};

export function SaleOrderFailureSheet({
  sheetRef, voucherNumber, amount, reason, onSeeDetails,
}: SaleOrderFailureSheetProps) {
  const insets = useSafeAreaInsets();
  return (
    <BottomSheetModal
      ref={sheetRef}
      enablePanDownToClose
      handleIndicatorStyle={{ backgroundColor: "#cbd5e1", width: 40 }}
      backgroundStyle={{ backgroundColor: "white", borderRadius: 28 }}
      backdropComponent={(props) => (
        <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1}
          opacity={0.4} pressBehavior="close" />
      )}
    >
      <BottomSheetView className="px-6 pt-4" style={{ paddingBottom: insets.bottom + 20 }}>
        <View className="mb-4 flex-row items-center gap-3">
          <View className="h-12 w-12 items-center justify-center rounded-full bg-rose-100">
            <CircleAlert color="#e11d48" size={22} strokeWidth={2.2} />
          </View>
          <View className="flex-1">
            <Text className="text-lg font-bold text-slate-900">Sale Order failed</Text>
            <Text className="mt-0.5 text-[12px] font-semibold text-slate-500">
              {voucherNumber} · ₹{Number(amount).toFixed(2)}
            </Text>
          </View>
        </View>
        <View className="mb-6 rounded-2xl bg-rose-50 p-4">
          <Text className="text-[10px] font-bold uppercase tracking-[0.7px] text-rose-700">Reason</Text>
          <Text className="mt-1 text-[14px] leading-6 text-rose-950">{reason}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="See failed sale order details"
          onPress={onSeeDetails} className="items-center rounded-2xl bg-[#134074] px-4 py-4">
          <Text className="text-[15px] font-bold text-white">See Details</Text>
        </Pressable>
      </BottomSheetView>
    </BottomSheetModal>
  );
}
