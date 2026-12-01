#!/usr/bin/env node
// Adds to a checksum list the aapt2 files for the operating systems the machine that wrote it did not download:
//   node scripts/add-aapt2.mjs <verification-metadata.xml>
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const file = process.argv[2];
let xml = readFileSync(file, "utf8");
const component = /<component group="com\.android\.tools\.build" name="aapt2" version="([^"]+)">([\s\S]*?)<\/component>/g;
const found = [...xml.matchAll(component)];
if (!found.length) throw new Error(`${file}: no aapt2 component`);

for (const [whole, version, body] of found) {
  let added = "";
  for (const os of ["linux", "osx"]) {
    const name = `aapt2-${version}-${os}.jar`;
    if (body.includes(`<artifact name="${name}">`)) continue;
    const url = `https://dl.google.com/dl/android/maven2/com/android/tools/build/aapt2/${version}/${name}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    const sha = createHash("sha256").update(Buffer.from(await res.arrayBuffer())).digest("hex");
    added += `   <artifact name="${name}">\n            <sha256 value="${sha}" origin="Downloaded by add-aapt2.mjs"/>\n         </artifact>\n      `;
    console.log(`added ${name}`);
  }
  if (added) xml = xml.replace(whole, () => whole.replace(/<\/component>$/, () => `${added}</component>`));
}
writeFileSync(file, xml);
