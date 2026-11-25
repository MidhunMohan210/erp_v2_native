// Only builds that explicitly set this flag can show the temporary test screen.
export const isInternalSentryTestingEnabled =
  process.env.EXPO_PUBLIC_INTERNAL_SENTRY_TESTING === "true";
