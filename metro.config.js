const { getSentryExpoConfig } = require("@sentry/react-native/metro");
const { withNativeWind } = require("nativewind/metro");
const { withRozenite } = require("@rozenite/metro");

const config = getSentryExpoConfig(__dirname);
const nativeWindConfig = withNativeWind(config, { input: "./global.css" });

module.exports = withRozenite(nativeWindConfig, {
  enabled: process.env.WITH_ROZENITE === "true" &&
    process.env.NODE_ENV !== "production" &&
    process.env.APP_ENV !== "staging" &&
    !process.argv.includes("export") &&
    !process.argv.includes("export:embed"),
  include: [
    "@rozenite/network-activity-plugin",
    "@rozenite/redux-devtools-plugin",
    "@rozenite/tanstack-query-plugin",
    "@rozenite/sqlite-plugin",
  ],
});
