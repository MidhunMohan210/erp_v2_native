import * as Sentry from "@sentry/react-native";
import {
  filterSentryBreadcrumb,
  filterSentryErrorEvent,
} from "./sentryFiltering";

const appEnvironment = process.env.EXPO_PUBLIC_APP_ENV ?? "development";
const isSentryEnabled =
  appEnvironment === "staging" || appEnvironment === "production";

Sentry.init({
  dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
  enabled: isSentryEnabled && Boolean(process.env.EXPO_PUBLIC_SENTRY_DSN),
  environment: appEnvironment,
  sendDefaultPii: false,
  enableLogs: false,
  beforeBreadcrumb: filterSentryBreadcrumb,
  beforeSend: filterSentryErrorEvent,
  integrations: [
    Sentry.breadcrumbsIntegration({
      console: false,
      fetch: false,
      xhr: false,
      sentry: false,
    }),
  ],
});


