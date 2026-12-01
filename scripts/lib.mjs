// The pure parts of the generator: checking mobile.json and patching the files Capacitor generates. No file or network access,
// so tests/ can run them anywhere. scripts/generate.mjs does the work around them.

export const IOS_MIN = "17.4";

const BUNDLE = /^[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z][A-Za-z0-9-]*)+$/;
const PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const TEAM = /^[A-Z0-9]{10}$/;

/** Checks mobile.json for one platform and returns what the build needs. Throws an Error that names every problem. */
export function validate(cfg, platform, { release = false, insecure = false } = {}) {
  const bad = [];
  const c = cfg && typeof cfg === "object" ? cfg : {};
  if (platform !== "ios" && platform !== "android") bad.push(`platform must be ios or android, not ${platform}`);
  if (typeof c.name !== "string" || !/^[^\u0000-\u001f<>&"]{1,30}$/.test(c.name)) bad.push("name: 1 to 30 characters, none of < > & \"");
  let url = null;
  try {
    url = new URL(String(c.url));
  } catch {
    bad.push("url: not a web address");
  }
  if (url) {
    // 10.0.2.2 is how the Android emulator reaches the machine it runs on.
    const local = url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "10.0.2.2";
    if (url.protocol !== "https:" && !(insecure && url.protocol === "http:" && local)) bad.push("url: must be https (http only for a local test with --insecure-http)");
    if (url.username || url.password) bad.push("url: no credentials");
    if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) bad.push("url: the app's address only (https://host), no path, query or fragment");
  }
  const p = c[platform];
  if (!p || typeof p !== "object") bad.push(`${platform}: missing`);
  else if (platform === "ios") {
    if (!BUNDLE.test(String(p.bundle_id))) bad.push("ios.bundle_id: like com.example.app");
    if (release ? !TEAM.test(String(p.team_id)) : p.team_id !== undefined && !TEAM.test(String(p.team_id))) bad.push("ios.team_id: the 10 character Apple team id");
  } else if (platform === "android") {
    if (!PACKAGE.test(String(p.package))) bad.push("android.package: like com.example.app (letters, digits, underscores)");
  }
  const version = c.version ?? "1.0.0";
  if (!/^\d+\.\d+\.\d+$/.test(String(version))) bad.push("version: like 1.0.0");
  const build = c.build ?? 1;
  if (!Number.isInteger(build) || build < 1 || build > 2_000_000_000) bad.push("build: a whole number from 1 up, larger with every upload");
  if (c.color !== undefined && !/^#[0-9a-fA-F]{6}$/.test(String(c.color))) bad.push("color: like #ffffff");
  if (c.icon !== undefined && !/^[\w./-]+\.png$/.test(String(c.icon))) bad.push("icon: a path to a png in the repository");
  if (bad.length) throw new Error(`mobile.json is not usable:\n  ${bad.join("\n  ")}`);
  return {
    name: c.name,
    origin: url.origin,
    host: url.hostname,
    http: url.protocol === "http:",
    appId: platform === "ios" ? p.bundle_id : p.package,
    team: platform === "ios" ? p.team_id : undefined,
    version: String(version),
    build,
    color: c.color,
    icon: c.icon,
  };
}

/** The preview .apk's file name, from the app's name: letters and digits of any language, dot, dash and underscore. */
export function apkName(name) {
  const safe = String(name ?? "")
    .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "");
  return `${safe || "app"}.apk`;
}

/** capacitor.config.json: the app is its own web address (remote URL mode); www/ is only the page shown with no connection. */
export function capacitorConfig(v, { devScheme } = {}) {
  return {
    appId: v.appId,
    appName: v.name,
    webDir: "www",
    server: { url: v.origin, cleartext: v.http, allowNavigation: [v.host] },
    ...(devScheme ? { plugins: { NativeAuth: { callbackScheme: devScheme } } } : {}),
  };
}

const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** What the app shows when it cannot reach its address (Android: plugins/native-auth OfflinePageClient). `origin` is
 * where Try again goes. */
export const offlinePage = (name, origin) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${xml(name)}</title>
<style>:root{color-scheme:light dark;--bg:#fff;--text:#151613;--button:#151613;--on-button:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#0f1011;--text:#ecece6;--button:#ecece6;--on-button:#16170f}}
*{box-sizing:border-box}body{font:17px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--text);display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center}
a{display:inline-block;min-height:44px;padding:10px 24px;border-radius:8px;background:var(--button);color:var(--on-button);text-decoration:none;font-weight:600}</style></head>
<body><main><h1>${xml(name)}</h1><p>The app cannot be reached right now. Check your internet connection, then try again.</p><p><a href="${xml(origin)}/">Try again</a></p></main></body></html>
`;

/** Both Xcode configurations of the App target carry these; the project is the one Capacitor generates. */
export function patchPbxproj(text, { appId, team, version, build, entitlements }) {
  let t = text
    .replace(/IPHONEOS_DEPLOYMENT_TARGET = [\d.]+;/g, `IPHONEOS_DEPLOYMENT_TARGET = ${IOS_MIN};`)
    .replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`)
    .replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${build};`)
    .replace(/PRODUCT_BUNDLE_IDENTIFIER = [^;]+;/g, `PRODUCT_BUNDLE_IDENTIFIER = ${appId};`);
  const extra = [team ? `DEVELOPMENT_TEAM = ${team};` : "", entitlements ? "CODE_SIGN_ENTITLEMENTS = App/App.entitlements;" : ""].filter(Boolean);
  if (extra.length) t = t.replace(/(\n(\s*)CODE_SIGN_STYLE = Automatic;)/g, (_m, all, indent) => `${all}${extra.map((e) => `\n${indent}${e}`).join("")}`);
  if (!t.includes(`IPHONEOS_DEPLOYMENT_TARGET = ${IOS_MIN};`) || !t.includes(`PRODUCT_BUNDLE_IDENTIFIER = ${appId};`)) throw new Error("project.pbxproj: the generated project is not in the shape the patcher knows");
  return t;
}

/** Associated domains: the phone checks the address's apple-app-site-association before it hands the sign-in's return to the app. */
export const iosEntitlements = (host) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>com.apple.developer.associated-domains</key>
	<array>
		<string>applinks:${xml(host)}</string>
		<string>webcredentials:${xml(host)}</string>
	</array>
</dict>
</plist>
`;

/** The sign-in prompt names CFBundleName (the template leaves it "App"), so it gets the real name. A local test over http needs an ATS exception. */
export function patchInfoPlist(text, { name, http }) {
  const re = /(<key>CFBundleName<\/key>\s*<string>)[^<]*(<\/string>)/;
  if (!re.test(text)) throw new Error("Info.plist: CFBundleName not found");
  let t = text.replace(re, `$1${xml(name)}$2`);
  if (http) t = t.replace(/<\/dict>\s*<\/plist>\s*$/, `\t<key>NSAppTransportSecurity</key>\n\t<dict>\n\t\t<key>NSAllowsArbitraryLoads</key>\n\t\t<true/>\n\t</dict>\n</dict>\n</plist>\n`);
  return t;
}

/** The App Link for the sign-in's return address: Android hands https://<host>/auth/native/return to this app once the host's assetlinks.json vouches for it. */
export function patchAndroidManifest(text, { host }) {
  const filter = `
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="${xml(host)}" android:pathPrefix="/auth/native/return" />
            </intent-filter>
`;
  if (!/<\/activity>/.test(text)) throw new Error("AndroidManifest.xml: no activity found");
  return text.replace(/(\s*)<\/activity>/, `\n${filter}$1</activity>`);
}

/** App version, and (release) signing read from the environment so no secret is ever written into a file. */
export function patchAppGradle(text, { version, build, release }) {
  let t = text.replace(/versionCode \d+/, `versionCode ${build}`).replace(/versionName "[^"]*"/, `versionName "${version}"`);
  if (!t.includes(`versionCode ${build}`) || !t.includes(`versionName "${version}"`)) throw new Error("app/build.gradle: versionCode or versionName not found");
  if (release) {
    t = t.replace(
      /android \{\n/,
      `android {\n    signingConfigs {\n        release {\n            storeFile file(System.getenv("ANDROID_KEYSTORE_PATH") ?: "release.keystore")\n            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")\n            keyAlias System.getenv("ANDROID_KEY_ALIAS")\n            keyPassword System.getenv("ANDROID_KEY_PASSWORD")\n        }\n    }\n`,
    );
    t = t.replace(/(buildTypes \{\n\s*release \{\n)/, `$1            signingConfig signingConfigs.release\n`);
    if (!t.includes("signingConfig signingConfigs.release")) throw new Error("app/build.gradle: release build type not found");
  }
  return t;
}

/** Gradle itself, as Capacitor's template asks for it, and the checksum Gradle publishes for that file
 * (https://services.gradle.org/distributions/<file>.sha256). The wrapper refuses a download that differs. */
export const GRADLE = { file: "gradle-8.14.3-all.zip", sha256: "ed1a8d686605fd7c23bdf62c7fc7add1c5b23b2bbc3721e661934ef4a4911d7c" };

export function patchGradleWrapper(text) {
  const url = /^distributionUrl=.*\/([^/\r\n]+)$/m.exec(text);
  if (url?.[1] !== GRADLE.file) throw new Error(`gradle-wrapper.properties: expected ${GRADLE.file}, found ${url?.[1] ?? "no distributionUrl"}; update GRADLE in scripts/lib.mjs`);
  const rest = text.replace(/^distributionSha256Sum=.*\r?\n?/gm, "").replace(/\n*$/, "\n");
  return `${rest}distributionSha256Sum=${GRADLE.sha256}\n`;
}

/** The return target after sign-in: this app's own path only. */
export function safeReturn(raw) {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//") || /[\u0000- \u007f\\]/.test(raw)) return "/";
  return raw;
}
