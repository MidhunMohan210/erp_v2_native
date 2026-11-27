import getApiUrl from "./scripts/getApiUrl.cjs";

// Gradle passes --dev false for release bundling even if NODE_ENV was inherited.
const embedMode = process.argv.includes("export:embed")
  ? process.argv[process.argv.indexOf("--dev") + 1]
  : null;
const isDevelopmentServer = process.argv.includes("start") &&
  !process.argv.includes("--no-dev");
const mode = embedMode === "false" ||
  (embedMode !== "true" && !isDevelopmentServer && process.env.NODE_ENV === "production")
  ? "production"
  : "development";
// Expo loads .env.local and shell variables first; the selected file must win.
const appEnv = mode === "production" && process.env.APP_ENV === "staging"
  ? "staging"
  : mode;
const apiUrl = getApiUrl(appEnv);
process.env.EXPO_PUBLIC_API_URL = apiUrl;
process.env.EXPO_PUBLIC_APP_ENV = appEnv;
process.env.EXPO_PUBLIC_ROZENITE_ENABLED = appEnv === "development" &&
  process.env.WITH_ROZENITE === "true" ? "true" : "false";

export default {
  expo: {
    name: "erp_v2_app",
    slug: "erpv2app",
    version: "3.0.0",
    orientation: "portrait",
    icon: "./assets/icons/icon-prod.png",
    scheme: "erpv2app",
    userInterfaceStyle: "automatic",
    ios: {
      icon: "./assets/expo.icon",
    },
    android: {
      package: "com.midhun_mohan.erpv2app",
      adaptiveIcon: {
        backgroundColor: "#FFFFFF",
        foregroundImage: "./assets/icons/icon-prod-adaptive.png",
        monochromeImage: "./assets/icons/icon-prod-monochrome.png",
      },
      predictiveBackGestureEnabled: false,
      softwareKeyboardLayoutMode: "resize",
    },
    androidNavigationBar: {
      barStyle: "dark-content",
      backgroundColor: "#ffffff",
      enforceContrast: false,
    },
    web: {
      output: "static",
      favicon: "./assets/images/favicon.png",
    },
    plugins: [
      "./plugins/withStagingAndroidBuildType.cjs",
      "./plugins/withAndroidVariantIcons.cjs",
      "expo-router",
      "expo-font",
      "expo-image",
      "expo-web-browser",
      "expo-dev-client",
      [
        "expo-splash-screen",
        {
          backgroundColor: "#208AEF",
          android: {
            image: "./assets/images/splash-icon.png",
            imageWidth: 76,
          },
        },
      ],
      "expo-secure-store",
      ["expo-sqlite", { useSQLCipher: true }],
      "expo-sharing",
      [
        "@sentry/react-native/expo",
        {
          url: "https://sentry.io/",
          organization: "midhun-dev",
          project: "erp-v2-native",
        },
      ],
    ],
    experiments: {
      typedRoutes: true,
      reactCompiler: true,
    },
    extra: {
      router: {},
      eas: {
        projectId: "d7dd6b31-dc82-4f6d-8fbd-c21919adb16f",
      },
      apiUrl,
    },
    owner: "midhun_mohan",
  },
};
