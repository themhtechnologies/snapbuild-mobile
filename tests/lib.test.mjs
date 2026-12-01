import { strict as assert } from "node:assert";
import { test } from "node:test";
import { apkName, capacitorConfig, iosEntitlements, offlinePage, patchAndroidManifest, patchAppGradle, patchInfoPlist, patchPbxproj, safeReturn, validate, patchGradleWrapper } from "../scripts/lib.mjs";

const good = { name: "Acme Notes", url: "https://app-notes.acme.workers.dev", ios: { bundle_id: "com.acme.notes", team_id: "ABCDE12345" }, android: { package: "com.acme.notes" }, version: "1.2.3", build: 7, color: "#112233" };

test("validate: a good config gives what the build needs, per platform", () => {
  const i = validate(good, "ios");
  assert.deepEqual({ ...i }, { name: "Acme Notes", origin: "https://app-notes.acme.workers.dev", host: "app-notes.acme.workers.dev", http: false, appId: "com.acme.notes", team: "ABCDE12345", version: "1.2.3", build: 7, color: "#112233", icon: undefined });
  const a = validate(good, "android");
  assert.equal(a.appId, "com.acme.notes");
  assert.equal(a.team, undefined);
});

test("validate: every problem is named, not just the first", () => {
  assert.throws(() => validate({ name: "", url: "nope", ios: { bundle_id: "x" }, version: "1", build: 0, color: "red" }, "ios"), (e) => {
    for (const w of ["name:", "url:", "ios.bundle_id", "version:", "build:", "color:"]) assert.match(e.message, new RegExp(w.replace(".", "\\.")));
    return true;
  });
  assert.throws(() => validate(good, "windows"), /platform must be/);
  assert.throws(() => validate({ ...good, android: undefined }, "android"), /android: missing/);
});

test("validate: the address is https, the app's own origin, with nothing hidden in it", () => {
  for (const url of ["http://app.example.com", "https://user:pw@app.example.com", "https://app.example.com/path", "https://app.example.com/?x=1", "https://app.example.com/#x", "ftp://app.example.com"]) {
    assert.throws(() => validate({ ...good, url }, "ios"), /url:/, url);
  }
  assert.equal(validate({ ...good, url: "https://app.example.com/" }, "ios").origin, "https://app.example.com");
  // plain http only for a local test, and only when asked
  assert.throws(() => validate({ ...good, url: "http://127.0.0.1:8787" }, "ios"), /url:/);
  assert.throws(() => validate({ ...good, url: "http://app.example.com" }, "ios", { insecure: true }), /url:/);
  assert.equal(validate({ ...good, url: "http://127.0.0.1:8787" }, "ios", { insecure: true }).http, true);
  assert.equal(validate({ ...good, url: "http://10.0.2.2:8787" }, "android", { insecure: true }).http, true); // the Android emulator's host
});

test("validate: a release needs the Apple team id; a build does not", () => {
  const noTeam = { ...good, ios: { bundle_id: "com.acme.notes" } };
  assert.doesNotThrow(() => validate(noTeam, "ios"));
  assert.throws(() => validate(noTeam, "ios", { release: true }), /ios\.team_id/);
  assert.throws(() => validate({ ...good, ios: { bundle_id: "com.acme.notes", team_id: "CHANGEME" } }, "ios", { release: true }), /ios\.team_id/);
  assert.throws(() => validate({ ...good, ios: { bundle_id: "com.acme.notes", team_id: "abc" } }, "ios"), /ios\.team_id/);
});

test("validate: ids follow each store's rules", () => {
  assert.throws(() => validate({ ...good, android: { package: "com.acme-notes" } }, "android"), /android\.package/); // no hyphens on Android
  assert.doesNotThrow(() => validate({ ...good, ios: { bundle_id: "com.acme-notes", team_id: "ABCDE12345" } }, "ios")); // hyphens fine on iOS
  assert.throws(() => validate({ ...good, name: "a<b" }, "ios"), /name:/);
  assert.throws(() => validate({ ...good, name: "x".repeat(31) }, "ios"), /name:/);
});

test("capacitorConfig: the shell is the app's own address; a dev scheme only when asked", () => {
  const v = validate(good, "ios");
  assert.deepEqual(capacitorConfig(v), { appId: "com.acme.notes", appName: "Acme Notes", webDir: "www", server: { url: "https://app-notes.acme.workers.dev", cleartext: false, allowNavigation: ["app-notes.acme.workers.dev"] } });
  assert.deepEqual(capacitorConfig(v, { devScheme: "t" }).plugins, { NativeAuth: { callbackScheme: "t" } });
});

const PBX = `\t\t\t\tIPHONEOS_DEPLOYMENT_TARGET = 15.0;
\t\t\t\tCODE_SIGN_STYLE = Automatic;
\t\t\t\tCURRENT_PROJECT_VERSION = 1;
\t\t\t\tMARKETING_VERSION = 1.0;
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = com.old.id;
\t\t\t\tIPHONEOS_DEPLOYMENT_TARGET = 15.0;
\t\t\t\tCODE_SIGN_STYLE = Automatic;
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = com.old.id;
`;

test("patchPbxproj: iOS 17.4, version, id, team and entitlements in both configurations", () => {
  const t = patchPbxproj(PBX, { appId: "com.acme.notes", team: "ABCDE12345", version: "1.2.3", build: 7, entitlements: true });
  assert.equal(t.match(/IPHONEOS_DEPLOYMENT_TARGET = 17\.4;/g).length, 2);
  assert.equal(t.match(/DEVELOPMENT_TEAM = ABCDE12345;/g).length, 2);
  assert.equal(t.match(/CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/g).length, 2);
  assert.match(t, /MARKETING_VERSION = 1\.2\.3;/);
  assert.match(t, /CURRENT_PROJECT_VERSION = 7;/);
  assert.equal(t.match(/PRODUCT_BUNDLE_IDENTIFIER = com\.acme\.notes;/g).length, 2);
  assert.doesNotMatch(t, /com\.old\.id/);
  // no team (a build, not a release): no team line
  assert.doesNotMatch(patchPbxproj(PBX, { appId: "a.b", version: "1.0.0", build: 1, entitlements: false }), /DEVELOPMENT_TEAM|CODE_SIGN_ENTITLEMENTS/);
  assert.throws(() => patchPbxproj("nothing here", { appId: "a.b", version: "1.0.0", build: 1 }), /not in the shape/);
});

test("iosEntitlements: applinks and webcredentials for the address", () => {
  const t = iosEntitlements("app.example.com");
  assert.match(t, /<string>applinks:app\.example\.com<\/string>/);
  assert.match(t, /<string>webcredentials:app\.example\.com<\/string>/);
});

const PLIST = `<dict>
\t<key>CFBundleName</key>
\t<string>$(PRODUCT_NAME)</string>
\t<key>LSRequiresIPhoneOS</key>
\t<true/>
</dict>
</plist>
`;

test("patchInfoPlist: the prompt name, and an ATS exception only for a local http test", () => {
  const t = patchInfoPlist(PLIST, { name: "Acme Notes", http: false });
  assert.match(t, /<key>CFBundleName<\/key>\s*<string>Acme Notes<\/string>/);
  assert.doesNotMatch(t, /NSAppTransportSecurity/);
  assert.match(patchInfoPlist(PLIST, { name: "Smoke", http: true }), /NSAppTransportSecurity[\s\S]*NSAllowsArbitraryLoads[\s\S]*<\/plist>/);
  assert.throws(() => patchInfoPlist("<dict></dict>", { name: "x", http: false }), /CFBundleName/);
});

test("patchAndroidManifest: an App Link for the sign-in return address, inside the activity", () => {
  const m = `<manifest>\n  <application>\n    <activity android:name=".MainActivity">\n      <intent-filter>\n        <action android:name="android.intent.action.MAIN" />\n      </intent-filter>\n    </activity>\n  </application>\n</manifest>\n`;
  const t = patchAndroidManifest(m, { host: "app.example.com" });
  assert.match(t, /android:autoVerify="true"/);
  assert.match(t, /android:scheme="https" android:host="app\.example\.com" android:pathPrefix="\/auth\/native\/return"/);
  assert.ok(t.indexOf("autoVerify") < t.indexOf("</activity>"));
  assert.throws(() => patchAndroidManifest("<manifest/>", { host: "x.example.com" }), /no activity/);
});

const GRADLE = `android {
    namespace = "com.acme.notes"
    defaultConfig {
        versionCode 1
        versionName "1.0"
    }
    buildTypes {
        release {
            minifyEnabled false
        }
    }
}
`;

test("patchAppGradle: the version, and release signing read from the environment", () => {
  const t = patchAppGradle(GRADLE, { version: "1.2.3", build: 7, release: false });
  assert.match(t, /versionCode 7/);
  assert.match(t, /versionName "1\.2\.3"/);
  assert.doesNotMatch(t, /signingConfig/);
  const r = patchAppGradle(GRADLE, { version: "1.2.3", build: 7, release: true });
  assert.match(r, /storePassword System\.getenv\("ANDROID_KEYSTORE_PASSWORD"\)/);
  assert.match(r, /signingConfig signingConfigs\.release/);
  assert.doesNotMatch(r, /(storePassword|keyPassword)\s*=?\s*["']/); // no literal secret: only System.getenv
  assert.throws(() => patchAppGradle("android {\n}\n", { version: "1.0.0", build: 1 }), /not found/);
});

test("safeReturn: a path on this app, never another address", () => {
  assert.equal(safeReturn("/notes?x=1"), "/notes?x=1");
  for (const bad of [undefined, null, "", "notes", "//evil.example", "https://evil.example", "/a b", "/a\tb", "/a\\b", "/\u0000"]) assert.equal(safeReturn(bad), "/", String(bad));
});

test("offlinePage: names the app, escapes it, and Try again goes to the app's address", () => {
  const page = offlinePage("Acme Notes", "https://app-notes.acme.workers.dev");
  assert.match(page, /<h1>Acme Notes<\/h1>/);
  assert.match(page, /<a href="https:\/\/app-notes\.acme\.workers\.dev\/">Try again<\/a>/);
  assert.match(page, /prefers-color-scheme:dark/);
  assert.doesNotMatch(page, /<script/);
  assert.doesNotMatch(offlinePage("a&b", "https://x.example"), /a&b/);
});

test("patchGradleWrapper: Gradle is checked against its checksum, and a different Gradle stops", () => {
  const props = "distributionBase=GRADLE_USER_HOME\ndistributionUrl=https\\://services.gradle.org/distributions/gradle-8.14.3-all.zip\nzipStorePath=wrapper/dists\n";
  const out = patchGradleWrapper(props);
  assert.match(out, /\nzipStorePath=wrapper\/dists\ndistributionSha256Sum=[0-9a-f]{64}\n$/);
  assert.equal(patchGradleWrapper(out), out);
  assert.throws(() => patchGradleWrapper(props.replace("8.14.3", "9.0.0")), /expected gradle-8\.14\.3-all\.zip, found gradle-9\.0\.0-all\.zip/);
  assert.throws(() => patchGradleWrapper("zipStorePath=x\n"), /no distributionUrl/);
});

test("apkName: the preview file is named after the app, with nothing a shell or a file system would read into it", () => {
  assert.equal(apkName("Star Forge (preview)"), "Star-Forge-preview.apk");
  assert.equal(apkName("Acme Notes"), "Acme-Notes.apk");
  assert.equal(apkName("Café 星 2.0"), "Café-星-2.0.apk");
  assert.equal(apkName("../../etc/$(rm -rf)\n`x`"), "etc-rm-rf-x.apk");
  assert.equal(apkName("()"), "app.apk");
  assert.equal(apkName(undefined), "app.apk");
});
