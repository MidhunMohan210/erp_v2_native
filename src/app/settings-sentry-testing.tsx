import { useState } from "react";
import { Alert, Platform, Pressable, ScrollView, View } from "react-native";
import { Redirect } from "expo-router";
import * as Sentry from "@sentry/react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ScreenHeader } from "@/components/ScreenHeader";
import { AppText } from "@/components/ui/AppText";
import { isInternalSentryTestingEnabled } from "@/config/internalSentryTesting";

type TestActionProps = {
  title: string;
  description: string;
  onPress: () => void;
  disabled?: boolean;
  destructive?: boolean;
};

function TestAction({
  title,
  description,
  onPress,
  disabled = false,
  destructive = false,
}: TestActionProps) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      className={`mb-3 rounded-xl border p-4 ${
        destructive ? "border-red-200 bg-red-50" : "border-slate-200 bg-white"
      } ${disabled ? "opacity-50" : ""}`}
    >
      <AppText
        className={`text-base font-semibold ${
          destructive ? "text-red-700" : "text-[#134074]"
        }`}
      >
        {title}
      </AppText>
      <AppText className="mt-1 text-sm text-slate-600">{description}</AppText>
    </Pressable>
  );
}

export default function SentryTestingScreen() {
  const insets = useSafeAreaInsets();
  const [lastResult, setLastResult] = useState("");

  // Guard the route itself so a direct link cannot open it in normal builds.
  if (!isInternalSentryTestingEnabled) {
    return <Redirect href="/(app)/settings" />;
  }

  const captureHandledError = () => {
    try {
      throw new Error("Sentry test: handled JavaScript exception");
    } catch (error) {
      const eventId = Sentry.captureException(error);
      setLastResult(`Handled exception queued. Event ID: ${eventId}`);
    }
  };

  const triggerUnhandledError = () => {
    setLastResult("Triggering an unhandled JavaScript exception.");
    setTimeout(() => {
      throw new Error("Sentry test: unhandled JavaScript exception");
    }, 0);
  };

  const confirmNativeCrash = () => {
    Alert.alert(
      "Crash the Android app?",
      "This intentionally closes the app. Restart it to send the native crash report.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Crash app",
          style: "destructive",
          onPress: () => Sentry.nativeCrash(),
        },
      ],
    );
  };

  const captureSyntheticSyncError = () => {
    // These breadcrumbs describe a fake order; no sync or storage code runs.
    Sentry.addBreadcrumb({
      category: "sales_order.sync.test",
      message: "Synthetic Sales Order queued",
      level: "info",
      data: { orderId: "SO-SYNTHETIC-001", state: "queued" },
    });
    Sentry.addBreadcrumb({
      category: "sales_order.sync.test",
      message: "Synthetic Sales Order upload attempted",
      level: "info",
      data: { orderId: "SO-SYNTHETIC-001", attempt: 1 },
    });
    const eventId = Sentry.captureException(
      new Error("Sentry test: synthetic Sales Order sync failure"),
    );
    setLastResult(`Synthetic sync error queued. Event ID: ${eventId}`);
  };

  const captureOfflineDeliveryError = () => {
    const marker = `SENTRY-OFFLINE-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const eventId = Sentry.captureException(
      new Error(`Sentry test: offline delivery ${marker}`),
    );
    setLastResult(`Offline test marker: ${marker}\nEvent ID: ${eventId}`);
  };

  return (
    <View className="flex-1 bg-slate-50">
      <ScreenHeader title="Sentry Testing" />
      <ScrollView
        className="flex-1 px-5"
        contentContainerStyle={{ paddingTop: 20, paddingBottom: insets.bottom + 32 }}
      >
        <AppText className="mb-5 text-sm text-slate-600">
          Internal testing flag enabled. These actions use synthetic data and do not change Sales Orders.
        </AppText>

        <TestAction
          title="Handled JavaScript exception"
          description="Capture a caught error and keep the app open."
          onPress={captureHandledError}
        />
        <TestAction
          title="Unhandled JavaScript exception"
          description="Throw an uncaught error. The app may show an error or restart."
          onPress={triggerUnhandledError}
        />
        <TestAction
          title="Native Android crash"
          description="Confirm before intentionally closing the Android app."
          onPress={confirmNativeCrash}
          disabled={Platform.OS !== "android"}
          destructive
        />
        <TestAction
          title="Synthetic Sales Order sync error"
          description="Add fake sync breadcrumbs, then capture a simulated failure."
          onPress={captureSyntheticSyncError}
        />
        <TestAction
          title="Offline delivery error"
          description="Turn off connectivity, tap, then reconnect and search Sentry for the marker below."
          onPress={captureOfflineDeliveryError}
        />

        {lastResult ? (
          <View className="mt-2 rounded-xl border border-blue-100 bg-blue-50 p-4">
            <AppText className="text-xs font-semibold text-[#134074]">Last test</AppText>
            <AppText selectable className="mt-2 text-sm text-slate-800">
              {lastResult}
            </AppText>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}
