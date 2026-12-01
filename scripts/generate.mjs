#!/usr/bin/env node
// Turns mobile.json into a Capacitor project for ONE platform, ready to build:
//   node scripts/generate.mjs --config mobile.json --platform ios|android --out work-ios [--release]
//        [--dev-scheme <scheme>] [--insecure-http] [--no-verify]
// The shell loads the app's own web address (Capacitor remote URL mode); nothing of the app is copied in. --dev-scheme and
// --insecure-http exist for tests against a local server and are never used for a release.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { capacitorConfig, iosEntitlements, offlinePage, patchAndroidManifest, patchAppGradle, patchGradleWrapper, patchInfoPlist, patchPbxproj, validate } from "./lib.mjs";

const TOOLS = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", env: process.env });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (${r.status})`);
}
const edit = (file, fn) => writeFileSync(file, fn(readFileSync(file, "utf8")));

// verify: false only while scripts/update-checksums.sh writes the checksum list.
export function generate({ config, platform, out, release = false, devScheme, insecure = false, verify = true }) {
  const cfg = JSON.parse(readFileSync(config, "utf8"));
  const v = validate(cfg, platform, { release, insecure });
  if (release && (devScheme || insecure)) throw new Error("--dev-scheme and --insecure-http are for local tests, not a release");
  const dir = resolve(out);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "www"), { recursive: true });
  cpSync(join(TOOLS, "plugins", "native-auth"), join(dir, "plugins", "native-auth"), { recursive: true });
  // The libraries come from a committed lockfile (shell/): every one at an exact version with its checksum, so the commit a
  // build is pinned to also fixes what is installed. `npm ci` fails rather than resolve anything new.
  const shell = join(TOOLS, "shell", v.icon ? "icons" : "base");
  for (const f of ["package.json", "package-lock.json"]) cpSync(join(shell, f), join(dir, f));
  writeFileSync(join(dir, "capacitor.config.json"), JSON.stringify(capacitorConfig(v, { devScheme }), null, 2));
  // index.html is the one Capacitor asks of its web folder; offline.html is what the Android app shows when it cannot connect.
  for (const page of ["index.html", "offline.html"]) writeFileSync(join(dir, "www", page), offlinePage(v.name, v.origin));
  run("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error"], dir);
  // --no: run what was installed, never fetch a missing command.
  run("npx", ["--no", "--", "cap", "add", platform], dir);

  if (platform === "ios") {
    const app = join(dir, "ios", "App");
    edit(join(app, "App.xcodeproj", "project.pbxproj"), (t) => patchPbxproj(t, { appId: v.appId, team: v.team, version: v.version, build: v.build, entitlements: true }));
    edit(join(app, "App", "Info.plist"), (t) => patchInfoPlist(t, { name: v.name, http: v.http }));
    writeFileSync(join(app, "App", "App.entitlements"), iosEntitlements(v.host));
  } else {
    const app = join(dir, "android", "app");
    edit(join(app, "src", "main", "AndroidManifest.xml"), (t) => patchAndroidManifest(t, { host: v.host }));
    edit(join(app, "build.gradle"), (t) => patchAppGradle(t, { version: v.version, build: v.build, release }));
    // What Gradle may download: Gradle itself and every library, each by checksum. A file that differs stops the build.
    const gradle = join(dir, "android", "gradle");
    edit(join(gradle, "wrapper", "gradle-wrapper.properties"), patchGradleWrapper);
    if (verify) cpSync(join(TOOLS, "shell", "android", "verification-metadata.xml"), join(gradle, "verification-metadata.xml"));
  }

  if (v.icon) {
    const src = resolve(dirname(resolve(config)), v.icon);
    if (!existsSync(src)) throw new Error(`icon not found: ${v.icon}`);
    mkdirSync(join(dir, "assets"), { recursive: true });
    for (const n of ["icon-only.png", "icon-foreground.png"]) cpSync(src, join(dir, "assets", n));
    run("npx", ["--no", "--", "capacitor-assets", "generate", `--${platform}`, "--iconBackgroundColor", v.color ?? "#ffffff", "--iconBackgroundColorDark", v.color ?? "#ffffff"], dir);
  }
  console.log(`generated ${platform} project for ${v.name} (${v.appId}) at ${dir}`);
  return { dir, ...v };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { config: { type: "string" }, platform: { type: "string" }, out: { type: "string" }, release: { type: "boolean" }, "dev-scheme": { type: "string" }, "insecure-http": { type: "boolean" }, "no-verify": { type: "boolean" } },
  });
  if (!values.config || !values.platform || !values.out) {
    console.error("usage: generate.mjs --config mobile.json --platform ios|android --out <dir> [--release] [--dev-scheme x] [--insecure-http] [--no-verify]");
    process.exit(2);
  }
  try {
    generate({ config: values.config, platform: values.platform, out: values.out, release: !!values.release, devScheme: values["dev-scheme"], insecure: !!values["insecure-http"], verify: !values["no-verify"] });
  } catch (e) {
    console.error(String(e.message ?? e));
    process.exit(1);
  }
}
