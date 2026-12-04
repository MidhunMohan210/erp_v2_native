import { useRouter, type Href } from "expo-router";
import { toast } from "sonner-native";
import {
  Image,
  type ImageSourcePropType,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import CustomerIcon from "../../../assets/home/customer7.png";
import productsIcon from "../../../assets/home/product4.png";
import daybookIcon from "../../../assets/home/daybook3.png";
import cashIcon from "../../../assets/home/cashorbank2.png";
import outstandingIcon from "../../../assets/home/outstanding2.png";
import saleIcon from "../../../assets/home/saleOrder.png";
import {
  getVanSaleEntryState,
  useVanAllocationQuery,
} from "@/hooks/queries/userQueries";
import { useAppSelector } from "@/store/hooks";


type QuickAction = {
  label: string;
  icon: ImageSourcePropType;
  iconBackgroundColor: string;
  to?: Href;
  saleMode?: "van_sale";
};

const quickActions: QuickAction[] = [

  {
    label: "Products",
    icon: productsIcon,
    iconBackgroundColor: "#FCE7F3",
    to: "/product-list",
  },
    {
    label: "Customers",
    icon: CustomerIcon,
    iconBackgroundColor: "#FEF9C3",
    to: "/customer-list",
  },
  {
    label: "Daybook",
    icon: daybookIcon,
    iconBackgroundColor: "#E0E7FF",
    to: "/daybook",
  },
  {
    label: "Outstanding",
    icon: outstandingIcon,
    iconBackgroundColor: "#FEE2E2",
    to: "/outstanding",
  },
  {
    label: "Cash / Bank",
    icon: cashIcon,
    iconBackgroundColor: "#D1FAE5",
    to: "/cash-bank",
  },
  {
    label: "Van Sale",
    icon: saleIcon,
    iconBackgroundColor: "#CCFBF1",
    to: "/sale-create",
    saleMode: "van_sale",
  },
];

export default function QuickActionsSheet() {
  const router = useRouter();
  const user = useAppSelector((state) => state.auth.user);
  const companyId = useAppSelector(
    (state) => state.company.selectedCompany?._id ?? "",
  );
  const appMode = useAppSelector((state) => state.appMode);
  const isOfflineSession = useAppSelector((state) => state.auth.isOfflineSession);
  const isOffline =
    isOfflineSession ||
    (appMode.mode === "offline" &&
      appMode.userId === user?._id &&
      appMode.companyId === companyId);
  const vanAllocationQuery = useVanAllocationQuery(
    user?._id ?? "",
    companyId,
    Boolean(user?._id) && Boolean(companyId) && !isOffline,
  );
  const vanSaleEntryState = getVanSaleEntryState({
    role: user?.role,
    isOffline,
    isFetching: vanAllocationQuery.isFetching,
    isSuccess: vanAllocationQuery.isSuccess,
    vanGodownId: vanAllocationQuery.data?.vanGodownId,
  });

  const handleAction = async (action: QuickAction) => {
    if (action.saleMode === "van_sale") {
      const latest = await vanAllocationQuery.refetch();
      if (!latest.isSuccess || !latest.data?.vanGodownId) {
        toast.error("A current Van allocation is required for Van Sale.");
        return;
      }
      router.push({ pathname: "/sale-create", params: { saleMode: "van_sale" } });
      return;
    }
    if (action.to) router.push(action.to);
  };

  return (
    <View className="mx-2 mt-3 rounded-3xl p-3">
      <Text className="text-[16px] font-bold text-slate-800">Utilities</Text>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className="mt-3"
        contentContainerStyle={{ gap: 12, paddingRight: 12 }}
      >

        
        {quickActions
          .filter(
            (action) =>
              action.saleMode !== "van_sale" || vanSaleEntryState === "ready",
          )
          .map((action) => (
          <Pressable
            key={action.label}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            className="w-[80px] items-center rounded-xl bg-gray-50 p-1.5"
            onPress={() => void handleAction(action)}
          >
            <View
              
            >
              <Image
                source={action.icon}
                resizeMode="contain"
                className="h-10 w-10"
              />
            </View>
            <Text
              className="mt-1.5 text-center text-[11px] font-medium text-slate-500"
              numberOfLines={1}
            >
              {action.label}
            </Text>
          </Pressable>
          ))}
      </ScrollView>
    </View>
  );
}
