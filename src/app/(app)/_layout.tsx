import { Redirect, Tabs, useRouter } from "expo-router";
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { Plus } from "lucide-react-native";
import {
  View,
  Platform,
  Pressable,
  Animated,
  LayoutChangeEvent,
  useWindowDimensions,
  Image,
  type ImageSourcePropType,
} from "react-native";
import { useRef, useEffect, useState } from "react";
import Svg, { Path } from "react-native-svg";
import { PageLoader } from "@/components/feedback/PageLoader";
import {
  CreateVoucherSheet,
  type CreateVoucherAction,
} from "@/components/navigation/CreateVoucherSheet";
import { useAppSelector } from "@/store/hooks";
import {
  getVanSaleEntryState,
  useVanAllocationQuery,
} from "@/hooks/queries/userQueries";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { toast } from "sonner-native";
import HomeIcon from "../../../assets/home/home.png";
import  CompanyIcon from "../../../assets/home/company.png";
import  UserIcon from "../../../assets/home/user.png";
import  SettingsIcon from "../../../assets/home/settings.png";

const COLORS = {
  primary: "#134074",
  inactive: "#a9cdd5",
  restricted: "#cbd5e1",
  surface: "#ffffff",
};

const BAR_HEIGHT = 72;
const CREATE_BUTTON_SIZE = 58;
const NOTCH_DEPTH = 38;
const NOTCH_HALF_WIDTH = 68;
const BAR_TOP_RADIUS = 34;
const CREATE_BUTTON_NOTCH_GAP = 8;

// Reorder these names to change their positions in the floating tab bar.
const TAB_ROUTE_ORDER = ["home", "company", "users", "settings"];

// Builds a docked bar with a deep center notch and rounded top corners only.
function getNotchPath(width: number, height: number) {
  const centerX = width / 2;

  return `
    M 0,${BAR_TOP_RADIUS}
    Q 0,0 ${BAR_TOP_RADIUS},0
    L ${centerX - NOTCH_HALF_WIDTH},0
    C ${centerX - 38},0 ${centerX - 34},${NOTCH_DEPTH} ${centerX},${NOTCH_DEPTH}
    C ${centerX + 34},${NOTCH_DEPTH} ${centerX + 38},0 ${centerX + NOTCH_HALF_WIDTH},0
    L ${width - BAR_TOP_RADIUS},0
    Q ${width},0 ${width},${BAR_TOP_RADIUS}
    L ${width},${height}
    L 0,${height}
    L 0,${BAR_TOP_RADIUS}
    Z
  `;
}

type TabButtonProps = {
  icon: ImageSourcePropType;
  isFocused: boolean;
  isRestricted?: boolean;
  onPress: () => void;
};

type TabIcon = ImageSourcePropType;

function TabButton({ icon, isFocused, isRestricted = false, onPress }: TabButtonProps) {
  const scale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.spring(scale, {
      toValue: isRestricted ? 1 : isFocused ? 1.08 : 1,
      useNativeDriver: true,
      tension: 200,
      friction: 14,
    }).start();
  }, [isFocused, isRestricted, scale]);

  const handlePressIn = () => {
    if (isRestricted) return;
    Animated.spring(scale, {
      toValue: 0.88,
      useNativeDriver: true,
      tension: 300,
      friction: 10,
    }).start();
  };

  const handlePressOut = () => {
    if (isRestricted) return;
    Animated.spring(scale, {
      toValue: isFocused ? 1.08 : 1,
      useNativeDriver: true,
      tension: 200,
      friction: 12,
    }).start();
  };

  return (
    <Pressable
      onPress={onPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      android_ripple={null}
      accessibilityLabel={isRestricted ? "Admin access only" : undefined}
      accessibilityHint={isRestricted ? "This area is available to administrators only" : undefined}
      className="h-16 w-16 items-center justify-center"
    >
      <Animated.View
        style={{ transform: [{ scale }] }}
        className="h-12 w-12 items-center justify-center rounded-full"
      >
        <Image
          source={icon}
          resizeMode="contain"
          style={{
            width: 24,
            height: 24,
            tintColor: isRestricted ? COLORS.restricted : isFocused ? COLORS.primary : COLORS.inactive,
          }}
        />
      </Animated.View>
    </Pressable>
  );
}

type CreateButtonProps = {
  isOpen: boolean;
  onPress: () => void;
};

function CreateButton({ isOpen, onPress }: CreateButtonProps) {
  const scale = useRef(new Animated.Value(1)).current;
  const iconRotation = useRef(new Animated.Value(isOpen ? 1 : 0)).current;

  useEffect(() => {
    Animated.spring(iconRotation, {
      toValue: isOpen ? 1 : 0,
      useNativeDriver: true,
      tension: 180,
      friction: 14,
    }).start();
  }, [iconRotation, isOpen]);

  const iconRotate = iconRotation.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "45deg"],
  });

  const handlePressIn = () => {
    Animated.spring(scale, {
      toValue: 0.92,
      useNativeDriver: true,
      tension: 300,
      friction: 10,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(scale, {
      toValue: 1,
      useNativeDriver: true,
      tension: 200,
      friction: 12,
    }).start();
  };

  return (
    <View
      style={{
        position: "absolute",
        // Keeps the button visually separate from the bottom of the notch.
        top: NOTCH_DEPTH - CREATE_BUTTON_SIZE - CREATE_BUTTON_NOTCH_GAP,
        left: 0,
        right: 0,
      }}
      className="items-center"
      pointerEvents="box-none"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isOpen ? "Close create voucher menu" : "Open create voucher menu"}
        onPress={onPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
      >
        <Animated.View
          style={{
            width: CREATE_BUTTON_SIZE,
            height: CREATE_BUTTON_SIZE,
            transform: [{ scale }],
            ...Platform.select({
              ios: {
                shadowColor: "#000000",
                shadowOffset: { width: 0, height: 6 },
                shadowOpacity: 0.35,
                shadowRadius: 10,
              },
              android: {
                elevation: 4,
              },
            }),
          }}
          className="items-center justify-center rounded-full bg-[#134074]"
        >
          <Animated.View style={{ transform: [{ rotate: iconRotate }] }}>
            <Plus color="#ffffff" size={27} strokeWidth={2.5} />
          </Animated.View>
        </Animated.View>
      </Pressable>
    </View>
  );
}

function FloatingTabBar({ state, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { height: windowHeight } = useWindowDimensions();
  const [barWidth, setBarWidth] = useState(0);
  const [isCreateSheetVisible, setIsCreateSheetVisible] = useState(false);
  const user = useAppSelector((store) => store.auth.user);
  const isAdmin = user?.role === "admin";
  const companyId = useAppSelector(
    (store) => store.company.selectedCompany?._id ?? "",
  );
  const appMode = useAppSelector((store) => store.appMode);
  const isOfflineSession = useAppSelector(
    (store) => store.auth.isOfflineSession,
  );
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
  const bottomSafeAreaHeight = insets.bottom;
  const dockedBarHeight = BAR_HEIGHT + bottomSafeAreaHeight;
  // The full-screen layer is needed only while the sheet is open.
  const tabBarLayerHeight = isCreateSheetVisible
    ? windowHeight
    : dockedBarHeight;

  const icons: Record<string, TabIcon> = {
    home: HomeIcon,
    company: CompanyIcon,
    users: UserIcon,
    settings: SettingsIcon,
  };

  const orderedRoutes = state.routes
    .filter((route) => TAB_ROUTE_ORDER.includes(route.name))
    .sort(
      (firstRoute, secondRoute) =>
        TAB_ROUTE_ORDER.indexOf(firstRoute.name) -
        TAB_ROUTE_ORDER.indexOf(secondRoute.name),
    );

  const handleLayout = (e: LayoutChangeEvent) => {
    setBarWidth(e.nativeEvent.layout.width);
  };

  const handleCreateAction = async (action: CreateVoucherAction) => {
    if (action.saleMode === "van_sale") {
      const latest = await vanAllocationQuery.refetch();
      if (!latest.isSuccess || !latest.data?.vanGodownId) {
        toast.error("A current Van allocation is required for Van Sale.");
        return;
      }
      setIsCreateSheetVisible(false);
      router.push({ pathname: "/sale-create", params: { saleMode: "van_sale" } });
      return;
    }

    setIsCreateSheetVisible(false);

    if (action.route) {
      router.push(action.route);
      return;
    }

    toast(`${action.label} creation is coming soon`);
  };

  return (
    <View
      style={{ bottom: 0, height: tabBarLayerHeight }}
      className="absolute left-0 right-0 items-center bg-transparent "
      pointerEvents="box-none"
    >
      <CreateVoucherSheet
        visible={isCreateSheetVisible}
        showVanSale={vanSaleEntryState === "ready"}
        onClose={() => setIsCreateSheetVisible(false)}
        onSelect={handleCreateAction}
      />

      {/* No shadow/elevation here anymore — no bounding-box mismatch */}
      <View
        onLayout={handleLayout}
        className="w-full rounded-3xl"
        style={{
          position: "absolute",
          bottom: 0,
          height: dockedBarHeight,
          zIndex: 2,
        }}
      >
        {barWidth > 0 && (
          <Svg
            width={barWidth}
            height={dockedBarHeight + 16}
            style={{ position: "absolute", top: -8, left: 0 }}
          >
            <Path
              d={getNotchPath(barWidth, dockedBarHeight).replace(/\n/g, " ")}
              transform="translate(0, 8)"
              fill={
                Platform.OS === "ios"
                  ? "rgba(255, 255, 255, 0.98)"
                  : COLORS.surface
              }
              stroke={
                isCreateSheetVisible
                  ? "transparent"
                  : "rgba(19, 64, 116, 0.10)"
              }
              strokeWidth={isCreateSheetVisible ? 0 : 1}
            />
          </Svg>
        )}

        <View
          className="flex-row items-center px-5  rounded-3xl "
          style={{ height: BAR_HEIGHT }}
        >
          <View className="flex-1 flex-row items-center justify-around pr-8 ">
            {orderedRoutes.slice(0, 2).map((route) => {
              const routeIndex = state.routes.findIndex(
                (stateRoute) => stateRoute.key === route.key,
              );
              const isFocused = state.index === routeIndex;
              const isRestricted = !isAdmin && (route.name === "company" || route.name === "users");
              const icon = icons[route.name] ?? HomeIcon;
              const onPress = () => {
                if (isRestricted) {
                  toast.error("Admin access only");
                  return;
                }
                const event = navigation.emit({
                  type: "tabPress",
                  target: route.key,
                  canPreventDefault: true,
                });
                if (!isFocused && !event.defaultPrevented)
                  navigation.navigate(route.name);
              };
              return (
                <TabButton
                  key={route.key}
                  icon={icon}
                  isFocused={isFocused}
                  isRestricted={isRestricted}
                  onPress={onPress}
                />
              );
            })}
          </View>

          <View className="w-16" />

          <View className="flex-1 flex-row items-center justify-around pl-8">
            {orderedRoutes.slice(2).map((route) => {
              const routeIndex = state.routes.findIndex(
                (stateRoute) => stateRoute.key === route.key,
              );
              const isFocused = state.index === routeIndex;
              const isRestricted = !isAdmin && (route.name === "company" || route.name === "users");
              const icon = icons[route.name] ?? HomeIcon;
              const onPress = () => {
                if (isRestricted) {
                  toast.error("Admin access only");
                  return;
                }
                const event = navigation.emit({
                  type: "tabPress",
                  target: route.key,
                  canPreventDefault: true,
                });
                if (!isFocused && !event.defaultPrevented)
                  navigation.navigate(route.name);
              };
              return (
                <TabButton
                  key={route.key}
                  icon={icon}
                  isFocused={isFocused}
                  isRestricted={isRestricted}
                  onPress={onPress}
                />
              );
            })}
          </View>

          <CreateButton
            isOpen={isCreateSheetVisible}
            onPress={() => setIsCreateSheetVisible((isVisible) => !isVisible)}
          />
        </View>
      </View>

    </View>
  );
}

export default function AppLayout() {
  const token = useAppSelector((state) => state.auth.token);
  const isAuthLoading = useAppSelector((state) => state.auth.isLoading);

  if (isAuthLoading) {
    return <PageLoader message="Restoring session..." />;
  }

  if (!token) return <Redirect href="/(auth)/login" />;

  return (
    <Tabs
      tabBar={(props) => <FloatingTabBar {...props} />}
      screenOptions={{
        headerStyle: { backgroundColor: "#ffffff" },
        headerTitleStyle: { fontWeight: "600", color: "#28251d" },
        headerShadowVisible: false,
        headerShown: false,
        // The custom SVG draws the bar surface, so keep the navigator wrapper clear.
        tabBarStyle: {
          position: "absolute",
          height: 0,
          backgroundColor: "transparent",
          borderTopWidth: 0,
          elevation: 0,
        },
      }}
    >

    </Tabs>
  );
}
