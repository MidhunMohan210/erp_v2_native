import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import getApiUrl from "./getApiUrl.cjs";
import stagingPlugin from "../plugins/withStagingAndroidBuildType.cjs";
import variantIconPlugin from "../plugins/withAndroidVariantIcons.cjs";

const buildType = process.argv[2];
if (buildType !== "debug" && buildType !== "release" && buildType !== "staging" && buildType !== "sentry-test") {
  throw new Error("Expected debug, release, staging, or sentry-test build type.");
}

const isInternalSentryTest = buildType === "sentry-test";
const mode = buildType === "debug" ? "development" : "production";
const appEnv = buildType === "staging" ? "staging" : mode;
const apiUrl = getApiUrl(appEnv);
const androidRoot = fileURLToPath(new URL("../android/", import.meta.url));
const gradleTask = buildType === "debug"
  ? ":app:assembleDebug"
  : buildType === "staging" ? ":app:assembleStaging" : ":app:assembleRelease";

// android/ is Git-ignored; apply the same idempotent change used by Expo prebuild.
const appBuildGradle = path.join(androidRoot, "app/build.gradle");
const currentGradle = readFileSync(appBuildGradle, "utf8");
const updatedGradle = stagingPlugin.addStagingBuildType(currentGradle);
if (updatedGradle !== currentGradle) writeFileSync(appBuildGradle, updatedGradle);
await variantIconPlugin.syncVariantIcons(fileURLToPath(new URL("../", import.meta.url)));

// Gradle does not track selected .env files as JS inputs, so refresh the generated bundle.
if (buildType !== "debug") {
  rmSync(path.join(androidRoot, `app/build/generated/assets/react/${buildType === "staging" ? "staging" : "release"}/index.android.bundle`), {
    force: true,
  });
}

console.log(`Building Android ${buildType} with ${apiUrl}`);
const result = spawnSync(path.join(androidRoot, "gradlew"), [gradleTask], {
  cwd: androidRoot,
  env: {
    ...process.env,
    NODE_ENV: mode,
    APP_ENV: appEnv,
    EXPO_PUBLIC_API_URL: apiUrl,
    EXPO_PUBLIC_INTERNAL_SENTRY_TESTING: isInternalSentryTest ? "true" : "false",
    // Internal test builds must never upload build artifacts to Sentry.
    SENTRY_DISABLE_AUTO_UPLOAD: isInternalSentryTest
      ? "true"
      : process.env.SENTRY_DISABLE_AUTO_UPLOAD,
    SENTRY_AUTH_TOKEN: isInternalSentryTest ? "" : process.env.SENTRY_AUTH_TOKEN,
  },
  stdio: "inherit",
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
