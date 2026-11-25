import * as Sentry from "@sentry/react-native";
import { isInternalSentryTestingEnabled } from "./internalSentryTesting";

let environment = "production";
if (__DEV__) environment = "development";
if (isInternalSentryTestingEnabled) environment = "internal-test";

Sentry.init({
  dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
  enabled: Boolean(process.env.EXPO_PUBLIC_SENTRY_DSN),
  environment,
  sendDefaultPii: false,
  enableLogs: true,
  tracesSampleRate: __DEV__ ? 1.0 : 0.1,
  replaysSessionSampleRate: __DEV__ ? 1.0 : 0.1,
  replaysOnErrorSampleRate: 1.0,
  integrations: [
    Sentry.reactNativeTracingIntegration(),
    Sentry.mobileReplayIntegration(),
  ],
});


