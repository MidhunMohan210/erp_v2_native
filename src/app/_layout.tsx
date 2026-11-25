/* eslint-disable import/first */
import "../config/sentry";
if (__DEV__) {
  require("../../src/config/ReactotronConfig");
}

import "../../global.css";
import * as Sentry from "@sentry/react-native";
import { Stack, usePathname } from "expo-router";
import { QueryClientProvider } from "@tanstack/react-query";
import { useReactQueryDevTools } from "@dev-plugins/react-query";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { Provider as ReduxProvider } from "react-redux";
import { PaperProvider } from "react-native-paper";
import { DevToolsBubble } from "react-native-react-query-devtools";
import * as Clipboard from "expo-clipboard";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StoreHydration } from "@/components/store/StoreHydration";
import { PendingSubmissionReconciliationCoordinator } from "@/components/store/PendingSubmissionReconciliationCoordinator";
import { queryClient } from "@/lib/queryClient";
import { store } from "@/store";
import { paperTheme } from "@/theme/paperTheme";
import { Toaster } from "sonner-native";
import { StatusBar } from "expo-status-bar";
  import { Text } from "react-native";

function RootLayout() {
  useReactQueryDevTools(queryClient);
  const pathname = usePathname();
  const isHome = pathname === "/home";

(Text as any).defaultProps = (Text as any).defaultProps || {};
(Text as any).defaultProps.maxFontSizeMultiplier = 1;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ReduxProvider store={store}>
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
            {/* {__DEV__ && (
              <DevToolsBubble
                queryClient={queryClient}
                onCopy={Clipboard.setStringAsync}
              />
            )} */}
          </QueryClientProvider>
        </ReduxProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default Sentry.wrap(RootLayout);
