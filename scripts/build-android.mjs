import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import getApiUrl from "./getApiUrl.cjs";

const buildType = process.argv[2];
if (buildType !== "debug" && buildType !== "release") {
  throw new Error("Expected debug or release build type.");
}

const mode = buildType === "release" ? "production" : "development";
const apiUrl = getApiUrl(mode);
const androidRoot = fileURLToPath(new URL("../android/", import.meta.url));
const gradleTask = buildType === "release" ? ":app:assembleRelease" : ":app:assembleDebug";

// Gradle does not track .env.production as a JS input, so refresh only its generated bundle.
if (buildType === "release") {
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
  },
  stdio: "inherit",
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
