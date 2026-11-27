# Sentry setup

The mobile app reports errors to the `erp-v2-native` project in the `midhun-dev` Sentry organization. It uses the Sentry SDK version tested with Expo 55 (`~7.11.0`).

The public DSN is shared by staging and production. Sentry starts in `src/config/sentry.ts` from the root layout and uses `EXPO_PUBLIC_APP_ENV`, which is set from the existing `APP_ENV` build configuration. It is disabled for development and enabled for staging and production. Console collection, automatic console/network breadcrumbs, session replay, and performance tracing are disabled. Error events remove user, request, extra, and unknown diagnostic data before sending; approved technical fields are module, operation, sync status, HTTP status, SQLite error code, and error code.

`app.config.js` applies the Sentry Expo plugin, and `metro.config.js` adds Debug IDs to bundles and source maps. Native prebuild must be rerun after changing Expo plugins. The generated `android` and `ios` folders are ignored by Git.

Staging and production Android builds load `SENTRY_AUTH_TOKEN` from the Git-ignored `.env.sentry-build-plugin` file and upload source maps automatically. Development builds disable automatic uploads. The token is passed only to the build process and is not bundled into the app.

Verification on 2026-11-24: an error thrown by the running Android development app with Sentry SDK 7.11.0 reached [ERP-V2-NATIVE-9](https://midhun-dev.sentry.io/issues/163402305/). Sentry displayed the message and the original `src/config/sentry.ts` source line. The temporary test trigger was removed afterward. The emulator launch also reported a separate `ExpoSQLite` native module startup error in [ERP-V2-NATIVE-1](https://midhun-dev.sentry.io/issues/163400082/); it still occurred with both SDK versions tested.
