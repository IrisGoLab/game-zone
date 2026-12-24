#!/usr/bin/env node
// Automatic checks for one game folder (game/, listing/, CREDITS.md).
//
//   node tools/check.mjs --dir <game folder> [--no-browser] [--json]
//
// Rules come from the game package spec (sections 1 to 5 and 8). Output is Traditional Chinese, one line per failed
// rule, each with a short English code. Exit code 0 = passed, 1 = failed, 2 = could not run.
// Only node's own modules and playwright-core (Apache-2.0) are used.
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { realpathSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, appendFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

import { CSP } from "./csp.mjs";
import { NO_BROWSER, isNoBrowserError, launchBrowser, noBrowserMessage } from "./browser.mjs";
export { CSP };

export const LIMITS = { file: 20 * 1024 * 1024, total: 32 * 1024 * 1024, image: 256 * 1024, pathLen: 200, watchMs: 10000 };
const ID_RE = /^[a-z0-9-]{3,32}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const PLAIN_NAME = /^[A-Za-z0-9._-]+$/;
// the date part of a build number (YYYYMMDDNN) must be a real calendar day and NN from 01
function realBuildDate(b) {
  const y = +b.slice(0, 4), m = +b.slice(4, 6), d = +b.slice(6, 8), n = +b.slice(8);
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 2020 && n >= 1 && t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
const CODE_EXT = new Set(["html", "htm", "js", "mjs", "css", "map"]);
const SCAN_EXT = new Set(["html", "htm", "js", "mjs", "css", "svg"]);
const IMG_EXT = new Set(["png", "webp", "jpg", "jpeg"]);
const ALLOWED_TOP = new Set(["game", "listing", "CREDITS.md", "test"]);
const MADE_BY_PLACEHOLDER = /your\s+name\s+here/i;      // what the examples and the template say until somebody writes their own name
const LISTING_KEYS = new Set(["id", "version", "name", "tagline", "description", "madeBy", "players", "network", "input", "icon", "cover", "screenshots", "multiplayer"]);
export const MP_KINDS = ["turns", "realtime", "custom"];
export const KIT_FILE = "game/irisgo-room.js";
const MIME = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8", json: "application/json", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  gif: "image/gif", svg: "image/svg+xml", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", m4a: "audio/mp4", woff: "font/woff",
  woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", txt: "text/plain; charset=utf-8", wasm: "application/wasm",
};
const ext = (p) => (p.includes(".") ? p.slice(p.lastIndexOf(".") + 1).toLowerCase() : "");

// ---------- sources: a folder on disk, or a folder inside a git commit (read without checking anything out) ----------

export function dirSource(root) {
  const entries = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const meta = lstatSync(full);
      const rel = full.slice(root.length + 1).split(sep).join("/");
      if (meta.isSymbolicLink()) entries.push({ path: rel, kind: "symlink", size: 0 });
      else if (meta.isDirectory()) walk(full);
      else if (meta.isFile()) entries.push({ path: rel, kind: "file", size: meta.size });
      else entries.push({ path: rel, kind: "other", size: 0 });
    }
  };
  walk(root);
  return { entries, read: (p) => readFileSync(join(root, p)), root };
}


// ---------- files that steer an AI tool: nowhere in a submission ----------
// A settings folder of an AI tool (.codex, .claude, .agents ...) or a file like AGENTS.md can start a program, or change what the tool does, when somebody opens
// the folder with that tool. So: no path part may start with a dot, and no AGENTS.md / CLAUDE.md / GEMINI.md / mcp.json (any letter case) at any depth.
const AI_NAME = /^(agents|claude|gemini)(\.[^.]+)*\.md$|^mcp\.json$/i;   // also AGENTS.override.md, CLAUDE.local.md
export function aiToolPaths(paths) {
  const hidden = [], named = [];
  for (const p of paths) {
    const parts = p.split("/");
    if (parts.some((x) => x.startsWith("."))) hidden.push(p);
    else if (parts.some((x) => AI_NAME.test(x))) named.push(p);
  }
  return { hidden, named };
}
const aiMessages = (hidden, named, list, where = "") => {
  const out = [];
  if (hidden.length) out.push({ code: "E_HIDDEN_FILE", msg: `${where}有隱藏檔或隱藏資料夾（. 開頭）：${list(hidden)}。AI 工具的設定資料夾（例如 .codex、.claude、.agents）可能在有人用 AI 工具打開這個資料夾時，不經詢問就執行程式；Mac 產生的 .DS_Store 也不能留。請全部刪掉。 (Hidden file or folder: settings of an AI tool can start a program without asking when somebody opens the folder with that tool. Delete it.)` });
  if (named.length) out.push({ code: "E_AI_TOOL_FILE", msg: `${where}有給 AI 工具讀的設定檔：${list(named)}（AGENTS.md、CLAUDE.md、GEMINI.md 和 AGENTS.override.md、CLAUDE.local.md 這類，還有 mcp.json，不分大小寫，放在哪一層都不行）。這類檔案會改變別人的 AI 工具怎麼運作。請刪掉。 (Files that steer an AI tool: they change what the tool of whoever opens the folder does. Delete them.)` });
  return out;
};

// ---------- small helpers ----------

function imageSize(buf, name) {
  try {
    const e = ext(name);
    if (e === "png") return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (e === "webp") {
      const kind = buf.toString("latin1", 12, 16);
      if (kind === "VP8 ") return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      if (kind === "VP8L") {
        const b = buf.readUInt32LE(21);
        return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
      }
      if (kind === "VP8X") return { w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1 };
    }
    if (e === "jpg" || e === "jpeg") {
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) { i += 1; continue; }
        const m = buf[i + 1];
        if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
  } catch { /* fall through */ }
  return null;
}

const lineOf = (text, index) => text.slice(0, index).split("\n").length;
const short = (s, n = 110) => (s.length > n ? s.slice(0, n) + "…" : s).replace(/\s+/g, " ");

function scanText(text) {
  const hits = [];
  for (const m of text.matchAll(/https?:\/\/[^\s"'<>)`\\]*/gi)) {
    if (/^https?:\/\/www\.w3\.org\//i.test(m[0])) continue; // XML namespace names (xmlns, createElementNS) are labels, not requests
    hits.push({ line: lineOf(text, m.index), text: m[0] });
  }
  for (const m of text.matchAll(/(["'`(=]\s*)\/\/(?!\/)[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}[^\s"'`)]*/g)) hits.push({ line: lineOf(text, m.index), text: m[0].trim() });
  return hits;
}

function scanAbsolute(text) {
  const hits = [];
  for (const m of text.matchAll(/(?:src|href|poster|action)\s*=\s*["']\/(?!\/)[^"']*|url\(\s*["']?\/(?!\/)[^)"']*/gi)) hits.push({ line: lineOf(text, m.index), text: m[0] });
  return hits;
}

// ---------- multiplayer: the rules that can be read from the files ----------

export const mpMsg = (zh, fix) => `${zh} 修正：${fix}`;
// the list of released kit files: versions.json next to irisgo-room.js
export function kitVersions() {
  return JSON.parse(readFileSync(new URL("../versions.json", import.meta.url), "utf8"));
}
const stripComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");

function multiplayerStatic({ source, listing, gameFiles, add, warn }) {
  const mp = listing.multiplayer;
  const kit = gameFiles.find((e) => e.path === KIT_FILE);
  if (!kit) add("E_MP_KIT_MISSING", mpMsg("多人遊戲的 game/ 裡沒有 irisgo-room.js。", "把 kit 資料夾裡的 irisgo-room.js 原封不動複製到 game/irisgo-room.js。"));
  else {
    const released = kitVersions()[mp.kit];
    const sha = createHash("sha256").update(source.read(KIT_FILE)).digest("hex");
    if (!released) add("E_MP_KIT_UNKNOWN", mpMsg(`listing 寫的 kit 版本 ${mp.kit} 不是已發布的版本（已發布：${Object.keys(kitVersions()).join("、")}）。`, "把 multiplayer.kit 改成已發布的版本，並換成那個版本的 irisgo-room.js。"));
    else if (released.sha256 !== sha) add("E_MP_KIT_CHANGED", mpMsg(`game/irisgo-room.js 和 kit ${mp.kit} 的正式檔案不一樣（sha256 ${sha.slice(0, 12)}…）。`, "不要修改這個檔案，重新從 kit 資料夾複製一份；需要的功能請改在你自己的程式裡做。"));
  }
  const files = gameFiles.filter((e) => e.path !== KIT_FILE && ["html", "htm", "js", "mjs"].includes(ext(e.path)) && e.size <= LIMITS.file).map((e) => ({ rel: e.path.slice(5), text: source.read(e.path).toString("utf8") }));
  const index = source.read("game/index.html").toString("utf8");
  if (!/<script[^>]+src=["'](?:\.\/)?irisgo-room\.js["']/i.test(index)) add("E_MP_KIT_NOT_USED", mpMsg("game/index.html 沒有載入 irisgo-room.js。", "在你自己的 script 之前加一行 <script src=\"irisgo-room.js\"></script>。"));
  const net = [], rnd = [], pause = [];
  let soloTurns = false;
  // a turns game with nothing hidden may say so in IrisGoRoom.start ({ openInformation: true }); the dry run proves it (mpcheck: E_MP_OPEN_HIDDEN), and then a generator marked solo-only may stay
  const openInfo = mp.kind === "turns" && files.some((f) => /\bIrisGoRoom\.start\s*\(/.test(stripComments(f.text)) && /\bopenInformation\s*:\s*true\b/.test(stripComments(f.text)));
  const rndLib = [];
  for (const f of files) {
    const code = stripComments(f.text);
    // a bundled library (minified: some line is very long, like three.js): only real calls count, not words in strings or typeof
    const lib = f.text.split("\n").some((l) => l.length > 2000);
    // fetch( is allowed for the game's own files; an address written out as text must not have a scheme (data: is fine) or start with / or //
    for (const m of code.matchAll(/\bfetch\s*\(\s*(["'`])([^"'`]*)/g)) if (/^\s*(?:\/|[a-z][a-z0-9+.-]*:)/i.test(m[2]) && !/^\s*data:/i.test(m[2])) net.push(`${f.rel} 第 ${code.slice(0, m.index).split("\n").length} 行`);
    code.split("\n").forEach((line, i) => {
      if ((lib ? /\bnew\s+(?:WebSocket|EventSource|XMLHttpRequest|RTCPeerConnection|WebTransport)\s*\(|\b(?:importScripts|sendBeacon)\s*\(/ : /\b(XMLHttpRequest|WebSocket|EventSource|sendBeacon|RTCPeerConnection|RTCDataChannel|WebTransport|importScripts)\b|\bfetch\b(?!\s*\()/).test(line)) net.push(`${f.rel} 第 ${i + 1} 行`);
      if (mp.kind !== "custom" && /Math\.random|crypto\.getRandomValues|mulberry|0x6d2b79f5|\bsfc32|xoshiro|xorshift|splitmix|\b1664525\b|\b1013904223\b|seedrandom/i.test(line)) {
        const orig = f.text.split("\n")[i] ?? "";
        if (lib) rndLib.push(`${f.rel} 第 ${i + 1} 行`);
        else if (!/cosmetic/i.test(orig) && !((mp.kind === "realtime" || openInfo) && /solo-only/i.test(orig))) {       // a realtime game, or a turns game with openInformation, may keep a generator for single-player play only: the dry run proves it is not used in a room
          rnd.push(`${f.rel} 第 ${i + 1} 行`);
          if (/solo-only/i.test(orig)) soloTurns = true;
        }
      }
      if ((lib ? /addEventListener\(\s*["']visibilitychange["']/ : /addEventListener\(\s*["']visibilitychange["']|document\.hidden|visibilityState/).test(line) || (/addEventListener\(\s*["']blur["']/.test(line) && /paus/i.test(line))) pause.push(`${f.rel} 第 ${i + 1} 行`);
    });
  }
  const l3 = (a) => a.slice(0, 3).join("、") + (a.length > 3 ? ` 等共 ${a.length} 處` : "");
  if (net.length) add("E_MP_NET_OTHER", mpMsg(`除了 irisgo-room.js 以外的檔案用了不允許的網路功能：${l3(net)}。允許的只有 fetch() 讀遊戲資料夾裡自己的檔案（相對路徑、GET、不帶 body，例如圖片 fetch → blob → createImageBitmap）；位址寫成 http:、https:、ws: 開頭、// 或 / 開頭的 fetch，以及 XMLHttpRequest、WebSocket、EventSource、sendBeacon、RTCPeerConnection、RTCDataChannel、WebTransport、importScripts 都不行。`, "所有連線都交給 irisgo-room.js；需要傳資料就用 kit 的 world / rules / api.send；讀圖片請用相對路徑，例如 fetch(\"img/a.png\")。"));
  if (rnd.length) add("E_MP_OWN_RANDOM", mpMsg(`遊戲自己產生亂數（Math.random、自己寫的亂數函式或 crypto）：${l3(rnd)}。${soloTurns ? "turns 遊戲的 solo-only 註解不免除檢查：隱藏的牌要靠 kit 的 rng（如果遊戲沒有任何隱藏資訊，可以在 IrisGoRoom.start 寫 openInformation: true，檢查會證明這件事）。" : ""}`, "所有亂數都用 create() 收到的 rng(\"名稱\")，例如 rng(\"deck\").shuffle(list)；只做畫面裝飾的亂數，在同一行加註解 cosmetic；realtime 遊戲（或宣告 openInformation: true 的 turns 遊戲）只在單人遊玩時用的亂數，在同一行加註解 solo-only（多人房間裡用到會被 dry run 抓到）。"));
  if (rndLib.length && mp.kind !== "custom") warn("W_MP_LIB_RANDOM", mpMsg(`打包進來的函式庫（壓縮過的檔案）裡有 Math.random：${l3(rndLib)}。這可能來自函式庫（例如產生 id），不算違規；遊戲的規則和 world 仍然不可以用，realtime 的多人測試會用同一個 seed 玩兩次來確認結果一樣。`, "確定這些亂數不影響遊戲的結果；遊戲自己的亂數一律用 rng(\"名稱\")。"));
  if (pause.length) warn("W_MP_OWN_PAUSE", mpMsg(`遊戲自己處理了視窗隱藏或用失焦來暫停（visibilitychange / document.hidden / blur 暫停）：${l3(pause)}。這也可能來自打包進來的函式庫。`, "房間裡的暫停由 kit 統一處理；這類程式只能在單人遊玩時生效（IrisGoRoom.status().role === \"solo\"）。"));
  const starts = files.filter((f) => /IrisGoRoom\.start\s*\(/.test(stripComments(f.text)));
  if (!starts.length) add("E_MP_NO_START", mpMsg("遊戲沒有呼叫 IrisGoRoom.start({...})。", "在 index.html 的 script 裡呼叫 IrisGoRoom.start，設定 kind、id、minPlayers、maxPlayers。"));
  else {
    const full = stripComments(starts[0].text), t = full.slice(full.search(/IrisGoRoom\.start\s*\(/));
    const kind = /\bkind\s*:\s*["'](\w+)["']/.exec(t)?.[1];
    const id = /\bid\s*:\s*["']([^"']+)["']/.exec(t)?.[1];
    if (kind && kind !== mp.kind) add("E_MP_KIND_MISMATCH", mpMsg(`listing 寫 multiplayer.kind 是 ${mp.kind}，但 IrisGoRoom.start 寫的是 ${kind}。`, "兩邊要一致。"));
    if (id && id !== listing.id) add("E_MP_ID_MISMATCH", mpMsg(`IrisGoRoom.start 的 id 是 ${id}，但 listing 的 id 是 ${listing.id}。`, "兩邊要一致，否則房間裡會認不出同一款遊戲。"));
    const ver = /\bversion\s*:\s*["']([^"']+)["']/.exec(t)?.[1];
    if (!ver) add("E_MP_VERSION_MISMATCH", mpMsg("IrisGoRoom.start 沒有寫 version。", `加上 version: "${listing.version}"（和 listing 的 version 一樣）；kit 靠它分辨房間裡的人是不是同一版。`));
    else if (ver !== listing.version) add("E_MP_VERSION_MISMATCH", mpMsg(`IrisGoRoom.start 的 version 是 ${ver}，但 listing 的 version 是 ${listing.version}。`, "兩邊要一致；每次改版兩個地方一起改。"));
    const mn = /\bminPlayers\s*:\s*(\d+)/.exec(t)?.[1], mx = /\bmaxPlayers\s*:\s*(\d+)/.exec(t)?.[1];
    if ((mn && +mn !== listing.players.min) || (mx && +mx !== listing.players.max)) add("E_MP_PLAYERS_MISMATCH", mpMsg(`IrisGoRoom.start 的人數（${mn}–${mx}）和 listing 的 players（${listing.players.min}–${listing.players.max}）不一樣。`, "兩邊要一致。"));
  }
}

// ---------- the static rules ----------

export function staticChecks({ source, id, version, folderLabel }) {
  const fail = [];
  const warn = [];
  const add = (list, code, msg) => list.push({ code, msg });
  const entries = source.entries;
  const by = new Map(entries.map((e) => [e.path, e]));
  const list = (items, n = 3) => items.slice(0, n).join("、") + (items.length > n ? ` 等共 ${items.length} 個` : "");

  const bad = entries.filter((e) => e.kind !== "file");
  if (bad.length) add(fail, "E_SYMLINK", `資料夾裡有捷徑（symlink）或不是一般檔案的東西：${list(bad.map((e) => e.path))}。請把它換成真正的檔案。`);

  // layout (spec 1)
  const tops = new Set(entries.map((e) => e.path.split("/")[0]));
  for (const name of ["game/index.html", "listing/listing.json", "CREDITS.md"]) if (!by.has(name)) add(fail, "E_LAYOUT_MISSING", `缺少 ${name}。資料夾要有 game/index.html、listing/listing.json、CREDITS.md。`);
  const extra = [...tops].filter((t) => !ALLOWED_TOP.has(t));
  if (extra.length) add(fail, "E_LAYOUT_EXTRA", `資料夾最外層多了不該有的東西：${list(extra)}。只能有 game/、listing/、CREDITS.md（和可選的 test/）。`);

  const gameFiles = entries.filter((e) => e.path.startsWith("game/") && e.kind === "file");
  const oddName = [], longName = [];
  for (const e of gameFiles) {
    const rel = e.path.slice(5);
    if (!rel.split("/").some((s) => s.startsWith("."))) { if (rel.split("/").some((s) => !PLAIN_NAME.test(s))) oddName.push(rel); }
    if (rel.length > LIMITS.pathLen) longName.push(rel);
  }
  { const ai = aiToolPaths(entries.map((e) => e.path)); for (const m of aiMessages(ai.hidden, ai.named, list)) add(fail, m.code, m.msg); }   // the whole folder, not only game/
  if (oddName.length) add(fail, "E_FILENAME", `game/ 裡的檔名只能用英文字母、數字、-、_、.：${list(oddName)}。請改檔名（程式裡的引用也要一起改）。`);
  if (longName.length) add(fail, "E_FILENAME_LONG", `檔案路徑超過 ${LIMITS.pathLen} 個字元：${list(longName)}。`);

  // listing (spec 4)
  let listing = null;
  if (by.has("listing/listing.json")) {
    try {
      listing = JSON.parse(source.read("listing/listing.json").toString("utf8"));
    } catch (e) {
      add(fail, "E_LISTING_JSON", `listing/listing.json 不是正確的 JSON 格式（${short(e.message, 60)}）。`);
    }
  }
  const lp = [];
  const str = (v) => typeof v === "string" && v.trim() !== "";
  const bi = (v, name, max) => {
    if (!v || typeof v !== "object" || !str(v["zh-TW"]) || !str(v.en)) lp.push(`${name} 要同時有 zh-TW 和 en 兩種文字`);
    else if (max && (v["zh-TW"].length > max || v.en.length > max)) lp.push(`${name} 不能超過 ${max} 個字元`);
  };
  if (listing && typeof listing === "object" && !Array.isArray(listing)) {
    const unknown = Object.keys(listing).filter((k) => !LISTING_KEYS.has(k));
    if (unknown.length) lp.push(`不認得的欄位：${unknown.join("、")}（這些欄位只有 IrisGo 工程團隊會設定，請刪掉）`);
    if (!ID_RE.test(String(listing.id))) lp.push("id 要是 3 到 32 個小寫英文、數字或 -");
    if (!SEMVER.test(String(listing.version))) lp.push("version 要是 1.0.0 這種三段數字");
    bi(listing.name, "name"); bi(listing.tagline, "tagline", 80); bi(listing.description, "description");
    if (!str(listing.madeBy)) lp.push("madeBy 不能空白");
    else if (MADE_BY_PLACEHOLDER.test(listing.madeBy)) lp.push("madeBy 還是範例的占位文字「YOUR NAME HERE」，要改成做這款遊戲的人的名字");
    const mpl = listing.multiplayer;
    if (mpl === undefined) {
      if (!(listing.players && listing.players.min === 1 && listing.players.max === 1)) lp.push("players 要是 {\"min\":1,\"max\":1}（單人遊戲。要做多人遊戲請加 multiplayer 欄位，見 AGENTS.md）");
      if (listing.network !== "none") lp.push("network 要是 \"none\"（單人遊戲完全離線。要做多人遊戲請加 multiplayer 欄位，見 AGENTS.md）");
    } else {
      const pl = listing.players;
      if (!(mpl && typeof mpl === "object" && MP_KINDS.includes(mpl.kind) && SEMVER.test(String(mpl.kit)) && Object.keys(mpl).length === 2)) lp.push(`multiplayer 要是 {"kind":"turns"|"realtime"|"custom","kit":"1.0.0"}`);
      if (!(pl && Number.isInteger(pl.min) && Number.isInteger(pl.max) && pl.min >= 1 && pl.min <= 2 && pl.max >= 2 && pl.max <= 8 && pl.min <= pl.max)) lp.push("多人遊戲的 players 要是 min 1（真的能一個人玩）或 2，max 2 到 8");
      if (listing.network !== "friends") lp.push("多人遊戲的 network 要是 \"friends\"");
    }
    if (!Array.isArray(listing.input) || !listing.input.length || listing.input.some((i) => !["mouse", "keyboard", "touch"].includes(i))) lp.push("input 要是 mouse、keyboard、touch 其中至少一個");
    if (!str(listing.icon)) lp.push("缺少 icon");
    if (listing.cover !== undefined && !(listing.cover && str(listing.cover.file))) lp.push("cover 要有 file");
    if (listing.cover) bi(listing.cover.alt, "cover.alt");
    if (listing.screenshots !== undefined) {
      if (!Array.isArray(listing.screenshots) || listing.screenshots.length < 1 || listing.screenshots.length > 3) lp.push("screenshots 要放 1 到 3 張");
      else listing.screenshots.forEach((s, i) => (str(s?.file) ? bi(s.alt, `screenshots[${i}].alt`) : lp.push(`screenshots[${i}] 要有 file`)));
    }
    const words = [listing.name, listing.tagline, listing.description].flatMap((v) => (v && typeof v === "object" ? Object.values(v) : [])).filter(str);
    if (words.some((w) => /\b(top|best)\b|第一名/i.test(w))) lp.push("文字裡不能出現 Top、Best、第一名 這類字");
    if (listing.id === "my-game" || listing.name?.en === "My Game") lp.push("還是範例的 id 或名稱（my-game / My Game），請改成你自己的遊戲");
  } else if (listing !== null) lp.push("listing.json 最外層要是一個物件");
  if (lp.length) add(fail, "E_LISTING", `listing/listing.json 有問題：${lp.join("；")}。`);

  if (listing && typeof listing === "object") {
    if (listing.version !== version) add(fail, "E_VERSION_MISMATCH", `listing.json 的 version 是 ${JSON.stringify(listing.version)}，但資料夾和分支是 ${version}，兩邊要一樣。`);
    if (listing.id !== id) add(fail, "E_ID_MISMATCH", `listing.json 的 id 是 ${JSON.stringify(listing.id)}，但資料夾和分支是 ${id}，兩邊要一樣。`);
    // build number (a reminder only: games made before this existed must not turn red)
    {
      const cmd = `node tools/build-number.mjs --dir ${folderLabel ?? `games/${id}/${version}`}`;
      const fix = `請在專案根目錄執行：${cmd}（會產生或更新 game/build.js，再一起 commit）。`;
      const bf = by.get("game/build.js");
      if (!bf || bf.kind !== "file") add(warn, "W_BUILD_NUMBER", `game/build.js 不存在，遊戲畫面上看不到版本和 build number。${fix}`);
      else {
        const bt = source.read("game/build.js").toString("utf8");
        const bv = /version:\s*"([^"]*)"/.exec(bt)?.[1], bb = /build:\s*"(\d{10})"/.exec(bt)?.[1];
        if (!bv || !bb) add(warn, "W_BUILD_NUMBER", `game/build.js 的格式不對（要有 version 和 10 位數的 build）。${fix}`);
        else if (bv !== listing.version) add(warn, "W_BUILD_NUMBER", `game/build.js 的 version（${bv}）和 listing.json 的 version（${listing.version}）不一樣。${fix}`);
        else if (!realBuildDate(bb)) add(warn, "W_BUILD_NUMBER", `game/build.js 的 build number ${bb} 日期不存在或數字不對（要是 YYYYMMDD + 兩位數，例如 2026122401）。${fix}`);
      }
    }

    // pictures (spec 4)
    const files = [["icon", listing.icon]];
    if (listing.cover?.file) files.push(["cover", listing.cover.file]);
    for (const s of listing.screenshots ?? []) if (s?.file) files.push(["screenshot", s.file]);
    const picBad = [];
    for (const [role, file] of files) {
      if (!str(file) || !PLAIN_NAME.test(file) || !IMG_EXT.has(ext(file))) { picBad.push(`${file}（圖檔要是 png、webp 或 jpg，檔名只用英數 - _ .）`); continue; }
      const e = by.get(`listing/${file}`);
      if (!e) { picBad.push(`${file}（listing/ 裡找不到）`); continue; }
      if (e.size > LIMITS.image) { picBad.push(`${file}（${Math.ceil(e.size / 1024)} KB，每張上限 256 KB）`); continue; }
      const dim = imageSize(source.read(`listing/${file}`), file);
      if (!dim) { picBad.push(`${file}（讀不出圖片尺寸，檔案可能壞了）`); continue; }
      if (role === "icon" && (dim.w !== dim.h || ext(file) !== "png")) picBad.push(`${file}（icon 要是正方形 PNG，現在是 ${dim.w}×${dim.h}）`);
      if (role !== "icon" && Math.abs(dim.w / dim.h - 16 / 9) > 0.02) picBad.push(`${file}（封面和截圖要是 16:9，現在是 ${dim.w}×${dim.h}）`);
    }
    if (picBad.length) add(fail, "E_LISTING_IMAGE", `上架圖片有問題：${picBad.join("；")}。`);

    // alt text has to say what is in the picture (not the game name, not a stock phrase, and not the same for two pictures)
    const GENERIC = new Set(["遊戲畫面", "遊戲截圖", "截圖", "畫面", "封面", "遊戲封面", "封面圖", "圖片", "gamescreen", "gamescreenshot", "screenshot", "screen", "cover", "coverimage", "coverart", "image", "picture", "gameplay"]);
    const norm = (t) => String(t).toLowerCase().replace(/[\s\d\p{P}]+/gu, "");
    const names = new Set([listing.name?.["zh-TW"], listing.name?.en].filter(str).map(norm));
    const alts = [["cover", listing.cover?.alt], ...(listing.screenshots ?? []).map((sh, i) => [`screenshots[${i}]（${sh?.file}）`, sh?.alt])].filter(([, a]) => a && typeof a === "object" && str(a["zh-TW"]) && str(a.en));
    const altBad = [];
    for (const [where, a] of alts) {
      for (const [lang, min] of [["zh-TW", 10], ["en", 30]]) {
        const text = a[lang].trim();
        if (GENERIC.has(norm(text)) || names.has(norm(text))) altBad.push(`${where} 的 ${lang} 說明「${short(text, 30)}」只是遊戲名稱或籠統的字`);
        else if ([...text].length < min) altBad.push(`${where} 的 ${lang} 說明「${short(text, 30)}」太短（${lang === "en" ? "英文至少 30 個字元" : "中文至少 10 個字"}）`);
      }
    }
    const seenAlt = new Map();
    for (const [where, a] of alts) for (const lang of ["zh-TW", "en"]) {
      const key = lang + norm(a[lang]);
      if (seenAlt.has(key)) altBad.push(`${seenAlt.get(key)} 和 ${where} 的 ${lang} 說明一樣`);
      else seenAlt.set(key, where);
    }
    if (altBad.length) add(fail, "E_ALT_TEXT", `圖片說明（alt）要寫出這張圖裡有什麼，每張圖各寫各的，例如「夜空下的玻璃罐接住螢火蟲，右上方有一隻飛蛾」：${list(altBad, 4)}。`);
  }

  if (listing && typeof listing === "object" && listing.multiplayer && MP_KINDS.includes(listing.multiplayer.kind) && !lp.length) multiplayerStatic({ source, listing, gameFiles, add: (code, msg) => add(fail, code, msg), warn: (code, msg) => add(warn, code, msg) });

  // sizes (spec 8.5)
  const big = gameFiles.filter((e) => e.size > LIMITS.file);
  if (big.length) add(fail, "E_SIZE_FILE", `單一檔案不能超過 20 MB：${list(big.map((e) => `${e.path.slice(5)}（${(e.size / 1048576).toFixed(1)} MB）`))}。`);
  const total = gameFiles.reduce((s, e) => s + e.size, 0);
  if (total > LIMITS.total) add(fail, "E_SIZE_TOTAL", `game/ 整個資料夾不能超過 32 MB，現在是 ${(total / 1048576).toFixed(1)} MB。`);

  // credits (spec 5)
  if (by.has("CREDITS.md")) {
    const credits = source.read("CREDITS.md").toString("utf8");
    if (credits.trim().length < 20) add(fail, "E_CREDITS_EMPTY", "CREDITS.md 幾乎是空的，請寫下每個素材和程式庫的來源、作者、授權。");
    const missing = gameFiles
      .map((e) => e.path.slice(5))
      .filter((p) => !CODE_EXT.has(ext(p)) && !p.split("/").some((s) => s.startsWith(".")))
      .filter((p) => {
        const parts = p.split("/");
        const names = [p, parts[parts.length - 1], ...parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/") + "/")];
        return !names.some((n) => credits.includes(n));
      });
    if (missing.length) add(fail, "E_CREDITS_ASSET", `CREDITS.md 沒有提到這些素材檔：${list(missing, 5)}。每個圖、音效、字型、資料檔都要有一行（檔名或所在資料夾、作者、來源、授權）。`);
    if (/\b(A?GPL|LGPL)\b|GNU (Affero |Lesser )?General Public/i.test(credits)) add(fail, "E_LICENSE_GPL", "CREDITS.md 提到 GPL / LGPL / AGPL 授權。這類授權的素材和程式庫不能用，請換成 MIT、BSD、Apache-2.0、CC0 之類的。");
  }

  // outside references and forbidden things inside game/ (spec 8.4, 2)
  const urls = [], abs = [], gpl = [], dyn = [], full = [];
  for (const e of gameFiles) {
    if (!SCAN_EXT.has(ext(e.path)) || e.size > LIMITS.file) continue;
    const text = source.read(e.path).toString("utf8");
    const rel = e.path.slice(5);
    for (const h of scanText(text)) urls.push(`${rel} 第 ${h.line} 行 ${short(h.text, 70)}`);
    for (const h of scanAbsolute(text)) abs.push(`${rel} 第 ${h.line} 行 ${short(h.text, 60)}`);
    if (/GNU (Affero |Lesser )?General Public License|SPDX-License-Identifier:\s*A?L?GPL/i.test(text)) gpl.push(rel);
    if (/\beval\s*\(|new\s+Function\s*\(|\bWebAssembly\b/.test(text)) dyn.push(rel);
    if (/requestFullscreen/.test(text)) full.push(rel);
  }
  if (urls.length) add(fail, "E_EXTERNAL_URL", `game/ 裡有外部網址，遊戲不能連外（註解裡的也要刪）：${list(urls)}。`);
  if (abs.length) add(fail, "E_ABSOLUTE_PATH", `路徑不能用 / 開頭，要用 ./ 開頭的相對路徑：${list(abs)}。`);
  if (gpl.length) add(fail, "E_LICENSE_GPL", `這些檔案帶有 GPL / LGPL / AGPL 授權文字，不能用：${list(gpl)}。`);
  if (dyn.length) add(warn, "W_DYNAMIC_CODE", `${list(dyn)} 用了 eval、new Function 或 WebAssembly，遊戲視窗會擋掉這些，請確認遊戲沒有因此壞掉。`);
  if (full.length) add(warn, "W_FULLSCREEN", `${list(full)} 呼叫了全螢幕功能，遊戲不要自己做全螢幕（App 有按鈕）。`);

  return { fail, warn, listing, gameFiles };
}

// ---------- the headless load (spec 8.6): same CSP as the App, 10 seconds, nothing may leave the folder ----------

function startServer(gameDir, id) {
  const root = resolve(gameDir);
  const server = createServer((req, res) => {
    const send = (code, body, type = "text/plain") => { res.writeHead(code, { "content-type": type, "content-security-policy": CSP, "cache-control": "no-store" }); res.end(body); };
    if (req.method !== "GET") return send(405, "no");
    let path;
    try { path = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { return send(400, "bad"); }
    const prefix = `/${id}/`;
    if (!path.startsWith(prefix)) return send(404, "not found");
    let rel = path.slice(prefix.length) || "index.html";
    if (rel.endsWith("/")) rel += "index.html";
    const file = resolve(root, rel);
    if (file !== root && !file.startsWith(root + sep)) return send(403, "no");
    try {
      if (!lstatSync(file).isFile()) return send(404, "not found");
      send(200, readFileSync(file), MIME[ext(file)] ?? "application/octet-stream");
    } catch { send(404, "not found"); }
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, origin: `http://127.0.0.1:${server.address().port}` })));
}

async function watch(browser, url, { allow, mode, mp }) {
  const seen = { csp: [], errors: [], leaks: [], loadError: null, shots: [] };
  const context = await browser.newContext({ viewport: { width: 960, height: 600 }, acceptDownloads: false, serviceWorkers: "block" });
  const leak = (u) => { if (!seen.leaks.includes(u)) seen.leaks.push(u); };
  await context.route("**/*", (route) => (allow(route.request().url()) ? route.continue() : (leak(route.request().url()), route.abort())));
  await context.routeWebSocket(/.*/, (ws) => { if (!mp) leak(ws.url()); ws.close(); });
  const page = await context.newPage();
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  page.on("popup", (p) => { leak(`window.open ${p.url()}`); p.close().catch(() => {}); });
  const note = (raw) => { const text = raw.replace(/file:\/\/\/\S*?\/game\//g, ""); return (/Content Security Policy|Refused to|violates/i.test(text) ? seen.csp : seen.errors).push(short(text, 160)); };
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const at = m.location()?.url ?? "";
    if (at && !allow(at) && /Failed to load resource/.test(m.text())) return; // an outside request we already stopped; reported as a leak
    note(m.text());
  });
  page.on("pageerror", (e) => note(`${e.name}: ${e.message}`));
  page.on("requestfailed", (r) => { if (allow(r.url())) note(`requestfailed ${r.url()} ${r.failure()?.errorText ?? ""}`); });
  const t0 = Date.now();
  try {
    await page.goto(url, { waitUntil: "load", timeout: 10000 });
  } catch (e) {
    seen.loadError = short(e.message, 120);
  }
  if (!seen.loadError) {
    const at = async (ms, fn) => { await page.waitForTimeout(Math.max(0, ms - (Date.now() - t0))); await fn().catch(() => {}); };
    await at(2000, async () => seen.shots.push(await page.screenshot()));
    if (!mp) await at(4000, async () => {
      await page.mouse.click(480, 300);
      for (const k of ["Space", "ArrowRight", "ArrowLeft", "Enter"]) await page.keyboard.press(k);
    });
    await at(LIMITS.watchMs, async () => seen.shots.push(await page.screenshot()));
  }
  await context.close();
  return seen;
}

async function drawsSomething(browser, shots) {
  const page = await browser.newPage();
  try {
    for (const png of shots) {
      const ratio = await page.evaluate(async (b64) => {
        const img = new Image();
        img.src = "data:image/png;base64," + b64;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.width; c.height = img.height;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data;
        const count = new Map();
        for (let i = 0; i < d.length; i += 4) { const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]; count.set(k, (count.get(k) ?? 0) + 1); }
        let top = 0; for (const n of count.values()) if (n > top) top = n; // a loop: Math.max(...) overflows the stack on a picture with very many colours
        return 1 - top / (d.length / 4);
      }, png.toString("base64"));
      if (ratio > 0.0005) return true;
    }
    return false;
  } finally { await page.close(); }
}

export async function browserChecks({ gameDir, id, mp = false }) {
  const fail = [];
  const pw = await import("playwright-core");
  const browser = await launchBrowser(pw, "chromium", { headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
  const { server, origin } = await startServer(gameDir, id);
  const root = resolve(gameDir);
  const fileUrl = pathToFileURL(join(root, "index.html")).href;
  try {
    const [web, file] = await Promise.all([
      watch(browser, `${origin}/${id}/`, { allow: (u) => u.startsWith(origin + "/"), mp }),
      watch(browser, fileUrl, { allow: (u) => u.startsWith("file://") && decodeURIComponent(new URL(u).pathname).startsWith(root + sep), mp }),
    ]);
    const three = (a) => a.slice(0, 3).map((s) => `「${s}」`).join("");
    if (web.loadError) fail.push({ code: "E_LOAD", msg: `遊戲頁面載入不起來（${web.loadError}）。` });
    if (web.csp.length) fail.push({ code: "E_CSP", msg: `遊戲做了遊戲視窗安全規則不允許的事（共 ${web.csp.length} 次）：${three([...new Set(web.csp)])}。` });
    if (web.errors.length) fail.push({ code: "E_CONSOLE", msg: `前 10 秒內瀏覽器主控台出現錯誤（共 ${web.errors.length} 次）：${three([...new Set(web.errors)])}。` });
    const leaks = [...new Set([...web.leaks, ...file.leaks])];
    if (leaks.length) fail.push({ code: "E_NET_LEAVE", msg: `遊戲嘗試連到資料夾以外的地方：${three(leaks.map((u) => short(u, 70)))}。遊戲不能連網。` });
    if (!web.loadError && !(await drawsSomething(browser, web.shots))) fail.push({ code: "E_BLANK", msg: "遊戲開啟後 10 秒內畫面一直是空白（或只有單一顏色）。" });
    const fileErrs = [...file.csp, ...file.errors];
    if (file.loadError || fileErrs.length) fail.push({ code: "E_FILE_OPEN", msg: `直接雙擊 index.html 打開時會出錯：${file.loadError ?? three([...new Set(fileErrs)])}。常見原因：用了 type="module"，或用 fetch / XMLHttpRequest 讀自己的檔案。請改成一般的 <script src="./x.js">，資料用 JS 檔放進去。` });
  } finally {
    server.close();
    await browser.close();
  }
  return fail;
}


// ---------- pictures must differ: the cover and each screenshot show a different moment ----------

export const SIMILAR_BELOW = 0.02; // mean colour difference (0..1) of 48x27 thumbnails; firefly-jar 1.0.0 cover/shot = 0.002, different scenes >= 0.029

export async function similarPictures({ source, listing }) {
  const files = [listing.cover?.file, ...(listing.screenshots ?? []).map((x) => x?.file)].filter(Boolean);
  if (files.length < 2) return [];
  const mime = { png: "image/png", webp: "image/webp", jpg: "image/jpeg", jpeg: "image/jpeg" };
  const data = files.map((f) => [mime[ext(f)], source.read(`listing/${f}`).toString("base64")]);
  const pw = await import("playwright-core");
  const browser = await launchBrowser(pw, "chromium", { headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
  try {
    const page = await browser.newPage();
    const thumbs = await page.evaluate(async (list) => {
      const out = [];
      for (const [type, b64] of list) {
        const img = new Image();
        img.src = `data:${type};base64,${b64}`;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = 48; c.height = 27;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0, 48, 27);
        out.push(Array.from(g.getImageData(0, 0, 48, 27).data));
      }
      return out;
    }, data);
    const similar = [];
    for (let i = 0; i < thumbs.length; i += 1) for (let j = i + 1; j < thumbs.length; j += 1) {
      let sum = 0;
      for (let k = 0; k < thumbs[i].length; k += 4) sum += (Math.abs(thumbs[i][k] - thumbs[j][k]) + Math.abs(thumbs[i][k + 1] - thumbs[j][k + 1]) + Math.abs(thumbs[i][k + 2] - thumbs[j][k + 2])) / 3;
      const mean = sum / (thumbs[i].length / 4) / 255;
      if (mean < SIMILAR_BELOW) similar.push(`${files[i]} 和 ${files[j]}`);
    }
    return similar;
  } finally { await browser.close(); }
}

// ---------- the whole run ----------

export async function runChecks({ repo, branch, ref = "HEAD", base = "origin/main", dir, browser = true }) {
  const fail = [];
  const warn = [];
  let id, version, source, label;
  if (dir) {
    source = dirSource(resolve(dir));
    label = dir;
    const listing = (() => { try { return JSON.parse(source.read("listing/listing.json").toString("utf8")); } catch { return {}; } })();
    id = listing.id; version = listing.version;
  } else {
    return { ok: false, id: null, version: null, fail: [{ code: "E_NO_DIR", msg: "請用 --dir <遊戲資料夾> 指定要檢查的資料夾。" }], warn };
  }
  const s = staticChecks({ source, id, version, folderLabel: label });
  fail.push(...s.fail);
  warn.push(...s.warn);
  if (browser && s.listing && !fail.some((f) => ["E_LISTING", "E_LISTING_IMAGE", "E_SYMLINK", "E_LAYOUT_MISSING"].includes(f.code))) {
    try {
      const similar = await similarPictures({ source, listing: s.listing });
      if (similar.length) fail.push({ code: "E_SHOT_SIMILAR", msg: `這些圖看起來幾乎是同一個畫面：${similar.join("；")}。封面和每張截圖要在不同的時間點截，例如標題畫面、遊戲進行中、結算畫面各一張。` });
    } catch (e) {
      if (isNoBrowserError(e)) fail.push({ code: NO_BROWSER, msg: noBrowserMessage() });
      else fail.push({ code: "E_INTERNAL", msg: `圖片比對沒跑起來（${short(e.message, 100)}）。這不是你的問題，請告訴 IrisGo 工程團隊。` });
    }
  }
  if (!fail.some((f) => !["E_BRANCH_SCOPE", "E_BRANCH_EMPTY", "E_VERSION_TAKEN", NO_BROWSER].includes(f.code)) && browser && !fail.some((f) => f.code === NO_BROWSER)) {
    let gameDir = source.root ? join(source.root, "game") : null;
    let temp = null;
    if (!gameDir) {
      temp = mkdtempSync(join(tmpdir(), "irisgo-check-"));
      gameDir = join(temp, "game");
      for (const e of s.gameFiles) { mkdirSync(dirname(join(gameDir, e.path.slice(5))), { recursive: true }); writeFileSync(join(gameDir, e.path.slice(5)), source.read(e.path)); }
    }
    try {
      fail.push(...(await browserChecks({ gameDir, id, mp: !!s.listing?.multiplayer })));
      if (s.listing?.multiplayer && !fail.length) {
        const { multiplayerBrowserChecks } = await import("./mpcheck.mjs");
        const r = await multiplayerBrowserChecks({ gameDir, id, listing: s.listing });
        fail.push(...r.fail); warn.push(...r.warn);
      }
    } catch (e) {
      if (isNoBrowserError(e)) fail.push({ code: NO_BROWSER, msg: noBrowserMessage() });
      else fail.push({ code: "E_INTERNAL", msg: `瀏覽器測試沒跑起來（${short(e.message, 100)}）。這不是你的問題，請告訴 IrisGo 工程團隊。` });
    } finally {
      if (temp) rmSync(temp, { recursive: true, force: true });
    }
  } else if (browser && !fail.some((f) => f.code === NO_BROWSER)) warn.push({ code: "W_NO_BROWSER", msg: "前面的規則沒過，所以這次沒有做瀏覽器測試；修好後再推一次會一起測。" });
  return { ok: fail.length === 0, id, version, fail, warn };
}

export function render(result, { review = true } = {}) {
  const noBrowser = result.fail.some((f) => f.code === NO_BROWSER), onlyThat = noBrowser && result.fail.length === 1;
  // no browser on this computer is not a result about the game: it never reads as passed, and when it is the only thing, never as failed either
  const lines = [onlyThat ? `檢查沒有完成：這台電腦沒有測試用的瀏覽器，遊戲還沒有被檢查（${result.id ?? "?"} ${result.version ?? ""}）。 / Check not finished: no test browser on this computer.` : result.ok ? `檢查結果：通過（${result.id} ${result.version}）` : `檢查結果：未通過，${result.fail.length} 項要修（${result.id ?? "?"} ${result.version ?? ""}）`];
  for (const f of result.fail) lines.push(f.code === NO_BROWSER ? f.msg : `✗ [${f.code}] ${f.msg}`);
  for (const w of result.warn) lines.push(`△ [${w.code}] ${w.msg}`);
  return lines.join("\n");
}

// true when this file is the program that was started; both sides go through realpath, because /tmp is a link to /private/tmp on a Mac
// and node reports the real path in import.meta.url while argv[1] keeps the link
const isMain = () => { try { return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  const args = process.argv.slice(2);
  const flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(`npm run check -- --dir <game folder> [options]      the automatic checks

  --dir <folder>     the game's folder (game/, listing/, CREDITS.md). The usual way for an agent.
  --no-browser       skip the browser checks (quick, but not a full check)
  --json             print the result as JSON
  --help             this text

A multiplayer game takes about a minute plus the length of one match (3 browsers, one per player; a progress line is printed every 15 s). Every failed line starts with [E_...] and says how to fix it;
the lines that say "game error" give the message and the file:line in your own code.`);
    process.exit(0);
  }
  try {
    const result = await runChecks({ repo: flag("--repo") ?? ".", branch: flag("--branch"), ref: flag("--ref") ?? "HEAD", base: flag("--base") ?? "origin/main", dir: flag("--dir"), browser: !args.includes("--no-browser") });
    console.log(args.includes("--json") ? JSON.stringify(result, null, 2) : render(result, { review: !flag("--dir") }));
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, "```\n" + render(result, { review: !flag("--dir") }) + "\n```\n");
    process.exit(result.ok ? 0 : 1);
  } catch (e) {
    console.error(`check: ${e.stack ?? e.message}`);
    process.exit(2);
  }
}
