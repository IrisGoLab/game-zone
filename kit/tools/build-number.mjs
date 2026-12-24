// Writes game/build.js: the version (copied from listing/listing.json) and a build number.
//   node tools/build-number.mjs --dir <game folder>
// Build number = the date in Taipei (YYYYMMDD) + two digits that count the builds of that day, from 01.
// Run it again on the same day and the last two digits go up by one. It never touches listing.json.
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const BUILD_RE = /^(\d{4})(\d{2})(\d{2})(\d{2})$/;

// the calendar date in Taipei, as YYYYMMDD
export function taipeiDate(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}${p.month}${p.day}`;
}

export function realDate(ymd) {
  const y = +ymd.slice(0, 4), m = +ymd.slice(4, 6), d = +ymd.slice(6, 8);
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 2020 && t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

// what a build.js file says, or null when it does not follow the format
export function readBuild(text) {
  const v = /version:\s*"([^"]*)"/.exec(text), b = /build:\s*"(\d{10})"/.exec(text);
  return v && b ? { version: v[1], build: b[1] } : null;
}

export function buildText(version, build) {
  return `// Made by tools/build-number.mjs. Do not edit by hand: run  node tools/build-number.mjs --dir <your game folder>  again.\n` +
    `window.IRISGO_BUILD = { version: ${JSON.stringify(version)}, build: ${JSON.stringify(build)} };\n`;
}

export function nextBuild(previous, today) {
  if (previous && previous.slice(0, 8) === today) {
    const n = +previous.slice(8) + 1;
    if (n > 99) throw new Error(`Already 99 builds on ${today}. Try again tomorrow.`);
    return today + String(n).padStart(2, "0");
  }
  return today + "01";
}

export function makeBuild(dir, today = taipeiDate()) {
  const listingPath = join(dir, "listing/listing.json");
  if (!existsSync(listingPath)) throw new Error(`${listingPath} not found. Use --dir with your game's folder (the one that has game/ and listing/).`);
  const version = JSON.parse(readFileSync(listingPath, "utf8")).version;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error("listing/listing.json has no version like 1.0.0.");
  if (!existsSync(join(dir, "game"))) throw new Error(`${join(dir, "game")} not found.`);
  const file = join(dir, "game/build.js");
  const prev = existsSync(file) ? readBuild(readFileSync(file, "utf8")) : null;
  const build = nextBuild(prev?.build, today);
  writeFileSync(file, buildText(version, build));
  return { version, build, file };
}

// true when this file is the program that was started; both sides go through realpath, because /tmp is a link to /private/tmp on a Mac
// and node reports the real path in import.meta.url while argv[1] keeps the link
const isMain = () => { try { return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  const a = process.argv.slice(2), i = a.indexOf("--dir"), t = a.indexOf("--today");
  if (i < 0 || !a[i + 1]) { console.error("usage: node tools/build-number.mjs --dir <game folder>"); process.exit(2); }
  const today = t >= 0 ? a[t + 1] : undefined; // tests only
  if (today !== undefined && !/^\d{8}$/.test(today)) { console.error("--today needs YYYYMMDD"); process.exit(2); }
  try {
    const r = makeBuild(a[i + 1], today);
    console.log(`v${r.version} (${r.build})  ->  ${r.file}`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
