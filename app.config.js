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
      apiUrl: process.env.EXPO_PUBLIC_API_URL, // ← added here
    },
    owner: "midhun_mohan",
  },
};
