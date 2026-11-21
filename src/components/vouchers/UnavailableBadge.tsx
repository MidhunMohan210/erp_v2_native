import { Text } from "react-native";

export function UnavailableBadge() {
  return (
    <Text className="ml-2 overflow-hidden rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
      Unavailable
    </Text>
  );
}
