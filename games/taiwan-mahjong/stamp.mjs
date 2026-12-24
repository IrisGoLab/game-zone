// Writes client/build.js, the version a player sees: the version from package.json and a
// datecode, the Taipei date and that day's serial. Run it only for a build that is about to be
// handed over, and commit the result; the game itself never reads today's date.
//
//   node stamp.mjs

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The date in Taipei as YYYYMMDD. */
export const taipeiDate = (when) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format(when).replaceAll("-", "");

/** The datecode after `previous` (or none) on `date`: 01, then 02 for the same day, and so on. */
export function nextDatecode(previous, date) {
  const serial = previous?.startsWith(date) ? Number(previous.slice(8)) + 1 : 1;
  if (serial > 99) throw new Error(`no serial left for ${date}`);
  return `${date}${String(serial).padStart(2, "0")}`;
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`package.json version is not three numbers: ${version}`);
  const file = new URL("./client/build.js", import.meta.url);
  let previous = null;
  try {
    previous = /BUILD = "(\d{10})"/.exec(readFileSync(file, "utf8"))?.[1] ?? null;
  } catch {
    // the first stamp
  }
  const build = nextDatecode(previous, taipeiDate(new Date()));
  writeFileSync(file, `// Written by \`node stamp.mjs\`; do not edit by hand.\nexport const VERSION = "${version}";\nexport const BUILD = "${build}";\n`);
  console.log(`client/build.js  v${version} (${build})`);
}
