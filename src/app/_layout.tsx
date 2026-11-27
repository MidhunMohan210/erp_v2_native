import "../config/sentry";
import "../../global.css";
import { Stack, usePathname } from "expo-router";
import { QueryClientProvider } from "@tanstack/react-query";
import { useNetworkActivityDevTools } from "@rozenite/network-activity-plugin";
import { useTanStackQueryDevTools } from "@rozenite/tanstack-query-plugin";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { Provider as ReduxProvider } from "react-redux";
import { PaperProvider } from "react-native-paper";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StoreHydration } from "@/components/store/StoreHydration";
import { PendingSubmissionReconciliationCoordinator } from "@/components/store/PendingSubmissionReconciliationCoordinator";
import { RozeniteSqliteInspector } from "@/components/dev/RozeniteSqliteInspector";
import { queryClient } from "@/lib/queryClient";
import { store } from "@/store";
import { paperTheme } from "@/theme/paperTheme";
import { Toaster } from "sonner-native";
import { StatusBar } from "expo-status-bar";
  import { Text } from "react-native";

function RootLayout() {
  useTanStackQueryDevTools(queryClient);
  useNetworkActivityDevTools({
    inspectors: { http: true, websocket: false, sse: false },
  });
  const pathname = usePathname();
  const isHome = pathname === "/home";

(Text as any).defaultProps = (Text as any).defaultProps || {};
(Text as any).defaultProps.maxFontSizeMultiplier = 1;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ReduxProvider store={store}>
          {__DEV__ && process.env.EXPO_PUBLIC_ROZENITE_ENABLED === "true" && (
            <RozeniteSqliteInspector />
          )}
          <StoreHydration />
          <QueryClientProvider client={queryClient}>
            <PendingSubmissionReconciliationCoordinator />
            <PaperProvider theme={paperTheme}>
              <BottomSheetModalProvider>
                <StatusBar style={isHome ? "light" : "dark"} />
                <Stack screenOptions={{ headerShown: false }} />
              </BottomSheetModalProvider>
              <Toaster
                position="top-center"
                positionerStyle={{ zIndex: 9999 }}
              />
            </PaperProvider>
          </QueryClientProvider>
        </ReduxProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default RootLayout;
