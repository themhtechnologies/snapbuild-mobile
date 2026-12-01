// What a build runs with the developer's signing keys is fixed by the commit it is pinned to: every outside action by full
// commit, and every library by a committed lockfile with checksums. These fail when something would float again.
import { strict as assert } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p) => readFileSync(join(ROOT, ...p), "utf8");
const json = (...p) => JSON.parse(read(...p));

test("every outside action is pinned to a full commit", () => {
  for (const file of readdirSync(join(ROOT, ".github", "workflows"))) {
    for (const [, ref] of read(".github", "workflows", file).matchAll(/^\s*(?:- )?uses:\s*(\S+)/gm)) {
      if (ref.startsWith("./")) continue; // this repository, at the commit already checked out
      assert.match(ref, /@[0-9a-f]{40}$/, `${file}: ${ref}`);
    }
  }
});

for (const variant of ["base", "icons"]) {
  test(`shell/${variant}: the lockfile fixes every library`, () => {
    const pkg = json("shell", variant, "package.json");
    const lock = json("shell", variant, "package-lock.json");
    assert.deepEqual(lock.packages[""].dependencies, pkg.dependencies);
    for (const [name, range] of Object.entries(pkg.dependencies)) assert.match(range, /^(\d+\.\d+\.\d+|file:plugins\/native-auth)$/, name);
    const capacitor = ["core", "cli", "ios", "android"].map((n) => pkg.dependencies[`@capacitor/${n}`]);
    assert.equal(new Set(capacitor).size, 1, `the Capacitor packages differ: ${capacitor}`);
    assert.equal("@capacitor/assets" in pkg.dependencies, variant === "icons");
    for (const [path, p] of Object.entries(lock.packages)) {
      if (!path.startsWith("node_modules/") || p.link) continue;
      assert.match(p.resolved ?? "", /^https:\/\/registry\.npmjs\.org\//, path);
      assert.match(p.integrity ?? "", /^sha512-/, path);
    }
  });
}

test("the generator installs only from the lockfile", () => {
  const src = read("scripts", "generate.mjs");
  assert.match(src, /run\("npm", \["ci", "--ignore-scripts"/);
  assert.doesNotMatch(src, /"install"/);
  for (const [call] of src.matchAll(/run\("npx", \[[^\]]*\]/g)) assert.match(call, /\["--no", "--", /, call);
});

test("shell/android: every file an Android build downloads has a checksum, for GitHub's Linux as well", () => {
  const list = read("shell", "android", "verification-metadata.xml");
  assert.match(list, /<verify-metadata>true<\/verify-metadata>/);
  assert.doesNotMatch(list, /<trusted-artifacts>|<ignored-keys>/);
  for (const os of ["linux", "osx"]) assert.match(list, new RegExp(`<artifact name="aapt2-[0-9.-]+-${os}\\.jar">\\s*<sha256 value="[0-9a-f]{64}"`), os);
  for (const [, component] of list.matchAll(/<artifact [^>]*>([\s\S]*?)<\/artifact>/g)) assert.match(component, /<sha256 value="[0-9a-f]{64}"/);
});
