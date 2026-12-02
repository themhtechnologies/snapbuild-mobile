// The three modes of the build workflow: what each one signs, keeps and uploads. Read as text; ci.yml runs it for real.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workflow = readFileSync(join(ROOT, ".github", "workflows", "build.yml"), "utf8");
/** The step that starts at this line, up to the next step. */
const step = (start) => {
  const at = workflow.indexOf(start);
  assert.ok(at >= 0, start);
  const end = workflow.indexOf("\n      - ", at + start.length);
  return workflow.slice(at, end < 0 ? undefined : end);
};

test("the workflow takes build, preview, bundle and release, and nothing else", () => {
  assert.match(workflow, /case "\$MODE" in build\|preview\|bundle\|release\)/);
});

test("a bundle is the signed release bundle kept on the run for 90 days, for Android only, and sent nowhere", () => {
  assert.match(workflow, /if \[ "\$MODE" = "bundle" \] && \[ "\$PLATFORM" != "android" \]; then .*exit 1; fi/);
  // signed like a release (not the preview's APK), and kept like one
  assert.match(step("- name: Build (signed APK"), /TASK=bundleRelease\n\s+if \[ "\$MODE" = "preview" \]/);
  assert.match(step("- name: Put the signing key in place"), /if: inputs\.mode != 'build'/);
  const keep = step("- uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02");
  assert.match(keep, /if: inputs\.mode != 'preview'/);
  assert.match(keep, /name: android-\$\{\{ inputs\.mode \}\}/);
  assert.match(keep, /retention-days: 90/);
  // uploaded nowhere: only a release reaches Google Play, and no iOS job runs for it
  assert.match(step("- name: Upload to the Google Play internal track"), /if: inputs\.mode == 'release' &&/);
  assert.doesNotMatch(step("- name: Archive, sign and upload to TestFlight"), /bundle/);
});

test("preview and release are signed; build is not", () => {
  assert.equal(workflow.match(/\[ "\$MODE" = "build" \] \|\| FLAG="--release"/g)?.length, 2);
  assert.match(step("- name: Put the signing key in place"), /if: inputs\.mode != 'build'/);
  assert.match(step("- name: Archive, sign and upload to TestFlight"), /if: inputs\.mode != 'build'/);
});

test("an Android preview is a signed APK kept on the run, never sent to Google Play", () => {
  assert.match(step("- name: Build (signed APK"), /if \[ "\$MODE" = "preview" \]; then TASK=assembleRelease; fi/);
  const name = step("- name: Name the preview app after the app");
  assert.match(name, /if: inputs\.mode == 'preview'/);
  assert.match(name, /node tools\/scripts\/apk-name\.mjs "app\/\$CONFIG"/);
  assert.match(name, /mv \S+\/apk\/release\/app-release\.apk "\$RUNNER_TEMP\/\$NAME"/);
  const keep = step("- name: Keep the preview app on this run");
  assert.match(keep, /if: inputs\.mode == 'preview'/);
  assert.match(keep, /path: \$\{\{ steps\.preview\.outputs\.file \}\}\n/);
  assert.match(keep, /archive: false\n/);
  assert.match(keep, /retention-days: 90/);
  assert.match(step("- name: Upload to the Google Play internal track"), /if: inputs\.mode == 'release' &&/);
});

test("Gradle runs through scripts/gradle.sh, which checks every download and has a second place to download from", () => {
  assert.equal(workflow.match(/bash "\$GITHUB_WORKSPACE\/tools\/scripts\/gradle\.sh" /g)?.length, 2);
  assert.doesNotMatch(workflow, /\.\/gradlew/);
  const sh = readFileSync(join(ROOT, "scripts", "gradle.sh"), "utf8");
  assert.match(sh, /--init-script "\$HERE\/\.\.\/shell\/android\/mirror\.init\.gradle"/);
  // a file that does not match its checksum is never retried elsewhere
  assert.ok(sh.indexOf("Dependency verification failed") < sh.lastIndexOf("./gradlew --no-daemon"));
});

test("only a preview uses the library cache: a release downloads everything, and Gradle is never cached", () => {
  const cache = step("- name: Keep the downloaded libraries for the next preview");
  assert.match(cache, /if: inputs\.mode == 'preview'/);
  assert.match(cache, /~\/\.gradle\/caches\/modules-2\n/);
  assert.doesNotMatch(cache, /wrapper|restore-keys/);
  assert.match(cache, /key: .*hashFiles\('tools\/shell\/android\/verification-metadata\.xml'\)/);
  assert.equal(workflow.match(/actions\/cache/g)?.length, 1);
});

// A plain YAML value with ": " inside is a syntax error, and GitHub then rejects the whole workflow (the error says little).
test("no description or name in the workflows has a colon and a space in an unquoted value", () => {
  for (const file of ["build.yml", "ci.yml"]) {
    const text = readFileSync(join(ROOT, ".github", "workflows", file), "utf8");
    for (const [i, line] of text.split("\n").entries()) {
      const m = /^\s*(?:- )?(description|name):\s+([^'"|>\[{&*!#\s].*)$/.exec(line);
      if (m) assert.ok(!/: /.test(m[2]), `${file}:${i + 1} has ": " in an unquoted value: ${line.trim()}`);
    }
  }
});
