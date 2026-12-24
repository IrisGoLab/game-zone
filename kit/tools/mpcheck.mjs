// Multiplayer checks that need browsers: every player is a separate browser context (a separate person),
// the rooms go through the local relay with the real limits, nothing is simulated inside one page.
//   node tools/mpcheck.mjs <submission folder> [chromium|webkit]
// check.mjs calls multiplayerBrowserChecks() for every game whose listing has `multiplayer`.
import { readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startPlay } from "./play.mjs";
import { makeContrastReader, MIN_CONTRAST } from "./contrast.mjs";
import { isNoBrowserError, launchBrowser, noBrowserMessage } from "./browser.mjs";

const mpMsg = (zh, fix) => `${zh} 修正：${fix}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (s, n = 140) => (String(s).length > n ? String(s).slice(0, n) + "…" : String(s)).replace(/\s+/g, " ");

// Runs in every page before the game: records every way the page tries to reach the network that did not come from irisgo-room.js.
function instrument() {
  window.__netBad = [];
  let kitObj; Object.defineProperty(window, "IrisGoRoom", { configurable: true, get: () => kitObj, set: (v) => { kitObj = v; if (v && typeof v.start === "function" && !v.__seen) { const s0 = v.start; v.__seen = 1; v.start = function (c) { window.__cfg = c; return s0.apply(this, arguments); }; } } });
  const fromKit = () => (new Error().stack || "").split("\n").slice(0, 5).some((l) => /irisgo-room\.js/.test(l));
  const note = (what) => { if (!fromKit()) window.__netBad.push(what); };
  const WS = window.WebSocket;
  window.WebSocket = function (url, protocols) { note("WebSocket " + url); return protocols === undefined ? new WS(url) : new WS(url, protocols); };
  window.WebSocket.prototype = WS.prototype;
  for (const k of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"]) window.WebSocket[k] = WS[k];
  // fetch() of the game's own files is fine (GET or HEAD, no body, inside the game's folder): pictures decoded in a worker go fetch -> blob -> createImageBitmap
  const f = window.fetch;
  if (f) window.fetch = function (u, init) {
    try {
      const isReq = typeof Request !== "undefined" && u instanceof Request, url = new URL(isReq ? u.url : String(u), document.baseURI), folder = new URL("./", location.href).href;
      const method = String((init && init.method) || (isReq ? u.method : "GET")).toUpperCase(), body = (init && init.body != null) || (isReq && u.body != null);
      const own = url.protocol === "data:" || url.protocol === "blob:" || (url.href.startsWith(folder) && (method === "GET" || method === "HEAD") && !body);
      if (!own) note(`fetch ${method} ${url.href.slice(0, 100)}`);
    } catch (e) { note("fetch " + u); }
    return f.apply(this, arguments);
  };
  const o = XMLHttpRequest.prototype.open; XMLHttpRequest.prototype.open = function (m, u) { note("XMLHttpRequest " + u); return o.apply(this, arguments); };
  if (navigator.sendBeacon) { const b = navigator.sendBeacon.bind(navigator); navigator.sendBeacon = (u, d) => { note("sendBeacon " + u); return b(u, d); }; }
  for (const n of ["EventSource", "RTCPeerConnection", "WebTransport"]) if (window[n]) { const C = window[n]; window[n] = function () { note(n); return new C(...arguments); }; window[n].prototype = C.prototype; }
}

// Runs inside a page: the rules of a `turns` game played many times with random legal choices.
async function rulesProbe({ lo, hi, games, open }) {
  const rules = IrisGoRoom.test.rules(), make = IrisGoRoom.rng, out = {};
  const mark = (code, detail) => { if (!out[code]) out[code] = detail; };
  const hex = () => { const a = new Uint32Array(4); crypto.getRandomValues(a); return [...a].map((w) => w.toString(16).padStart(8, "0")).join(""); };
  const J = (x) => JSON.stringify(x);
  let scrambleChanged = false;
  // the state must be plain JSON: strings, finite numbers, true/false, null, arrays, plain objects
  function plainPath(x, path) {
    if (x === null) return null; const t = typeof x;
    if (t === "string" || t === "boolean") return null;
    if (t === "number") return Number.isFinite(x) ? null : path + " (not a finite number)";
    if (t !== "object") return path + " (" + t + ")";
    if (Array.isArray(x)) { for (let i = 0; i < x.length; i++) { const r = plainPath(x[i], path + "[" + i + "]"); if (r) return r; } return null; }
    const pr = Object.getPrototypeOf(x); if (pr !== Object.prototype && pr !== null) return path + " (" + ((x.constructor && x.constructor.name) || "object") + ")";
    for (const k of Object.keys(x)) { const r = plainPath(x[k], path + "." + k); if (r) return r; }
    return null;
  }
  function run(seed, n, forced) {
    const seats = Array.from({ length: n }, (_, i) => ({ seat: i, name: "P" + i, kind: "person" }));
    const made = {}, rng = (name) => made[name] || (made[name] = make(seed, name));      // one running generator per name, as in the room
    const st = rules.create({ match: { id: 1 }, seed, seats, rng });
    { const bad = plainPath(st, "state"); if (bad) { mark("E_MP_STATE_NOT_JSON", bad); return null; } }
    const pick = make(seed, "checker-choices"), log = [], trace = [], words = [0, 1, 2, 3].map((i) => seed.slice(i * 8, i * 8 + 8));
    let step = 0;
    while (!rules.isOver(st) && step < 3000) {
      const w = rules.waiting(st).slice();
      if (!w.length) { mark("E_MP_NO_END", "waiting() is empty but the game is not over"); break; }
      for (const seat of w) {
        if (rules.isOver(st) || rules.waiting(st).indexOf(seat) < 0) continue;
        const before = J(st);
        if (open) {          // openInformation: every seat sees the same, except one top-level key `me` that is the viewer's own seat number
          const base = [];
          for (let q = 0; q < n; q++) {
            const v = rules.view(st, q);
            if (!v || typeof v !== "object" || Array.isArray(v)) { mark("E_MP_OPEN_HIDDEN", `view() is not an object (seat ${q}, step ${step})`); break; }
            if ("me" in v && v.me !== q) { mark("E_MP_OPEN_HIDDEN", `view(state, ${q}).me is ${J(v.me)}, not the seat number ${q} (step ${step})`); break; }
            const c = JSON.parse(J(v)); delete c.me; base.push(J(c));
            if (q > 0 && base[q] !== base[0]) { mark("E_MP_OPEN_HIDDEN", `openInformation is declared, but view(state, ${q}) differs from view(state, 0) in more than the key "me" (step ${step}): the game hides something`); break; }
          }
        }
        for (let q = 0; q < n; q++) {
          const view = rules.view(st, q), vj = J(view);
          if (J(st) !== before) mark("E_MP_VIEW_IMPURE", `view() changed the state at step ${step}`);
          if (vj.includes(seed) || words.some((x) => vj.includes(x))) mark("E_MP_SEED_LEAK", `the seed is in the view of seat ${q} at step ${step}`);
          if (!forced) {
            if (typeof rules.scramble !== "function") { mark("E_MP_NO_SCRAMBLE", "rules.scramble is missing"); continue; }
            const s2 = rules.scramble(JSON.parse(before), q);
            if (J(s2) !== before) scrambleChanged = true;
            if (J(rules.view(s2, q)) !== vj) mark("E_MP_VIEW_LEAK", `view(scramble(state, ${q}), ${q}) differs from view(state, ${q}) at step ${step}: the view shows something that scramble replaced`);
            if (J(JSON.parse(before)) !== before) mark("E_MP_VIEW_IMPURE", "state is not plain JSON");
          }
        }
        const legal = rules.legal(st, seat);
        if (!legal || !legal.length) { mark("E_MP_NO_LEGAL", `legal() is empty for waiting seat ${seat} at step ${step}`); return null; }
        if (step === 0 && !forced) {
          const copy = JSON.parse(J(st)); let code = null, threw = false;
          try { rules.apply(copy, seat, { __garbage__: true }, rng); } catch (e) { threw = true; code = e && e.code; }
          if (!threw || !code) mark("E_MP_APPLY_CODE", "apply() must throw an Error with .code for an illegal choice");
          if (typeof rules.bot === "function") {
            try { const b = rules.bot(JSON.parse(J(st)), seat, rng); const c2 = JSON.parse(J(st)); rules.apply(c2, seat, b, rng); } catch (e) { mark("E_MP_BOT_ILLEGAL", "bot() returned a choice that apply() refuses: " + (e && e.message)); }
          }
          try { const d = rules.defaultChoice(JSON.parse(J(st)), seat); rules.apply(JSON.parse(J(st)), seat, d, rng); } catch (e) { mark("E_MP_DEFAULT_ILLEGAL", "defaultChoice() returned a choice that apply() refuses: " + (e && e.message)); }
        }
        const choice = forced ? forced[step] : legal[pick.int(legal.length)];
        log.push(choice);
        try { rules.apply(st, seat, choice, rng); } catch (e) { mark("E_MP_LEGAL_REFUSED", `apply() refused a choice that legal() listed (seat ${seat}, step ${step}): ${e && e.message}`); return null; }
        { const bad = plainPath(st, "state"); if (bad) { mark("E_MP_STATE_NOT_JSON", bad + " after apply"); return null; } }
        if (open) trace.push(J(st));
        step++;
      }
    }
    if (!rules.isOver(st)) { mark("E_MP_NO_END", "a game with random legal choices did not end within 3000 steps"); return null; }
    try { rules.result(st); } catch (e) { mark("E_MP_RULES_THROW", "result() threw: " + e.message); }
    return { final: J(st), log, trace };
  }
  try {
    for (let g = 0; g < games; g++) {
      const n = lo + (g % (hi - lo + 1)), seed = hex();
      const a = run(seed, n, null);
      if (!a) continue;
      const b = run(seed, n, a.log);
      if (!b || a.final !== b.final) mark("E_MP_NOT_DETERMINISTIC", `the same seed and the same choices ended differently (game ${g}, ${n} seats)`);
      else if (open) { const at = a.trace.findIndex((x, i) => x !== b.trace[i]); if (at >= 0) mark("E_MP_NOT_DETERMINISTIC", `the same seed and the same choices gave different states after step ${at} (game ${g}, ${n} seats)`); }
    }
    if (typeof rules.scramble === "function" && !scrambleChanged) mark("E_MP_SCRAMBLE_NOOP", "scramble() never changed anything; it must replace what the seat must not know (at least the seed or the shuffle)");
  } catch (e) { mark("E_MP_RULES_THROW", e && e.stack ? e.stack.split("\n").slice(0, 2).join(" ") : String(e)); }
  return out;
}

// Runs inside a page: a realtime world played WITHOUT drawing and without the clock, as fast as it goes, with the game's own testInput
// (and own.update, if it has one). Answers "how many seconds of GAME time until isOver", so that a slow computer cannot make a good game fail.
// Three seeds; the longest one that ended counts. Gives up at 15 minutes of game time, or after 25 s of real time (then `slow`).
async function realtimeDry({ players, maxSeconds, budgetMs, det }) {
  const cfg = window.__cfg, out = { ends: [], noEnd: 0, slow: false, error: null };
  if (!cfg || !cfg.world) { out.error = "no config"; return out; }
  const hz = Math.max(20, Math.min(60, cfg.hz || 30)), dt = 1 / hz, t0 = performance.now();
  try {
    for (const seed of ["0123456789abcdef0123456789abcdef", "fedcba9876543210fedcba9876543210", "00ff00ff00ff00ff11ee11ee11ee11ee"]) {
      const seats = Array.from({ length: players }, (_, i) => ({ seat: i, name: i ? "Guest" + i : "Host" }));
      const world = cfg.world.create({ seats, seed, rng: (name) => IrisGoRoom.rng(seed, name) });
      const rands = seats.map((x) => IrisGoRoom.rng(seed, "dry" + x.seat).next);
      const mes = cfg.own ? seats.map((x) => cfg.own.create(x.seat, seats.map((y) => ({ seat: y.seat, name: y.name })))) : null;
      let snap = null, step = 0, over = false;
      const every = Math.max(1, Math.round(hz / 15));
      while (step < maxSeconds * hz) {
        const inputs = {};
        for (const x of seats) {
          const inp = cfg.testInput ? cfg.testInput(rands[x.seat]) || {} : {};
          if (cfg.own) { const r = cfg.own.update(mes[x.seat], dt, inp, snap); if (r !== undefined) mes[x.seat] = r; inputs[x.seat] = { input: inp, me: mes[x.seat] }; } else inputs[x.seat] = inp;
        }
        cfg.world.update(world, dt, inputs, () => {});
        step++;
        if (step % every === 0) snap = JSON.parse(JSON.stringify(cfg.world.snapshot(world)));
        if (cfg.world.isOver(world)) { over = true; break; }
        if ((step & 255) === 0) { if (performance.now() - t0 > budgetMs) { out.slow = true; return out; } await new Promise((r) => setTimeout(r)); }
      }
      if (over) out.ends.push(step / hz); else out.noEnd++;
    }
  } catch (e) { out.error = e && e.stack ? e.stack.split("\n").slice(0, 2).join(" ") : String(e); }
  out.hz = hz;
  // The same seed and the same inputs twice, from a fresh world: the snapshots must be identical (a game that uses Math.random or the clock in the room is not).
  if (det && players >= 2 && !out.error && !out.slow) {
    const tD = performance.now(), seed = "0123456789abcdef0123456789abcdef", every = Math.max(1, Math.round(hz / 15));
    const where = (a, b, path) => {
      if (a === b) return null;
      if (!a || !b || typeof a !== "object" || typeof b !== "object") return path || "snapshot";
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const r = where(a[k], b[k], path ? path + (Array.isArray(a) ? "[" + k + "]" : "." + k) : k); if (r) return r; }
      return path || "snapshot";
    };
    const once = async (ref) => {
      const seats = Array.from({ length: players }, (_, i) => ({ seat: i, name: i ? "Guest" + i : "Host" })), made = {};
      const world = cfg.world.create({ seats, seed, rng: (name) => made[name] || (made[name] = IrisGoRoom.rng(seed, name)) });
      const rands = seats.map((x) => IrisGoRoom.rng(seed, "dry" + x.seat).next);
      const mes = cfg.own ? seats.map((x) => cfg.own.create(x.seat, seats.map((y) => ({ seat: y.seat, name: y.name })))) : null;
      const rec = []; let snap = null, step = 0;
      while (step < 120 * hz) {
        const inputs = {};
        for (const x of seats) {
          const inp = cfg.testInput ? cfg.testInput(rands[x.seat]) || {} : {};
          if (cfg.own) { const r = cfg.own.update(mes[x.seat], dt, inp, snap); if (r !== undefined) mes[x.seat] = r; inputs[x.seat] = { input: inp, me: mes[x.seat] }; } else inputs[x.seat] = inp;
        }
        cfg.world.update(world, dt, inputs, () => {});
        step++;
        const over = cfg.world.isOver(world);
        if (step % every === 0 || over) {
          const str = JSON.stringify(cfg.world.snapshot(world)); snap = JSON.parse(str);
          if (ref) { const k = rec.length; rec.push(0); if (ref[k] !== str) return { at: Math.round(step / hz * 100) / 100, path: where(ref[k] === undefined ? null : JSON.parse(ref[k]), snap, "") }; } else rec.push(str);
        }
        if (over) break;
        if ((step & 255) === 0) { if (performance.now() - tD > 6000) return null; await new Promise((r) => setTimeout(r)); }
      }
      if (ref && rec.length !== ref.length) return { at: Math.round(step / hz * 100) / 100, path: "(the game ended at a different moment)" };
      return ref ? null : rec;
    };
    try { const a = await once(null); if (a) { const d = await once(a); if (d) out.nondet = d; } } catch (e) { out.detError = String(e && e.message || e); }
  }
  return out;
}

export async function multiplayerBrowserChecks({ gameDir, id, listing, engine = "chromium", hostStillMs = Number(process.env.MP_HOST_STILL_MS) || 12000, quick = false, pageInit = null }) {
  const fail = [], warn = [];
  const F = (code, zh, fix) => { if (!fail.some((f) => f.code === code)) fail.push({ code, msg: mpMsg(zh, fix) }); };
  const W = (code, zh, fix) => { if (!warn.some((f) => f.code === code)) warn.push({ code, msg: mpMsg(zh, fix) }); };
  const kind = listing.multiplayer.kind, min = listing.players.min, max = listing.players.max;
  const N = Math.max(2, Math.min(max, 3));
  // Wall-clock limits are only a safety net (MP_END_MS, MP_SOLO_END_MS override them). A realtime match is judged by the game's own clock:
  // see realtimeDry() and waitMatch() below. Turn-based and custom games still wait on the wall clock (their timers run on it anyway).
  const endMs = Number(process.env.MP_END_MS) || 150000, soloEndMs = Number(process.env.MP_SOLO_END_MS) || 100000;
  const dry = { room: null, solo: null, hz: 30 };           // seconds of game time a dry run needed (null = unknown), or "never"
  const pace = kind === "turns" ? 3000 : 250;
  const play = await startPlay({ dir: gameDir, id });
  const pw = await import("playwright-core");
  // Heavy 3D games need the graphics card: in software drawing a page answers so slowly that the checker's own clicks time out. Chromium gets
  // the card when there is one (headless 'chromium' channel + ANGLE backend of the platform); a renderer that is still software afterwards, or a
  // launch that fails, falls back to plain software drawing, and the output says so. Set MP_SOFTWARE=1 to skip the card.
  const gpuArgs = process.platform === "darwin" ? ["--use-angle=metal", "--ignore-gpu-blocklist"] : process.platform === "win32" ? ["--use-angle=d3d11", "--ignore-gpu-blocklist"] : ["--use-angle=gl", "--ignore-gpu-blocklist"];
  const sandbox = process.env.CI && engine === "chromium" ? ["--no-sandbox"] : [];
  const rendererOf = async (b) => { const pg = await b.newPage(); try { return await pg.evaluate(() => { const c = document.createElement("canvas"), g = c.getContext("webgl2") || c.getContext("webgl"); if (!g) return ""; const e = g.getExtension("WEBGL_debug_renderer_info"); return String(e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER)); }); } finally { await pg.close().catch(() => {}); } };
  let browser = null, drawing = "software";
  if (engine === "chromium" && !process.env.CI && !process.env.MP_SOFTWARE) {
    try {
      const b = await pw.chromium.launch({ channel: "chromium", headless: true, args: [...gpuArgs, ...sandbox] });
      const rr = await rendererOf(b).catch(() => "");
      if (rr && !/swiftshader|llvmpipe|software|basic render/i.test(rr)) { browser = b; drawing = `graphics card (${rr.slice(0, 60)})`; } else await b.close().catch(() => {});
    } catch { /* no card or no such channel: software below */ }
  }
  if (!browser) browser = await launchBrowser(pw, engine, { headless: true, args: sandbox });
  if (process.env.MP_VERBOSE !== "0") process.stderr.write(`multiplayer check: ${engine} draws with ${drawing === "software" ? "software (no usable graphics card; heavy 3D games may be slow)" : drawing}\n`);
  const timeoutText = /timeout|timed out/i;
  const all = [];
  const reader = await makeContrastReader(browser);
  const q = (extra) => `${play.base}?lang=en&${extra}`;
  const st = (p) => p.page.evaluate(() => window.IrisGoRoom && IrisGoRoom.status());
  const until = async (fn, ms, step = 150) => { const t = Date.now(); while (Date.now() - t < ms) { try { const r = await fn(); if (r) return r; } catch { /* page not ready */ } await sleep(step); } return false; };
  async function player(label, url, { offline = false } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 960, height: 600 }, serviceWorkers: "block", locale: "en-US" });
    await ctx.addInitScript(instrument);
    if (pageInit) await ctx.addInitScript(pageInit);
    if (offline) await ctx.addInitScript(() => { Object.defineProperty(navigator, "onLine", { get: () => false }); });
    const netReq = [];            // every request of the test pages (workers too): only GET/HEAD inside the game's folder, plus the local relay
    ctx.on("request", (r) => {
      let u; try { u = new URL(r.url()); } catch { return; }
      if (u.protocol !== "http:" && u.protocol !== "https:") return;
      const m = r.method().toUpperCase(), here = new URL(play.base);
      const relay = u.origin === here.origin && (u.pathname === "/" || u.pathname === "/favicon.ico" || u.pathname === "/health" || u.pathname.startsWith("/v1/"));
      const folder = u.origin === here.origin && u.pathname.startsWith(here.pathname) && (m === "GET" || m === "HEAD");
      if (!relay && !folder) netReq.push(`${m} ${short(r.url(), 90)}`);
    });
    const page = await ctx.newPage(), errs = [];
    if (process.env.MP_ACTION_MS) page.setDefaultTimeout(Number(process.env.MP_ACTION_MS));   // tests only: makes a slow click show up at once
    page.on("pageerror", (e) => errs.push(`${label}: ${short(e.message, 120)}`));
    page.on("console", (m) => { if (m.type() === "error" && !/favicon|WebSocket|Failed to load resource/i.test(m.text())) errs.push(`${label}: ${short(m.text(), 120)}`); });
    const p = { ctx, page, errs, label, netReq };
    all.push(p);
    await page.goto(url, { waitUntil: "load", timeout: 15000 });
    return p;
  }
  // is there more than one colour in the game area (everything below the kit's top bar)?
  async function drawsGame(page) {
    const png = await page.screenshot({ clip: { x: 0, y: 60, width: 960, height: 540 } });
    const probe = await browser.newPage();
    try {
      return await probe.evaluate(async (b64) => {
        const img = new Image(); img.src = "data:image/png;base64," + b64; await img.decode();
        const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; const g = c.getContext("2d"); g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data, count = new Map();
        for (let i = 0; i < d.length; i += 4) { const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]; count.set(k, (count.get(k) ?? 0) + 1); }
        let top = 0; for (const n of count.values()) if (n > top) top = n; // a loop: Math.max(...) overflows the stack on a picture with very many colours
        return 1 - top / (d.length / 4) > 0.002;
      }, png.toString("base64"));
    } finally { await probe.close(); }
  }
  async function room(n, { play: autoplay = true, label = "room", start = true } = {}) {
    const flags = autoplay ? `&ir_play=1&ir_pace=${pace}` : "";
    const host = await player(`${label}-host`, q(`ir_name=Host&ir_auto=host&ir_players=${start ? n : 99}${flags}`));
    const code = await until(async () => (await st(host)).code, 10000);
    if (!code) { F("E_MP_NO_ROOM", "按「開房間」之後 10 秒內沒有拿到房間代碼。", "確認遊戲有呼叫 IrisGoRoom.start，且 index.html 載入了 irisgo-room.js。"); return null; }
    const guests = [];
    for (let i = 1; i < n; i++) guests.push(await player(`${label}-guest${i}`, q(`ir_name=Guest${i}&ir_auto=join&ir_code=${code}${flags}`)));
    return { host, guests, everyone: [host, ...guests], code };
  }
  const allPlaying = (r) => until(async () => (await Promise.all(r.everyone.map(st))).every((s) => s.phase === "playing" || s.phase === "over"), 15000);      // "over" is a match that already ran: that is not a start problem
  const stats = (r) => Promise.all(r.everyone.map(st));
  // Waits until every page says the match is over. Returns "over", "no-end" (the game clock passed twice the dry run's length, plus 20 s, and
  // the match still did not end; why twice: the dry run and the browsers use different random inputs, and a game that ends on SCORE, not on
  // time, needs a different number of seconds each time) or "slow" (the wall-clock safety net ran out while the game clock was still short of that:
  // this computer is too slow, nothing is wrong with the game). One line on stderr every 15 s says how far the match is.
  async function waitMatch(pages, { label, T, wallMs }) {
    const t0 = Date.now(), hz = dry.hz;
    const limit = typeof T === "number" ? T * 2 + 20 : null;                 // game seconds
    if (!wallMs) wallMs = limit ? Math.max(240000, limit * 4000) : endMs;
    let lastLine = 0, g0 = null, gt = 0;
    const out = (r) => ({ r, gt, limit, wallMs });
    for (;;) {
      let ss; try { ss = await Promise.all(pages.map(st)); } catch { ss = null; }
      const now = Date.now();
      if (ss && ss.every((x) => x && x.over)) return out("over");
      if (ss && ss[0] && typeof ss[0].hostT === "number") gt = ss[0].hostT / hz;
      if (limit && gt >= limit) return out("no-end");
      if (now - t0 > wallMs) return out(limit ? "slow" : "no-end");
      if (now - lastLine >= 15000) {
        lastLine = now; if (g0 === null) g0 = { gt, now };
        const sec = Math.round((now - t0) / 1000);
        if (limit) {
          const rate = now - g0.now > 4000 ? Math.max(0.05, (gt - g0.gt) / ((now - g0.now) / 1000)) : 1;
          const left = gt < T ? Math.round((T - gt) / rate) : null;
          console.error(`  [${label}] 比賽進行中：遊戲時間 ${Math.round(gt)} 秒，預估全場約 ${Math.round(T)} 秒，${left === null ? "已超過預估，再等一下就判定沒有結束" : `約還要 ${left} 秒`}（已等 ${sec} 秒）`);
        } else console.error(`  [${label}] 比賽進行中：已等 ${sec} 秒，最多再等 ${Math.max(0, Math.round((wallMs - (now - t0)) / 1000))} 秒`);
      }
      await sleep(500);
    }
  }
  const tooSlow = (w, what) => F("E_MP_TOO_SLOW", `這台電腦太慢，${what}在 ${Math.round(w.wallMs / 1000)} 秒的時間內沒有跑完（遊戲時間只走到 ${Math.round(w.gt)} 秒，要到 ${Math.round(w.limit)} 秒才能判斷有沒有結束）。這次不算通過，但也不是你的遊戲的問題。`, "關掉其他程式後再執行一次 npm run check；如果每次都這樣，請告訴 IrisGo 工程團隊。");

  try {
    // ---- 0. a realtime world, played without drawing and without the clock: does it end, and after how many seconds of game time? ----
    if (kind === "realtime") {
      const p = await player("dry", q(""));
      if (await until(async () => (await p.page.evaluate(() => !!window.__cfg)), 6000)) {
        const runDry = (n) => p.page.evaluate(realtimeDry, { players: n, maxSeconds: 900, budgetMs: 25000, det: n >= 2 });
        const [a, b] = [min === 1 ? await runDry(1) : null, await runDry(N)];
        dry.hz = (b && b.hz) || 30;
        const T = (x) => (x && !x.error && !x.slow && x.ends.length ? x.ends.reduce((m, v) => (v > m ? v : m), -Infinity) + 0 : null);
        const never = (x) => x && !x.error && !x.slow && !x.ends.length && x.noEnd > 0;
        dry.room = T(b); dry.solo = a ? T(a) : null;
        if (b && b.nondet) F("E_MP_NOT_DETERMINISTIC", `同一個 seed、同樣的輸入玩兩次（${N} 位玩家，從全新的 world 開始），遊戲時間 ${b.nondet.at} 秒時的 snapshot 就不一樣了${b.nondet.path ? `（欄位 ${b.nondet.path}）` : ""}。房主和每位玩家要算出同樣的結果，所以房間裡 world 不可以用 Math.random、crypto、Date.now 這類 kit 以外的來源。`, "所有亂數都用 create() 收到的 rng(\"名稱\")；只在單人遊玩時用的亂數，在同一行加註解 solo-only，並且只在只有一個座位時使用。");
        if (never(b)) { dry.room = "never"; F("E_MP_NO_END", `${N} 位玩家用測試輸入、不畫畫面、盡快地玩，遊戲時間過了 15 分鐘還是沒有結束（只花了幾秒就算完）。`, "讓遊戲有結束條件（時間、生命或分數）；realtime 要提供 testInput(rand)，讓測試玩家真的會玩。"); }
        if (never(a)) { dry.solo = "never"; F("E_MP_SOLO_NO_END", "單人遊玩時，用測試輸入、不畫畫面、盡快地玩，遊戲時間過了 15 分鐘還是沒有結束。", "讓遊戲有結束條件（回合數、時間或生命），realtime 要提供 testInput(rand)。"); }
      }
      await p.ctx.close();
    }

    // ---- 1. no internet: the page opens and says so; alone, if it can be played alone, to the end ----
    {
      const p = await player("offline", q(`ir_play=1&ir_pace=300`), { offline: true });
      const shown = await until(() => p.page.evaluate(() => !!document.querySelector("[data-ir=needs-net]")), 8000);
      if (!shown) F("E_MP_OFFLINE_MSG", "沒有網路時，遊戲開啟後沒有出現「需要網路連線」的說明（頁面空白、卡住，或沒有呼叫 IrisGoRoom.start）。", "確認 index.html 載入 irisgo-room.js 並呼叫 IrisGoRoom.start；說明文字由 kit 畫，你不用自己寫。");
      else {
        const dis = await p.page.evaluate(() => { const o = document.querySelector("[data-ir=open]"), j = document.querySelector("[data-ir=join]"); return !!(o && o.disabled && j && j.disabled); });
        if (!dis) F("E_MP_OFFLINE_MSG", "沒有網路時，「開房間」和「加入」沒有被停用。", "不要修改 irisgo-room.js，大廳由 kit 畫。");
        const solo = await p.page.$("[data-ir=solo]");
        if (min === 1) {
          if (!solo) F("E_MP_SOLO_MISSING", "listing 的 players.min 是 1，但大廳沒有「單人遊玩」。", "minPlayers 設成 1（IrisGoRoom.start 和 listing 都要）；如果其實不能一個人玩，把 listing 的 players.min 改成 2。");
          else {
            await solo.click();
            const started = await until(async () => (await st(p)).phase === "playing" || (await st(p)).phase === "over", 8000);
            if (!started) F("E_MP_SOLO_FAIL", "按「單人遊玩」後遊戲沒有開始。", "單人時 turns 要有 soloSeats（和 rules.bot），realtime 要在只有一個座位時也能跑。");
            else if (kind !== "custom") {
              const w = dry.solo === "never" ? { r: "skip" } : await waitMatch([p], { label: "單人", T: kind === "realtime" ? dry.solo : null, wallMs: Number(process.env.MP_SOLO_END_MS) || (kind === "realtime" && typeof dry.solo === "number" ? 0 : soloEndMs) });
              const ended = w.r === "over";
              const s = await st(p);
              if (w.r === "slow") tooSlow(w, "單人遊玩的比賽");
              else if (w.r === "no-end") F("E_MP_SOLO_NO_END", kind === "realtime" && w.limit ? `單人遊玩時，遊戲時間走了 ${Math.round(w.gt)} 秒（乾跑只要 ${Math.round(dry.solo)} 秒）仍沒有結束。` : `單人遊玩時，用測試輸入玩了 ${Math.round(soloEndMs / 1000)} 秒仍沒有結束。`, "讓遊戲有結束條件（回合數、時間或生命），realtime 要提供 testInput(rand)。");
              else if (w.r !== "skip" && kind === "realtime" && !(s.frame > 5)) F("E_MP_SOLO_FAIL", "單人遊玩時沒有收到任何畫面更新。", "檢查 world.snapshot 和 draw。");
            }
          }
        } else if (solo) F("E_MP_SOLO_BUTTON", "players.min 是 2 以上，大廳卻出現「單人遊玩」。", "listing 的 players.min 和 IrisGoRoom.start 的 minPlayers 要一致。");
      }
      await p.ctx.close();
    }

    // ---- 2. the rules of a turns game: same seed same game, nothing secret in a view ----
    if (kind === "turns") {
      const p = await player("rules", q(""));
      if (!(await until(async () => (await st(p))?.phase, 6000))) F("E_MP_NO_START", "遊戲頁面沒有啟動 IrisGoRoom。", "呼叫 IrisGoRoom.start({...})。");
      else {
        const probe = await p.page.evaluate(rulesProbe, { lo: Math.max(1, min), hi: max, games: quick ? 6 : 24, open: await p.page.evaluate(() => !!(window.__cfg && window.__cfg.openInformation === true)) });
        const T = {
          E_MP_NOT_DETERMINISTIC: ["同樣的 seed 和同樣的選擇，卻得到不同的結果", "rules 裡不能用時間、Math.random、物件順序不固定的東西；所有亂數用 rng(名稱)"],
          E_MP_SEED_LEAK: ["seed 出現在某個座位的 view 裡", "view() 不要回傳 seed，也不要把 seed 放在 view 會顯示的欄位"],
          E_MP_OPEN_HIDDEN: ["遊戲宣告了 openInformation: true，但不同座位的 view 不一樣（遊戲其實藏了東西）", "沒有隱藏資訊才能宣告 openInformation；view(state, seat) 對每個座位要完全一樣，只有一個最上層欄位 me（值是那個座位的號碼）可以不同。有隱藏的牌或暗中的選擇，就拿掉 openInformation 和 solo-only"],
  E_MP_VIEW_LEAK: ["某個座位的 view 顯示了它不該知道的東西", "view(state, seat) 只能用那個座位看得到的資料；scramble 換掉的欄位不能出現在 view 裡"],
          E_MP_NO_SCRAMBLE: ["rules 沒有 scramble(state, seat)", "加上 scramble：回傳一份複本，把該座位不能知道的東西（seed、洗牌結果、別人的牌和暗中的選擇）換成別的值"],
          E_MP_SCRAMBLE_NOOP: ["scramble 什麼都沒換", "scramble 至少要換掉 seed 或洗牌結果；暗牌和暗中的選擇也要換"],
          E_MP_NO_LEGAL: ["legal() 對輪到的座位回傳空的", "legal(state, seat) 要列出（或抽樣列出）該座位現在能出的選擇"],
          E_MP_NO_END: ["用隨機的合法選擇玩，遊戲沒有結束", "確認每一步都會往結束前進；isOver 要在有限步內變 true"],
          E_MP_APPLY_CODE: ["apply() 對不合法的選擇沒有丟出帶 .code 的錯誤", "不合法時 throw Object.assign(new Error('原因'), {code: 'illegal'})（丟錯誤時 kit 會把 state 還原）"],
          E_MP_STATE_NOT_JSON: ["state 裡有不是純 JSON 的東西（Date、Map、函式、undefined、NaN 之類）", "state 只能放字串、有限的數字、true/false、null、陣列和一般物件；kit 會用 JSON 複製它"],
          E_MP_BOT_ILLEGAL: ["bot() 回傳了 apply() 不接受的選擇", "bot 只能回傳 legal 裡有的選擇"],
          E_MP_DEFAULT_ILLEGAL: ["defaultChoice() 回傳了 apply() 不接受的選擇", "defaultChoice 只能回傳 legal 裡有的選擇"],
          E_MP_LEGAL_REFUSED: ["legal() 列出的選擇被 apply() 拒絕", "legal 和 apply 的規則要一致"],
          E_MP_VIEW_IMPURE: ["view() 改動了 state，或 state 不是純 JSON", "view 不可以修改 state；state 只放 JSON 能表示的東西（不要放函式、Map、Date）"],
          E_MP_RULES_THROW: ["rules 在測試中丟出未預期的錯誤", "修正錯誤；rules 在任何合法的流程都不該 throw"],
        };
        for (const [code, detail] of Object.entries(probe)) { const [zh, fix] = T[code] ?? ["rules 有問題", "見說明"]; F(code, `${zh}（${short(detail, 150)}）。`, fix); }
      }
      await p.ctx.close();
    }

    // ---- 3. a room: join, a guest drops and comes back, focus lost changes nothing, play to the end ----
    {
      const r = await room(N, { label: "A", play: false });          // nobody plays here: a one-round game must still be running when the guest drops and returns
      if (r) {
        const playing = await allPlaying(r);
        if (playing) await sleep(2500);
        const big = (await stats(r)).some((s) => s.error === "too_big");
        if (big) F("E_MP_TOO_BIG", "遊戲傳出超過 60 KB 的資料（snapshot 或 view 太大），房間無法進行。", "snapshot 和 view 要小於 8 KiB：只放畫面需要的東西，不要放整個世界。");
        else if (!playing) F("E_MP_NO_START", `${N} 位玩家（各自獨立的瀏覽器）進了同一個房間，但 15 秒內沒有全部開始遊戲。`, "檢查 IrisGoRoom.start 的設定；minPlayers 不能大於 N，遊戲的 create 不能丟錯。");
        else {
          await sleep(2500);
          for (const x of [r.host, r.guests[0]]) if (!(await drawsGame(x.page))) F("E_MP_BLANK_GAME", "遊戲開始後，玩家看到的遊戲畫面是空白的（只有單一顏色）。", "確認 draw 有畫東西，而且畫在 kit 給你的 root 裡（canvas 要填滿 root）。");
          // nothing of the kit may lie over the middle of the game while nobody is paused or missing (a dark sheet takes every press)
          for (const x of [r.host, r.guests[0]]) {
            const s0 = await st(x);
            if (s0 && s0.phase === "playing" && !s0.overlay && !s0.paused) {
              const cov = await x.page.evaluate(() => { const g = document.querySelector(".ir-game"); if (!g) return "no game area"; const b = g.getBoundingClientRect(); const e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); const c = e && e.closest(".ir-ov, .ir-bar, .ir-screen"); return c ? c.className : null; });
              if (cov) F("E_MP_COVERED", `遊戲進行中，畫面中央被 kit 的東西蓋住了（${cov}），玩家點不到遊戲。`, "不要修改 irisgo-room.js；遊戲要畫在 kit 給的 root 裡，不要再自己蓋一層全螢幕的東西。");
            }
          }
          const g = r.guests[r.guests.length - 1], gs = (await st(g)).seat;
          await g.page.evaluate(() => IrisGoRoom.test.drop());
          const shown = await until(async () => { const h = await st(r.host); const s = h.seats.find((x) => x.seat === gs); return s && !s.present; }, 6000);
          if (!shown) F("E_MP_LEAVE_NOT_SHOWN", "有人斷線後，房間裡其他人沒有看到他離開了。", "不要自己處理連線狀態，一律用 kit 的座位資訊 api.seats。");
          const others = await Promise.all(r.everyone.filter((x) => x !== g).map(st));
          if (others.some((s) => s.ended)) F("E_MP_LEAVE_ENDS_MATCH", "一位玩家斷線後，其他人的遊戲被結束了。", "斷線的人不能讓別人的遊戲結束；turns 用 whenAway，realtime 用輸入為空的方式處理。");
          const sawOver = async () => (await stats(r)).some((s) => s.phase === "over" || s.over);
          const back = await until(async () => { const s = await st(g), h = await st(r.host); const x = h.seats.find((q2) => q2.seat === gs); return (s.phase === "playing" || s.phase === "over") && !s.reconnecting && x && x.present; }, 25000);
          if (back && (await sawOver())) F("E_MP_RECONNECT_NOT_TESTED", "這局在測試斷線重連的時候就結束了，沒有測到「斷線的玩家回到同一個座位」。", "讓一局至少撐過十幾秒沒人操作（例如每個回合至少有幾輪，或結束要靠玩家的動作），這項檢查才測得到。");
          else if (!back) F("E_MP_RETURN", "斷線的玩家 25 秒內沒有回到同一個座位。", "不要自己管理座位；用 kit 的座位和 token（存在 sessionStorage）。");
          // focus lost without the page being hidden: nothing may pause, nothing may stop
          const t0 = (await st(r.host)).hostT;
          for (const x of [r.host, g]) await x.page.evaluate(() => { window.dispatchEvent(new Event("blur")); document.dispatchEvent(new Event("blur")); });
          await sleep(1500);
          const after = await stats(r);
          if (after.some((s) => s.paused)) F("E_MP_BLUR_PAUSE", "視窗失去焦點（沒有被隱藏）時，房間被暫停了。", "只有 kit 的暫停（P 鍵）和房主畫面被隱藏時才暫停；遊戲自己不要聽 blur。");
          if (kind === "realtime" && !after.some((s) => s.over) && (after[0].hostT ?? 0) <= (t0 ?? 0) + 5) F("E_MP_BLUR_PAUSE", "視窗失去焦點後，世界不再前進。", "世界只由 kit 的時鐘推進（world.update），不要因為 blur 停掉。");
          if (kind !== "custom") {
            const r2 = await room(N, { label: "A2" });               // the second room: here the test players play, to the end
            if (!r2 || !(await allPlaying(r2))) F("E_MP_NO_START", `${N} 位玩家（各自獨立的瀏覽器）進了第二個房間，但 15 秒內沒有全部開始遊戲。`, "檢查 IrisGoRoom.start 的設定；minPlayers 不能大於 N，遊戲的 create 不能丟錯。");
            else {
            const w = dry.room === "never" ? { r: "skip" } : await waitMatch(r2.everyone, { label: "房間", T: kind === "realtime" ? dry.room : null, wallMs: Number(process.env.MP_END_MS) || 0 });
            const end = w.r === "over";
            if (w.r === "slow") tooSlow(w, "整場比賽");
            else if (w.r === "no-end") F("E_MP_NO_END", kind === "realtime" && w.limit ? `${N} 位玩家用測試輸入玩，遊戲時間走了 ${Math.round(w.gt)} 秒（乾跑只要 ${Math.round(dry.room)} 秒），遊戲沒有結束。` : `${N} 位玩家用測試輸入玩了 ${Math.round(endMs / 1000)} 秒，遊戲沒有結束。`, "讓遊戲有結束條件；realtime 要提供 testInput(rand)。");
            else if (kind === "turns") { const rs = new Set((await stats(r2)).map((s) => JSON.stringify(s.result))); if (rs.size !== 1) F("E_MP_RESULT_DIFFERS", "遊戲結束時，各個座位看到的結果不一樣。", "result(state) 只能依 state 計算，不要依座位。"); }
            if (end) {   // the "game over" message must be readable on the colours the game chose (measured on the real picture, not read from CSS)
              for (const x of [r2.host, r2.guests[0]]) {
                if (!(await until(async () => (await st(x)).overlay === "over", 5000))) continue;
                await sleep(400);
                const rs = (await reader.measure(x.page, ".ir-ov")) || [];
                const worst = rs.reduce((a, b) => (!a || b.ratio < a.ratio ? b : a), null);
                if (worst && worst.ratio < MIN_CONTRAST) { F("E_MP_CONTRAST", `遊戲結束時，kit 的訊息卡上有文字看不清楚：「${short(worst.text, 40)}」的字色 ${worst.fg} 在底色 ${worst.bg} 上對比只有 ${worst.ratio}:1（至少要 ${MIN_CONTRAST}:1）。`, "不要修改 irisgo-room.js。kit 的訊息畫在 --ir-card 上、字用 --ir-fg（小字用 --ir-muted）：把你主題裡這三個顏色調成互相看得清楚。"); break; }
              }
            }
            }
          } else await sleep(3000);
        }
      }
    }

    // ---- 4. four more rooms, each for one thing (they run side by side) ----
    const groups = [];
    groups.push(async () => { // the host's page is hidden
      const r = await room(N, { label: "B" }); if (!r || !(await allPlaying(r))) return;
      await sleep(2000);
      const p0 = await st(r.host), v0 = (await st(r.guests[0])).v;
      await r.host.page.evaluate(() => IrisGoRoom.setPageHidden(true));
      await sleep(3000);
      const hid = await stats(r), hid2 = (await st(r.host)).hostT;
      if (kind !== "turns") {
        const noPause = r.guests.filter((x, i) => !hid[i + 1].paused || hid[i + 1].paused.reason !== "hidden" || hid[i + 1].overlay !== "pause");
        if (noPause.length && !hid.some((s) => s.over)) F("E_MP_HIDDEN_NO_PAUSE", "房主的畫面被隱藏時，其他玩家沒有看到「房主離開畫面，遊戲暫停」。", "不要自己處理；kit 會暫停整個房間。確認世界只在 world.update 裡前進。");
        await sleep(1500);
        if (!hid.some((s) => s.over) && (await st(r.host)).hostT > hid2 + 1) F("E_MP_HIDDEN_NO_PAUSE", "房主的畫面被隱藏後，世界還是繼續前進。", "世界只能在 world.update 裡前進（由 kit 的時鐘呼叫），不要用 requestAnimationFrame 推進。");
        // anybody pauses (the P key): everybody sees who
        await r.host.page.evaluate(() => IrisGoRoom.setPageHidden(false));
        await until(async () => (await stats(r)).every((s) => !s.paused), 4000) || F("E_MP_HIDDEN_NO_RESUME", "房主回到畫面後，房間沒有繼續。", "不要修改 irisgo-room.js。");
        await r.guests[0].page.keyboard.press("p");
        const who = await until(async () => { const ss = await stats(r); return ss.every((s) => s.paused && s.paused.reason === "user" && s.paused.by === "Guest1") || ss.some((s) => s.over); }, 4000);
        if (!who) F("E_MP_PAUSE", "有人按 P 暫停後，房間裡不是每個人都看到「誰暫停了」。", "不要在遊戲裡做自己的暫停，用 kit 的。");
        await r.guests[0].page.keyboard.press("p");
        await until(async () => (await stats(r)).every((s) => !s.paused), 4000) || F("E_MP_PAUSE", "再按一次 P 之後，房間沒有繼續。", "不要在遊戲裡做自己的暫停，用 kit 的。");
      } else {
        if (hid.slice(1).some((s) => s.paused)) F("E_MP_HIDDEN_TURNS_PAUSED", "turns 遊戲在房主畫面被隱藏時被暫停了；turns 應該繼續進行。", "不要自己暫停。");
        const moved = await until(async () => { const ss = await stats(r); return ss.some((s) => s.over) || (ss[1].v ?? 0) > (v0 ?? 0); }, 12000);
        if (!moved) F("E_MP_HIDDEN_TURNS_STOPPED", "房主畫面被隱藏時，回合制遊戲停住了。", "turns 的進行只靠 rules 和 kit 的時鐘，不要靠 requestAnimationFrame。");
        await r.host.page.evaluate(() => IrisGoRoom.setPageHidden(false));
      }
    });
    groups.push(async () => { // the host's page stands still
      const r = await room(N, { label: "C" }); if (!r || !(await allPlaying(r))) return;
      await sleep(2000);
      await r.host.page.evaluate((ms) => IrisGoRoom.test.freeze(ms), hostStillMs);
      await sleep(8000);
      const mid = await Promise.all(r.guests.map((g) => g.page.evaluate(() => ({ s: IrisGoRoom.status(), text: (document.querySelector("[data-ir=waiting-host]") || {}).textContent || "" }))));
      if (!mid.every((m) => m.s.overlay === "waiting-host" && /waiting for the host|等房主回來/i.test(m.text))) F("E_MP_HOST_STILL", "房主的畫面停住時，其他玩家沒有看到「等房主回來」。", "不要自己偵測房主狀態；kit 會顯示。確認遊戲沒有蓋住 kit 的畫面。");
      if (mid.some((m) => m.s.ended)) F("E_MP_HOST_STILL", "房主的畫面停住時，其他玩家的房間被當成結束了。", "房主停住不是離開；不要自己處理連線。");
      await sleep(Math.max(0, hostStillMs - 8000) + 3500);
      const after = await stats(r);
      if (!after.slice(1).every((s) => s.overlay !== "waiting-host" && !s.ended) && !after.some((s) => s.over)) F("E_MP_HOST_STILL_RESUME", "房主回來後，其他玩家的「等房主回來」沒有消失。", "不要修改 irisgo-room.js。");
    });
    groups.push(async () => { // the host leaves
      const r = await room(N, { label: "D" }); if (!r || !(await allPlaying(r))) return;
      await sleep(1500);
      await r.host.page.locator(".ir-bar [data-ir=leave]").first().click();
      const ended = await until(async () => (await Promise.all(r.guests.map(st))).every((s) => s.ended || s.hostGone), 10000);          // hostGone: the game chose to go on alone (onHostLeft)
      if (!ended) F("E_MP_HOST_LEAVE", "房主離開後，其他玩家 10 秒內沒有看到「房間結束」。", "不要修改 irisgo-room.js，也不要自己攔截離開。");
    });
    groups.push(async () => { // wrong code, full room
      const r = await room(max, { label: "E", play: false, start: false }); if (!r) return;
      await until(async () => (await st(r.host)).seats.length === max, 10000);
      const extra = await player("E-extra", q(`ir_name=Extra&ir_auto=join&ir_code=${r.code}`));
      const full = await until(() => extra.page.evaluate(() => (document.querySelector("[data-ir=error]") || {}).textContent), 8000);
      if (!full || !/full/i.test(full)) F("E_MP_ROOM_FULL", `房間已滿（${max} 人）時，第 ${max + 1} 位玩家沒有看到「房間已滿」。`, "IrisGoRoom.start 的 maxPlayers 要和 listing 的 players.max 一致。");
      const wrong = await player("E-wrong", q(`ir_name=Nobody&ir_auto=join&ir_code=2222222222`));
      const msg = await until(() => wrong.page.evaluate(() => (document.querySelector("[data-ir=error]") || {}).textContent), 8000);
      if (!msg || !/No such room/i.test(msg)) F("E_MP_WRONG_CODE", "輸入不存在的房間代碼時，沒有看到「找不到房間」。", "不要修改 irisgo-room.js。");
    });
    // A page that needs over half a second to answer one evaluate cannot run four rooms at once (every click waits for the busy page): then the
    // four groups take turns. The probe uses a page that is still open from the earlier groups.
    const probe = all.length ? all[all.length - 1] : null;
    let rtt = 0;
    if (probe) { const ts = []; for (let i = 0; i < 3; i++) { const t = Date.now(); try { await st(probe); } catch { /* closed */ } ts.push(Date.now() - t); } rtt = ts.sort((a, b) => a - b)[1]; }
    if (process.env.MP_FORCE_RTT_MS) rtt = Number(process.env.MP_FORCE_RTT_MS);        // tests only
    if (rtt > 500) { process.stderr.write(`multiplayer check: a page answers in ${rtt} ms, so the four room groups run one after another\n`); for (const g of groups) await g(); }
    else await Promise.all(groups.map((g) => g()));

    // ---- 5. the numbers: message rate and size, page errors, other network use ----
    const rs = play.relay.stats;
    if (rs.peakGuest > 18) F("E_MP_RATE", `某位玩家一秒內送出了 ${rs.peakGuest} 則訊息（房間上限 20，kit 保證不超過 18）。`, "不要修改 irisgo-room.js；guest 的訊息一律透過 kit 送出。");
    if (rs.peakHost > 190) F("E_MP_RATE", `房主一秒內送出了 ${rs.peakHost} 則訊息（上限 200）。`, "custom 遊戲請降低 api.send 的頻率，或用相同的 key 讓訊息合併。");
    if (rs.maxBytes >= 64 * 1024 || rs.closed1009) F("E_MP_SIZE", "有訊息超過 64 KiB 被房間擋掉。", "snapshot 和 view 要小於 8 KiB。");
    if (rs.dropped || rs.closed4029) F("E_MP_RATE", `房間伺服器丟掉了 ${rs.dropped} 則超速的訊息。`, "不要修改 irisgo-room.js。");
    const errs = all.flatMap((p) => p.errs);
    const gerr = [];   // what the kit caught in the game's own code ("game error" for everybody): message and file:line
    for (const p of all) { try { const x = await p.page.evaluate(() => { const s = window.IrisGoRoom && IrisGoRoom.status(); return s && s.gameError ? `${s.error}${s.errorAt ? ` (${s.errorAt})` : ""}` : null; }); if (x) gerr.push(`${p.label}: ${short(x, 160)}`); } catch { /* closed */ } }
    if (errs.length || gerr.length) F("E_MP_PAGE_ERROR", `遊戲在多人測試中出現頁面錯誤（共 ${errs.length + gerr.length} 個）：${[...new Set([...gerr.map((e) => `遊戲錯誤 ${e}`), ...errs])].slice(0, 3).map((e) => `「${e}」`).join("")}。`, "修正這些錯誤；任何一位玩家的頁面出錯都算不通過。");
    const bad = [];
    for (const p of all) { bad.push(...p.netReq); try { bad.push(...(await p.page.evaluate(() => window.__netBad || []))); } catch { /* closed */ } }
    if (bad.length) F("E_MP_NET_OTHER", `遊戲在執行時用 irisgo-room.js 以外的方式連網，或讀了遊戲資料夾以外的東西：${[...new Set(bad)].slice(0, 3).join("、")}。允許的只有讀遊戲資料夾裡自己的檔案（GET、不帶 body；worker 裡也一樣）。`, "所有連線都交給 irisgo-room.js；圖片和資料用相對路徑讀自己的檔案，位址不要在執行時組到資料夾外面。");
  } catch (e) {
    if (isNoBrowserError(e)) throw e;
    if (timeoutText.test(String(e && e.message))) F("E_MP_TOO_SLOW", `這台電腦太慢，頁面來不及回應（${short(e.message.split("\n")[0], 100)}）。這次不算通過，但也不是你的遊戲的問題。`, "關掉其他程式後再執行一次 npm run check；有顯示卡的電腦會自動使用顯示卡。每次都這樣的話，請告訴 IrisGo 工程團隊。");
    else
    F("E_INTERNAL", `多人測試沒跑起來（${short(e.message, 140)}）。`, "這不一定是你的問題；請再跑一次，仍然失敗就告訴 IrisGo 工程團隊。");
  } finally {
    await reader.close().catch(() => {}); await browser.close().catch(() => {});
    await play.close().catch(() => {});
  }
  // a too-big message kills the room, which makes every later step fail too; report only the cause
  if (fail.some((f) => f.code === "E_MP_TOO_BIG")) fail.splice(0, fail.length, ...fail.filter((f) => f.code === "E_MP_TOO_BIG"));
  return { fail, warn };
}

// true when this file is the program that was started; both sides go through realpath, because /tmp is a link to /private/tmp on a Mac
// and node reports the real path in import.meta.url while argv[1] keeps the link
const isMain = () => { try { return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  const dir = resolve(process.argv[2] ?? "."), engine = process.argv[3] ?? "chromium";
  const listing = JSON.parse(readFileSync(join(dir, "listing", "listing.json"), "utf8"));
  let r;
  try { r = await multiplayerBrowserChecks({ gameDir: join(dir, "game"), id: listing.id, listing, engine }); }
  catch (e) { if (isNoBrowserError(e)) { console.error(noBrowserMessage(engine)); process.exit(1); } throw e; }
  for (const f of r.fail) console.log(`✗ [${f.code}] ${f.msg}`);
  for (const w of r.warn) console.log(`△ [${w.code}] ${w.msg}`);
  console.log(r.fail.length ? `${r.fail.length} failed` : "multiplayer checks passed");
  process.exit(r.fail.length ? 1 : 0);
}
