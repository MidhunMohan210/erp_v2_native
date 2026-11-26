const { withAppBuildGradle } = require("@expo/config-plugins");

const stagingBuildType = `
        staging {
            initWith release
            matchingFallbacks = ["release"]
            applicationIdSuffix ".staging"
        }`;

function setAppName(contents, buildType, name) {
  const buildTypesStart = contents.indexOf("    buildTypes {");
  const blockStart = contents.indexOf(`        ${buildType} {`, buildTypesStart);
  if (buildTypesStart < 0 || blockStart < 0) {
    throw new Error(`Could not find the Android ${buildType} build type.`);
  }

  const openingBrace = contents.indexOf("{", blockStart);
  let depth = 0;
  let closingBrace = -1;
  for (let index = openingBrace; index < contents.length; index += 1) {
    if (contents[index] === "{") depth += 1;
    if (contents[index] === "}") depth -= 1;
    if (depth === 0) {
      closingBrace = index;
      break;
    }
  }
  if (closingBrace < 0) throw new Error(`Could not close the Android ${buildType} build type.`);

  const closingLine = contents.lastIndexOf("\n", closingBrace);
  const body = contents.slice(blockStart, closingLine)
    .replace(/\n            resValue "string", "app_name", "[^"]*"/g, "");
  const label = `\n            resValue "string", "app_name", "${name}"`;
  return contents.slice(0, blockStart) + body + label + contents.slice(closingLine);
}

function addStagingBuildType(contents) {
  if (!/\bstaging\s*\{/.test(contents)) {
    const releaseBuildType = /(    buildTypes \{[\s\S]*?        release \{[\s\S]*?\n        \})(\n    \})/;
    if (!releaseBuildType.test(contents)) {
      throw new Error("Could not find the Android release build type.");
    }
    contents = contents.replace(releaseBuildType, `$1${stagingBuildType}$2`);
  }
  contents = setAppName(contents, "debug", "ERP Development");
  contents = setAppName(contents, "release", "ERP");
  return setAppName(contents, "staging", "ERP Staging");
}

function withStagingAndroidBuildType(config) {
  return withAppBuildGradle(config, (config) => {
    if (config.modResults.language !== "groovy") {
      throw new Error("The Android build type names require Groovy build.gradle.");
    }
    config.modResults.contents = addStagingBuildType(config.modResults.contents);
    return config;
  });
}

module.exports = withStagingAndroidBuildType;
module.exports.addStagingBuildType = addStagingBuildType;
