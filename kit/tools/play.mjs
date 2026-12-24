// npm run play -- --dir <game folder> --players 3 [options]        npm run play -- --help  lists every option
// Starts the local room relay, serves the game under /<id>/ with the same Content-Security-Policy as the IrisGo
// game window, and opens N separate browser windows (one context each, as N separate people).
// Window 1 opens a room, the others join it, and the host starts the game when everybody is in.
// --headless : no window is shown (what an agent should use). Without --shots or --measure it then waits until it is stopped (Ctrl+C).
// --shots <dir> : listing pictures (see HELP below). --lag N --measure : how fast does a player's own object react.
import fs, { realpathSync } from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { startRelay } from "./relay.mjs";
import { CSP } from "./csp.mjs";

import { holesInit, customFrames, stillStats } from "./holes.mjs";
import { isNoBrowserError, launchBrowser, noBrowserMessage } from "./browser.mjs";
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".gif": "image/gif", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".txt": "text/plain" };

export function gameDirOf(dir) {                      // accepts the game folder or the submission folder that has game/
  const d = path.resolve(dir);
  if (fs.existsSync(path.join(d, "game", "index.html"))) return path.join(d, "game");
  return d;
}
export function listingOf(dir) {
  const d = path.resolve(dir);
  for (const f of [path.join(d, "listing", "listing.json"), path.join(d, "..", "listing", "listing.json")]) {
    try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { /* next */ }
  }
  return {};
}
export function gameIdOf(dir) {
  const d = path.resolve(dir);
  for (const f of [path.join(d, "listing", "listing.json"), path.join(d, "..", "listing", "listing.json")]) {
    try { return JSON.parse(fs.readFileSync(f, "utf8")).id; } catch { /* next */ }
  }
  return path.basename(path.dirname(gameDirOf(dir)) === d ? d : path.dirname(gameDirOf(dir))) || "game";
}

// Free ports for local tools: 8900 to 8939 (an explicit --port wins).
async function listenInRange(port, start) {
  if (port) return start(port);
  let last;
  for (let p = 8900; p <= 8939; p++) { try { return await start(p); } catch (e) { last = e; if (e.code !== "EADDRINUSE") throw e; } }
  throw new Error(`No free port in 8900 to 8939 (${last.message})`);
}

// opts: { dir, port, lag, jitter, relayLimits, csp }
export async function startPlay(opts) {
  const gameDir = gameDirOf(opts.dir);
  const id = opts.id || gameIdOf(opts.dir);
  const relay = await listenInRange(opts.port, (port) => startRelay({ port, lag: opts.lag, jitter: opts.jitter, dailyLimit: opts.dailyLimit, limits: { CREATE_PER_IP_PER_MIN: 1000, CREATE_PER_IP_PER_HOUR: 10000, OPEN_ROOMS_PER_IP: 1000, FAILS_PER_IP_PER_10MIN: 1000, CONNECT_PER_IP_PER_MIN: 10000, ...(opts.relayLimits || {}) }, onHttp: (req, res, url) => serve(req, res, url) }));
  const port = relay.port;
  const csp = (opts.csp || CSP).replace("connect-src 'self'", `connect-src 'self' ws://127.0.0.1:${port} ws://localhost:${port}`);
  const seen = [];
  function serve(req, res, url) {
    if (url.pathname === "/") { res.writeHead(302, { location: `/${id}/` }); res.end(); return true; }
    if (!url.pathname.startsWith(`/${id}/`)) return false;
    let rel = decodeURIComponent(url.pathname.slice(id.length + 2)) || "index.html";
    if (rel.endsWith("/")) rel += "index.html";
    const file = path.resolve(gameDir, rel);
    if (!file.startsWith(gameDir + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end("not found"); return true; }
    seen.push(rel);
    res.writeHead(200, { "content-type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "content-security-policy": csp, "cache-control": "no-store" });
    res.end(fs.readFileSync(file));
    return true;
  }
  return { id, port, base: `http://127.0.0.1:${port}/${id}/`, relay, csp, gameDir, seen, close: () => relay.close() };
}

const HELP = `npm run play -- --dir <game folder> --players 3 [options]

  --dir <folder>       the game: the folder that holds game/ and listing/ (or its game/ folder)   required
  --players N          1 to 8 separate players in one local room (default 2)
  --headless           no window (use this; without it N windows open on the person's computer).
                       Without --shots or --measure a headless run waits until you stop it (Ctrl+C).
  --lag N              slow network: N ms each way (default 0)         --jitter N   random extra ms each way (default 0)
  --holes [guest|host] a Wi-Fi that pauses 170 ms every 520 ms on player 2 (or the host): what a busy radio does. Try it on every realtime game (and every custom game that calls api.drawn).
  --lang zh|en         the language the players see. With --shots: both languages are shot unless you give one.
  --size WxH           window size of every player (default 960x600; also look at 924x695 and 812x495; listing pictures are 1280x720)
  --shots <dir>        take listing pictures and stop: the lobby, then every moment in --at, in both languages, player 1's view
                       (--each: every player's view). The players move by themselves (the game's testInput or bot).
                       Files: <dir>/<lang>-lobby.png, <lang>-<moment>.png (moment = 5s, 40s, over; --each adds -p2, -p3).
  --at 5,40,90,over    moments for --shots: seconds after the game started, or "over" = when the game has ended (default: --wait)
  --wait N             seconds for the single picture when --at is not given (default 6)
  --measure            with --lag (try 150): press a real key on player 2 and print the ms until that player's own object moves
                       on their own page; realtime games over 100 ms get a warning. Realtime games (and custom games that call api.drawn) also print, per 10 s, how often the
                       other players stood still on player 2's screen. Needs --players 2 or more. Stops by itself.
  --browser chromium|webkit   default chromium           --port N   relay port (default: the first free one from 8900 to 8939)
  --help               this text

A game error (an exception in draw, view or world.update) is printed with its message and file:line as soon as it happens.`;

function args(argv) {
  const a = { players: 2, lag: 0, jitter: 0, shots: null, wait: 6, headless: false, browser: "chromium", at: null, size: [960, 600], measure: false, each: false, holes: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--help" || k === "-h") { console.log(HELP); process.exit(0); }
    else if (k === "--dir") a.dir = argv[++i]; else if (k === "--players") a.players = +argv[++i]; else if (k === "--lag") a.lag = +argv[++i];
    else if (k === "--jitter") a.jitter = +argv[++i]; else if (k === "--port") a.port = +argv[++i]; else if (k === "--headless") a.headless = true;
    else if (k === "--shots") a.shots = argv[++i]; else if (k === "--wait") a.wait = +argv[++i]; else if (k === "--browser") a.browser = argv[++i];
    else if (k === "--lang") a.lang = argv[++i]; else if (k === "--at") a.at = argv[++i].split(",").map((x) => x.trim()).filter(Boolean);
    else if (k === "--holes") a.holes = /^(guest|host)$/.test(argv[i + 1] || "") ? argv[++i] : "guest"; else if (k === "--measure") a.measure = true; else if (k === "--each") a.each = true;
    else if (k === "--size") { const m = /^(\d{3,4})x(\d{3,4})$/.exec(argv[++i] || ""); if (!m) { console.error("--size looks like 1280x720"); process.exit(2); } a.size = [+m[1], +m[2]]; }
    else { console.error(`Unknown option ${k}\n\n${HELP}`); process.exit(2); }
  }
  for (const m of a.at || []) if (m !== "over" && !(+m >= 0)) { console.error(`--at takes seconds or "over", not "${m}"`); process.exit(2); }
  return a;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms, step = 100) => { const t = Date.now(); while (Date.now() - t < ms) { try { const r = await f(); if (r) return r; } catch { /* page is busy */ } await sleep(step); } return false; };
const status = (page) => page.evaluate(() => (window.IrisGoRoom && IrisGoRoom.status()) || null);

// an exception in the game's own code ends the room with "game error": say it here, with file and line, once per player
function watchErrors(pages) {
  const told = new Set();
  const timer = setInterval(async () => {
    for (let i = 0; i < pages.length; i++) {
      if (told.has(i)) continue;
      const s = await status(pages[i]).catch(() => null);
      if (s && s.gameError) { told.add(i); console.log(s.error ? `[player ${i + 1}] GAME ERROR: ${s.error}${s.errorAt ? `   at ${s.errorAt}` : ""}   (the full stack is in IrisGoRoom.status().errorStack)` : `[player ${i + 1}] GAME ERROR: the host's page hit an error and told the room (its line has the message)`); }
    }
  }, 500);
  return () => clearInterval(timer);
}

async function openRoom(play, browser, a, lang, { manual }) {
  const pages = [];
  for (let i = 0; i < a.players; i++) {
    const ctx = await browser.newContext({ viewport: { width: a.size[0], height: a.size[1] } });
    if (a.holes && (a.holes === "host" ? i === 0 : i === 1)) await ctx.addInitScript(holesInit, { on: true });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.log(`[player ${i + 1}] page error: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error") console.log(`[player ${i + 1}] console error: ${m.text().split("\n")[0]}`); });
    pages.push(page);
  }
  const auto = a.shots ? "&ir_play=1&ir_pace=1500" : "";
  const q = (extra) => `?${extra.replace(/^&/, "")}${lang ? `&lang=${lang}` : ""}${auto}`;
  if (a.players === 1) await pages[0].goto(play.base + q("ir_name=Player1&ir_auto=solo"));
  else {
    await pages[0].goto(play.base + q(`&ir_name=Player1&ir_auto=host&ir_players=${manual ? 99 : a.players}`));
    const code = await pages[0].waitForFunction(() => window.IrisGoRoom && IrisGoRoom.status() && IrisGoRoom.status().code, null, { timeout: 15000 }).then((h) => h.jsonValue());
    for (let i = 1; i < a.players; i++) await pages[i].goto(play.base + q(`&ir_name=Player${i + 1}&ir_auto=join&ir_code=${code}`));
    if (!lang || lang === a.lang) console.log(`Room code: ${code}`);
    if (manual) await until(async () => ((await status(pages[0])).seats || []).filter((x) => x.present).length >= a.players, 15000);
  }
  return pages;
}

// listing pictures of one language: lobby, then each moment (seconds after the start, or "over")
async function shootRoom(pages, a, lang) {
  const t = a.at || [String(a.wait)];
  const file = (name, i) => path.join(a.shots, `${lang}-${name}${i ? `-p${i + 1}` : ""}.png`);
  const take = async (name) => { for (let i = 0; i < (a.each ? pages.length : 1); i++) await pages[i].screenshot({ path: file(name, i) }); console.log(`  ${lang}: ${path.basename(file(name, 0))}`); };
  if (a.players > 1) {
    await sleep(600); await take("lobby");
    const start = pages[0].locator("[data-ir=start]").first();
    if (!(await until(async () => !(await start.isDisabled()), 8000))) console.log(`  ${lang}: the Start button stayed disabled`);
    await start.click();
  }
  if (!(await until(async () => (await status(pages[0])).phase === "playing", 15000))) console.log(`  ${lang}: the game did not start within 15 s (see the lobby picture)`);
  const t0 = Date.now();
  for (const m of t) {
    if (m === "over") {
      if (!(await until(async () => (await status(pages[0])).over, 300000, 500))) console.log(`  ${lang}: the game was not over after 5 minutes`);
      await sleep(500); await take("over"); continue;
    }
    const left = +m * 1000 - (Date.now() - t0);
    if (left > 0) await sleep(left);
    else if ((await status(pages[0])).over) console.log(`  ${lang}: the game was already over at ${m} s`);
    await take(`${m}s`);
  }
}

// how long from a real key press until the player's own object moves on their own page
async function measureRoom(pages, a, kind) {
  if (a.players < 2) { console.log("--measure needs --players 2 or more (a guest feels the lag)."); return; }
  const page = pages[1];
  if (!(await until(async () => (await status(page)).phase === "playing", 15000))) { console.log("--measure: the game did not start."); return; }
  if (kind === "custom") {
    // a custom game says where it draws the other players with api.drawn(seat, x, y); the kit keeps those calls while recording is on
    await page.evaluate(() => IrisGoRoom.test.record(true));
    const mySeat = (await status(page)).seat;
    await sleep(10000);
    const f = customFrames(await page.evaluate(() => IrisGoRoom.test.drawn()), mySeat);
    if (!f) { console.log("[player 2] --measure: this custom game never called api.drawn(seat, x, y), so the stand-stills of the other players cannot be counted. Call api.drawn(seat, x, y) each time you draw another player (see \"drawn\" in the kit header)."); return; }
    const z = stillStats(f);
    console.log(`[player 2] the other players stood still (over 25 ms) ${z.stills} times in 10 s${z.stills ? `, longest ${z.longest} ms` : ""}${a.holes ? ` (--holes ${a.holes})` : ""} (${z.frames} draws counted; a stretch counts only when the player moved before and after it)`);
    if (z.stills > 2) console.log("WARNING: more than 2 stand-stills in 10 s. Draw the other players a little in the past (150 to 300 ms) and move them between the last two positions you got, instead of jumping to the newest one.");
    return;
  }
  if (kind !== "realtime") { console.log("--measure does not apply to a turn-based game: a press must show at once (look at the pictures from --shots)."); return; }
  await sleep(1500);
  const hasOwn = await page.evaluate(() => !!IrisGoRoom.test.me());
  const results = [];
  for (const key of ["ArrowRight", "ArrowLeft", "d", "a", " "]) {
    await page.evaluate(() => {
      window.__m = { t0: null, t1: null, base: null };
      const snap = () => JSON.stringify(IrisGoRoom.test.me());
      const onKey = () => { if (window.__m.t0 === null) { window.__m.t0 = performance.now(); window.__m.base = snap(); const poll = () => { if (window.__m.t1 === null) { if (snap() !== window.__m.base) window.__m.t1 = performance.now(); else setTimeout(poll, 2); } }; poll(); } };
      window.addEventListener("keydown", onKey, { once: true, capture: true });
    });
    await page.keyboard.down(key); await sleep(1200); await page.keyboard.up(key);
    const m = await page.evaluate(() => window.__m);
    if (m.t1 !== null) { results.push({ key, ms: Math.round(m.t1 - m.t0) }); break; }
  }
  const d0 = await page.evaluate(() => IrisGoRoom.test.drawStats && IrisGoRoom.test.drawStats());
  if (d0) {
    await sleep(10000);
    const d1 = await page.evaluate(() => IrisGoRoom.test.drawStats());
    const runs = d1.runs.slice(d0.runs.length);
    const bad = runs.length > 2;
    console.log(`[player 2] the other players stood still (over 25 ms) ${runs.length} times in 10 s${runs.length ? `, longest ${runs.reduce((m, v) => (v > m ? v : m), 0)} ms` : ""}${a.holes ? ` (--holes ${a.holes})` : ""}${bad ? "" : "   OK"}`);
    if (bad) console.log(`WARNING: more than 2 stand-stills in 10 s. The picture ran out of snapshots: the connection pauses longer than the kit can cover (it draws up to 300 ms in the past).`);
  }
  const hz = 30;                       // (the kit default; a game may ask for 20 to 60)
  if (hasOwn) {
    if (!results.length) console.log(`[player 2] --measure: no key I tried (arrows, A, D, space) moved the player's own object. Tell me which key your game uses, or check input().`);
    else {
      const r = results[0], bad = r.ms > 100;
      console.log(`[player 2] key ${r.key === " " ? "space" : r.key}: the player's own object moved after ${r.ms} ms with --lag ${a.lag} (own.update, one tick is ${Math.round(1000 / hz)} ms)${bad ? "" : "   OK"}`);
      if (bad) console.log(`WARNING: ${r.ms} ms is over 100 ms. Likely cause: own.update changes something that waits for the host. Move it into own.update/own.create (see "own" in the kit header).`);
    }
  } else {
    console.log(`[player 2] this realtime game has no own.update, so the player's own object moves only after the host answered: about 2 x ${a.lag} ms lag + the draw delay = ${2 * a.lag + Math.round(2000 / hz)} ms or more.`);
    if (2 * a.lag + 66 > 100) console.log(`WARNING: over 100 ms with --lag ${a.lag}. Likely cause: own.update is missing. Add \`own: { create, update }\` (see "own" in the kit header) so a player's own movement needs no one's permission.`);
  }
}

async function main() {
  const a = args(process.argv.slice(2));
  if (!a.dir) { console.error(`--dir is required\n\n${HELP}`); process.exit(2); }
  if (!(a.players >= 1 && a.players <= 8)) { console.error("--players must be 1 to 8"); process.exit(2); }
  if (a.measure && !a.headless) { console.error("--measure runs headless: add --headless"); process.exit(2); }
  const play = await startPlay(a);
  console.log(`Game page:  ${play.base}`);
  console.log(`Room relay: ws://127.0.0.1:${play.port}${a.lag || a.jitter ? `  (lag ${a.lag} ms, jitter ${a.jitter} ms each way)` : ""}`);
  const pw = await import("playwright-core");
  const browser = await launchBrowser(pw, a.browser, { headless: a.headless });
  const manual = !!a.shots && a.players > 1;
  if (a.shots) {
    fs.mkdirSync(a.shots, { recursive: true });
    const langs = a.lang ? [a.lang] : ["en", "zh"];
    const rooms = await Promise.all(langs.map((l) => openRoom(play, browser, a, l, { manual })));
    const stop = watchErrors(rooms.flat());
    console.log(`Pictures (${a.size.join("x")}), players move by themselves:`);
    await Promise.all(rooms.map((pages, i) => shootRoom(pages, a, langs[i])));
    const errs = []; for (const pages of rooms) for (let i = 0; i < pages.length; i++) { const s = await status(pages[i]).catch(() => null); if (s && s.gameError && s.error) errs.push(`[${langs[rooms.indexOf(pages)]} player ${i + 1}] ${s.error}${s.errorAt ? ` at ${s.errorAt}` : ""}`); }
    await sleep(600); stop();
    console.log(`Screenshots written to ${a.shots}${errs.length ? `\nGAME ERROR in the pictures: ${errs.join("; ")}` : ""}`);
    await browser.close(); await play.close(); process.exit(errs.length ? 1 : 0);
  }
  const pages = await openRoom(play, browser, a, a.lang, { manual: false });
  const stop = watchErrors(pages);
  if (a.measure) {
    await measureRoom(pages, a, (listingOf(a.dir).multiplayer || {}).kind);
    stop(); await browser.close(); await play.close(); return;
  }
  console.log("Press Ctrl+C to stop.");
  process.on("SIGINT", async () => { stop(); await browser.close().catch(() => {}); await play.close(); process.exit(0); });
}

// true when this file is the program that was started; both sides go through realpath, because /tmp is a link to /private/tmp on a Mac
// and node reports the real path in import.meta.url while argv[1] keeps the link
const isMain = () => { try { return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) main().catch((e) => { console.error(isNoBrowserError(e) ? noBrowserMessage(e.engine) : e.message || e); process.exit(1); });
