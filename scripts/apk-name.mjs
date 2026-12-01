// Prints the file name of a settings file's preview .apk. Used by build.yml: node scripts/apk-name.mjs <mobile.json>
import { readFileSync } from "node:fs";
import { apkName } from "./lib.mjs";

console.log(apkName(JSON.parse(readFileSync(process.argv[2], "utf8")).name));
