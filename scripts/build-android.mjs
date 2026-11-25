import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import getApiUrl from "./getApiUrl.cjs";

const buildType = process.argv[2];
if (buildType !== "debug" && buildType !== "release" && buildType !== "sentry-test") {
  throw new Error("Expected debug, release, or sentry-test build type.");
}

const isInternalSentryTest = buildType === "sentry-test";
const mode = buildType === "debug" ? "development" : "production";
const apiUrl = getApiUrl(mode);
const androidRoot = fileURLToPath(new URL("../android/", import.meta.url));
const gradleTask = buildType === "debug" ? ":app:assembleDebug" : ":app:assembleRelease";

// Gradle does not track .env.production as a JS input, so refresh only its generated bundle.
if (buildType !== "debug") {
  rmSync(path.join(androidRoot, "app/build/generated/assets/react/release/index.android.bundle"), {
    force: true,
  });
}

console.log(`Building Android ${buildType} with ${apiUrl}`);
const result = spawnSync(path.join(androidRoot, "gradlew"), [gradleTask], {
  cwd: androidRoot,
  env: {
    ...process.env,
    NODE_ENV: mode,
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
