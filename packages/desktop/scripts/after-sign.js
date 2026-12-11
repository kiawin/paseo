const path = require("node:path");

const { smokePackagedDesktopApp } = require("../e2e/packaged-app-smoke.js");

const EXECUTABLE_NAME = "Paseo";

exports.default = async function afterSign(context) {
  if (process.env.PASEO_DESKTOP_SMOKE !== "1") {
    return;
  }

  if (context.electronPlatformName !== "darwin") {
    return;
  }

  // Fork builds explicitly disable signing. Their bundles cannot satisfy the
  // Hardened Runtime and entitlement assertions in the signed-app smoke test.
  if (context.packager.platformSpecificBuildOptions.identity === null) {
    console.log("Skipping signed packaged-app smoke: macOS signing is explicitly disabled.");
    return;
  }

  await smokePackagedDesktopApp({
    appPath: path.join(context.appOutDir, `${EXECUTABLE_NAME}.app`),
  });
};
