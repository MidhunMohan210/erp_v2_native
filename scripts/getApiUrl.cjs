const { readFileSync } = require("node:fs");
const path = require("node:path");

function getApiUrl(mode) {
  const file = path.join(path.dirname(require.resolve("../package.json")), `.env.${mode}`);
  const entry = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .find((line) => line.startsWith("EXPO_PUBLIC_API_URL="));
  const url = entry?.slice("EXPO_PUBLIC_API_URL=".length).trim();

  if (!url) throw new Error(`${file} must set EXPO_PUBLIC_API_URL.`);
  if (mode === "production" && !url.startsWith("https://")) {
    throw new Error("The production API URL must use HTTPS.");
  }
  return url;
}

module.exports = getApiUrl;
