// Runs the real generator (npm install, cap add, patches) for both platforms. Needs the network; opt in with GEN_INTEGRATION=1.
import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { generate } from "../scripts/generate.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const config = join(ROOT, "fixtures", "example.mobile.json");
const skip = process.env.GEN_INTEGRATION !== "1" && "set GEN_INTEGRATION=1 (needs the network)";

test("ios: the real template is patched, and the plugin is part of the project", { skip, timeout: 300_000 }, () => {
  const out = join(mkdtempSync(join(tmpdir(), "gen-ios-")), "work");
  generate({ config, platform: "ios", out });
  const pbx = readFileSync(join(out, "ios/App/App.xcodeproj/project.pbxproj"), "utf8");
  assert.match(pbx, /IPHONEOS_DEPLOYMENT_TARGET = 17\.4;/);
  assert.match(pbx, /PRODUCT_BUNDLE_IDENTIFIER = com\.acme\.notes;/);
  assert.match(pbx, /DEVELOPMENT_TEAM = ABCDE12345;/);
  assert.match(pbx, /CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/);
  assert.match(readFileSync(join(out, "ios/App/App/App.entitlements"), "utf8"), /applinks:app-notes\.acme\.workers\.dev/);
  assert.match(readFileSync(join(out, "ios/App/App/Info.plist"), "utf8"), /<key>CFBundleName<\/key>\s*<string>Acme Notes<\/string>/);
  const cfg = JSON.parse(readFileSync(join(out, "ios/App/App/capacitor.config.json"), "utf8"));
  assert.equal(cfg.server.url, "https://app-notes.acme.workers.dev");
  // the plugin is in the project's package list and registered for the bridge
  assert.match(readFileSync(join(out, "ios/App/CapApp-SPM/Package.swift"), "utf8"), /native-auth|NativeAuth/i);
  assert.ok(cfg.packageClassList?.includes("NativeAuthPlugin"), `NativeAuthPlugin not in packageClassList: ${JSON.stringify(cfg.packageClassList)}`);
});

test("android: the real template is patched, and the plugin is part of the project", { skip, timeout: 300_000 }, () => {
  const out = join(mkdtempSync(join(tmpdir(), "gen-android-")), "work");
  generate({ config, platform: "android", out, release: true });
  const manifest = readFileSync(join(out, "android/app/src/main/AndroidManifest.xml"), "utf8");
  assert.match(manifest, /android:host="app-notes\.acme\.workers\.dev" android:pathPrefix="\/auth\/native\/return"/);
  const gradle = readFileSync(join(out, "android/app/build.gradle"), "utf8");
  assert.match(gradle, /versionCode 1/);
  assert.match(gradle, /signingConfig signingConfigs\.release/);
  assert.match(readFileSync(join(out, "android/capacitor.settings.gradle"), "utf8"), /snapbuild/i);
  assert.ok(existsSync(join(out, "android/app/src/main/assets/capacitor.config.json")));
  assert.match(readFileSync(join(out, "android/app/src/main/assets/public/offline.html"), "utf8"), /href="https:\/\/app-notes\.acme\.workers\.dev\/">Try again/);
  assert.match(readFileSync(join(out, "android/gradle/wrapper/gradle-wrapper.properties"), "utf8"), /^distributionSha256Sum=[0-9a-f]{64}$/m);
  assert.ok(existsSync(join(out, "android/gradle/verification-metadata.xml")));
  const cfg = JSON.parse(readFileSync(join(out, "android/app/src/main/assets/capacitor.config.json"), "utf8"));
  assert.equal(cfg.server.url, "https://app-notes.acme.workers.dev");
  assert.ok(cfg.plugins === undefined || !cfg.plugins.NativeAuth?.callbackScheme, "no dev scheme in a real config");
});

test("a release refuses the local-test switches", { skip }, () => {
  assert.throws(() => generate({ config, platform: "ios", out: join(tmpdir(), "x-never"), release: true, devScheme: "t" }), /local tests/);
});
