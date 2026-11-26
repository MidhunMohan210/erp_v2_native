const fs = require("node:fs/promises");
const path = require("node:path");
const { withDangerousMod } = require("@expo/config-plugins");
const { generateImageAsync } = require("@expo/image-utils");

const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const variants = {
  debug: "dev",
  staging: "staging",
};

async function writeIcon(projectRoot, source, output, size, round = false) {
  const { source: image } = await generateImageAsync({ projectRoot }, {
    src: source,
    width: size,
    height: size,
    resizeMode: "cover",
    backgroundColor: "transparent",
    borderRadius: round ? size / 2 : undefined,
  });
  await fs.writeFile(output, image);
}

async function syncVariantIcons(projectRoot) {
  for (const [buildType, iconName] of Object.entries(variants)) {
    const icon = path.join(projectRoot, `assets/icons/icon-${iconName}.png`);
    const adaptive = path.join(projectRoot, `assets/icons/icon-${iconName}-adaptive.png`);
    for (const [density, scale] of Object.entries(densities)) {
      const output = path.join(projectRoot, `android/app/src/${buildType}/res/mipmap-${density}`);
      await fs.mkdir(output, { recursive: true });
      await Promise.all([
        writeIcon(projectRoot, icon, path.join(output, "ic_launcher.png"), 48 * scale),
        writeIcon(projectRoot, icon, path.join(output, "ic_launcher_round.png"), 48 * scale, true),
        writeIcon(projectRoot, adaptive, path.join(output, "ic_launcher_foreground.png"), 108 * scale),
      ]);
    }
  }
}

function withAndroidVariantIcons(config) {
  return withDangerousMod(config, ["android", async (config) => {
    await syncVariantIcons(config.modRequest.projectRoot);
    return config;
  }]);
}

module.exports = withAndroidVariantIcons;
module.exports.syncVariantIcons = syncVariantIcons;
