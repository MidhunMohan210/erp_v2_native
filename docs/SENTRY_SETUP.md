# Sentry setup

The mobile app reports errors, performance traces, logs, and masked session replays to the `erp-v2-native` project in the `midhun-dev` Sentry organization. It uses the Sentry SDK version tested with Expo 55 (`~7.11.0`).

The public DSN is `EXPO_PUBLIC_SENTRY_DSN` in `.env.development` and `.env.production`. Sentry starts in `src/config/sentry.ts`, before the app's other modules load. Development traces use a 100% sample rate; production traces use 10%. Session replays use the same rates, and every error can trigger a replay. The SDK's default replay masking protects text and images. Default PII collection is disabled.

`app.config.js` applies the Sentry Expo plugin, and `metro.config.js` adds Debug IDs to bundles and source maps. Native prebuild must be rerun after changing Expo plugins. The generated `android` and `ios` folders are ignored by Git.

For production EAS builds, set `SENTRY_AUTH_TOKEN` as a sensitive EAS environment variable. The token is used at build time to upload source maps and debug symbols; it must not be committed. The `production` build profile uses the `production` EAS environment. Configure the token for other build environments when those builds need readable stack traces. A new release build is needed to verify uploaded production source maps.

Verification on 2026-11-24: an error thrown by the running Android development app with Sentry SDK 7.11.0 reached [ERP-V2-NATIVE-9](https://midhun-dev.sentry.io/issues/163402305/). Sentry displayed the message and the original `src/config/sentry.ts` source line. The temporary test trigger was removed afterward. The emulator launch also reported a separate `ExpoSQLite` native module startup error in [ERP-V2-NATIVE-1](https://midhun-dev.sentry.io/issues/163400082/); it still occurred with both SDK versions tested.

## Temporary internal testing screen

Run `npm run build:android:sentry-test` to build `android/app/build/outputs/apk/release/app-release.apk`. It is a release APK with its JavaScript bundled, so it runs without Metro. The build explicitly enables `EXPO_PUBLIC_INTERNAL_SENTRY_TESTING` and disables Sentry's automatic artifact upload. It does not configure or upload production source maps. Normal local Android builds force the testing flag off; other builds leave it off by default.

For the connected Android development client, stop the current Metro server and run `npm run dev:android:sentry-test`. This explicitly enables the same screen while developing. Restart the ordinary `dev:android` command to hide it again. The flag remains off by default in both paths.

In the APK, open **Settings > Sentry Testing**. The five actions capture a handled JavaScript error, trigger an unhandled JavaScript error, trigger a confirmed native Android crash, add synthetic Sales Order sync breadcrumbs before capturing an error, and capture an error with a unique offline marker. Restart the app after either crash. For the offline check, disconnect the device, tap the action, note the marker, reconnect, and search Sentry for that marker. The screen and its direct route are hidden when the flag is off.

The test screen calls only Sentry. It does not call Sales Order APIs, synchronization services, authentication, or SQLite. The fake order identifier is `SO-SYNTHETIC-001`.

Verified on 2026-11-25 in an isolated emulator with the release APK and no Metro: [handled error](https://midhun-dev.sentry.io/issues/163594018/), [unhandled error](https://midhun-dev.sentry.io/issues/163594570/), [native crash](https://midhun-dev.sentry.io/issues/163594668/), [synthetic sync breadcrumbs](https://midhun-dev.sentry.io/issues/163594168/), and [offline delivery after reconnecting](https://midhun-dev.sentry.io/issues/163594378/). The native crash showed a confirmation dialog. Gradle marked the Sentry upload task `SKIPPED`.

Web references checked: `frontend/src/features/settings/components/SettingsList.jsx`, `frontend/src/hooks/mutations/useUpdateSaleOrder.js`, and `frontend/src/pages/sales/SaleOrderEditPage.jsx` in the ERP web app. No web Sales Order logic or API calls are used by this synthetic test screen.

To remove this temporary feature, delete `src/app/settings-sentry-testing.tsx` and `src/config/internalSentryTesting.ts`, remove the Settings row and `internal-test` environment branch, and remove the `sentry-test` build mode and both testing npm scripts.
