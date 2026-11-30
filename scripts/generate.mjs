#!/usr/bin/env node
// Turns mobile.json into a Capacitor project for ONE platform, ready to build:
//   node scripts/generate.mjs --config mobile.json --platform ios|android --out work-ios [--release]
//        [--dev-scheme <scheme>] [--insecure-http]
// The shell loads the app's own web address (Capacitor remote URL mode); nothing of the app is copied in. --dev-scheme and
// --insecure-http exist for tests against a local server and are never used for a release.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { CAPACITOR_VERSION, capacitorConfig, iosEntitlements, offlinePage, patchAndroidManifest, patchAppGradle, patchInfoPlist, patchPbxproj, validate } from "./lib.mjs";

const TOOLS = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", env: process.env });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (${r.status})`);
}
const edit = (file, fn) => writeFileSync(file, fn(readFileSync(file, "utf8")));

export function generate({ config, platform, out, release = false, devScheme, insecure = false }) {
  const cfg = JSON.parse(readFileSync(config, "utf8"));
  const v = validate(cfg, platform, { release, insecure });
  if (release && (devScheme || insecure)) throw new Error("--dev-scheme and --insecure-http are for local tests, not a release");
  const dir = resolve(out);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "www"), { recursive: true });
  cpSync(join(TOOLS, "plugins", "native-auth"), join(dir, "plugins", "native-auth"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify(
      {
        name: "snapbuild-mobile-shell",
        private: true,
        version: v.version,
        dependencies: {
          "@capacitor/core": CAPACITOR_VERSION,
          "@capacitor/cli": CAPACITOR_VERSION,
          [`@capacitor/${platform}`]: CAPACITOR_VERSION,
          "@snapbuild/native-auth": "file:plugins/native-auth",
          ...(v.icon ? { "@capacitor/assets": "4.0.0" } : {}),
        },
      },
      null,
      2,
    ),
  );
  writeFileSync(join(dir, "capacitor.config.json"), JSON.stringify(capacitorConfig(v, { devScheme }), null, 2));
  writeFileSync(join(dir, "www", "index.html"), offlinePage(v.name));
  run("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error"], dir);
  run("npx", ["cap", "add", platform], dir);

  if (platform === "ios") {
    const app = join(dir, "ios", "App");
    edit(join(app, "App.xcodeproj", "project.pbxproj"), (t) => patchPbxproj(t, { appId: v.appId, team: v.team, version: v.version, build: v.build, entitlements: true }));
    edit(join(app, "App", "Info.plist"), (t) => patchInfoPlist(t, { name: v.name, http: v.http }));
    writeFileSync(join(app, "App", "App.entitlements"), iosEntitlements(v.host));
  } else {
    const app = join(dir, "android", "app");
    edit(join(app, "src", "main", "AndroidManifest.xml"), (t) => patchAndroidManifest(t, { host: v.host }));
    edit(join(app, "build.gradle"), (t) => patchAppGradle(t, { version: v.version, build: v.build, release }));
  }

  if (v.icon) {
    const src = resolve(dirname(resolve(config)), v.icon);
    if (!existsSync(src)) throw new Error(`icon not found: ${v.icon}`);
    mkdirSync(join(dir, "assets"), { recursive: true });
    for (const n of ["icon-only.png", "icon-foreground.png"]) cpSync(src, join(dir, "assets", n));
    run("npx", ["capacitor-assets", "generate", `--${platform}`, "--iconBackgroundColor", v.color ?? "#ffffff", "--iconBackgroundColorDark", v.color ?? "#ffffff"], dir);
  }
  console.log(`generated ${platform} project for ${v.name} (${v.appId}) at ${dir}`);
  return { dir, ...v };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { config: { type: "string" }, platform: { type: "string" }, out: { type: "string" }, release: { type: "boolean" }, "dev-scheme": { type: "string" }, "insecure-http": { type: "boolean" } },
  });
  if (!values.config || !values.platform || !values.out) {
    console.error("usage: generate.mjs --config mobile.json --platform ios|android --out <dir> [--release] [--dev-scheme x] [--insecure-http]");
    process.exit(2);
  }
  try {
    generate({ config: values.config, platform: values.platform, out: values.out, release: !!values.release, devScheme: values["dev-scheme"], insecure: !!values["insecure-http"] });
  } catch (e) {
    console.error(String(e.message ?? e));
    process.exit(1);
  }
}
