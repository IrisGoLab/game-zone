// Test helper: a page whose network "pauses" like a Wi-Fi radio that leaves the channel (default 170 ms every 520 ms).
// While paused, every message in and out is held, and so is the close event (the order of the network is kept); afterwards all of them arrive in a bunch. Used by `play --holes` and tests/mp-holes.mjs.
// holesInit is serialised into the page by Playwright (addInitScript), so it must stay self-contained.
export function holesInit(cfg) {
  const P = cfg.period || 520, H = cfg.hole || 170, HM = cfg.holeMax || H, rec = !!cfg.record;
  // holeMax: the hole of each cycle is between hole and holeMax (a fixed pseudo-random pick per cycle), like a real radio
  const holeOf = (c) => (HM > H ? H + ((Math.sin(c * 12.9898) * 43758.5453) % 1 + 1) % 1 * (HM - H) : H);
  const left = () => { if (!cfg.on) return 0; const n = Date.now(), h = holeOf(Math.floor(n / P)); return n % P < h ? h - (n % P) + 1 : 0; };
  const WS = window.WebSocket;
  if (cfg.on) {
    window.WebSocket = class extends WS {
      constructor(...a) {
        super(...a); this._in = []; this._ls = []; this._out = [];
        super.addEventListener("message", (e) => { this._in.push(e); this._pump(); }); this._cl = []; super.addEventListener("close", (e) => { this._in.push(e); this._pump(); });
      }
      _pump() {
        if (this._tm) return;
        const w = left();
        if (w) { this._tm = setTimeout(() => { this._tm = 0; this._pump(); }, w); return; }
        while (this._in.length) { const e = this._in.shift(); if (e.type === "close") { for (const f of this._cl) f.call(this, e); if (this._oc) this._oc.call(this, e); continue; } for (const f of this._ls) f.call(this, e); if (this._om) this._om.call(this, e); }
      }
      addEventListener(t, f, o) { if (t === "message") this._ls.push(f); else if (t === "close") this._cl.push(f); else super.addEventListener(t, f, o); }
      set onclose(f) { this._oc = f; }
      get onclose() { return this._oc; }
      set onmessage(f) { this._om = f; }
      get onmessage() { return this._om; }
      send(d) {
        this._out.push(d);
        const go = () => { const w = left(); if (w) { this._st = setTimeout(go, w); return; } this._st = 0; while (this._out.length) super.send(this._out.shift()); };
        if (!this._st) go();
      }
    };
  }
  if (rec) {      // record where the "other" player is drawn each frame, to count stand-stills (test only)
    let k; Object.defineProperty(window, "IrisGoRoom", { configurable: true, get: () => k, set: (v) => {
      k = v; const s0 = v.start;
      v.start = function (c) {
        if (c.kind === "custom") return s0.apply(this, arguments);     // a custom game reports with api.drawn: see customFrames
        const d0 = c.draw; window.__f = [];
        c.draw = function (p, n, a, api) {
          const o = n.players && n.players.find((q) => q.seat !== (window.__seat ?? -1));
          const q = p.players && p.players.find((z) => o && z.seat === o.seat);
          window.__f.push([performance.now(), p === n ? 1 : 0, q ? q.x + (o.x - q.x) * a : 0, q ? (q.y || 0) + ((o.y || 0) - (q.y || 0)) * a : 0]);
          if (api && api.me && typeof api.me.x === "number") (window.__o || (window.__o = [])).push([performance.now(), api.me.x, api.me.y || 0]);   // the player's own unit
          const res = d0.apply(this, arguments);
          if (cfg.pix) {                // how much of the whole picture changed since the last frame (48 x 30 copy of the first canvas, mean difference 0..255)
            const cv = document.querySelector("canvas"); if (cv && cv.width) {
              const pc = window.__pc || (window.__pc = Object.assign(document.createElement("canvas"), { width: 48, height: 30 })), x = pc.getContext("2d", { willReadFrequently: true });
              x.drawImage(cv, 0, 0, 48, 30); const d = x.getImageData(0, 0, 48, 30).data, last = window.__pl; let sum = 0;
              if (last) for (let i = 0; i < d.length; i += 4) sum += Math.abs(d[i] - last[i]) + Math.abs(d[i + 1] - last[i + 1]) + Math.abs(d[i + 2] - last[i + 2]);
              window.__pl = d; (window.__px || (window.__px = [])).push([performance.now(), sum / (d.length / 4 * 3)]);
            }
          }
          return res;
        };
        return s0.apply(this, arguments);
      };
    } });
  }
}

// frames = [[ms, standingStill, x, y], ...] -> stand-stills over 25 ms and the step the drawn player takes from frame to frame
export function stillStats(f) {
  let start = null, n = 0, tot = 0, longest = 0; const step = [], at = [];
  for (let i = 1; i < f.length; i++) {
    step.push(Math.hypot(f[i][2] - f[i - 1][2], f[i][3] - f[i - 1][3]));
    if (f[i][1]) { if (start === null) start = f[i - 1][0]; const l = f[i][0] - start; if (l > longest) longest = l; }
    else { if (start !== null) { const l = f[i - 1][0] - start; if (l > 25) { n++; tot += l; at.push(+((start - f[0][0]) / 1000).toFixed(1)); } } start = null; }
  }
  step.sort((a, b) => a - b);
  const q = (p) => (step.length ? step[Math.min(step.length - 1, Math.floor(step.length * p))] : 0);
  return { frames: f.length, stills: n, total: Math.round(tot), longest: Math.round(longest), median: q(0.5), p99: q(0.99), max: q(1), at };
}

// A custom game calls api.drawn(seat, x, y) for every other player it draws; IrisGoRoom.test.record(true) keeps the calls and
// IrisGoRoom.test.drawn() returns [[ms, seat, x, y], ...]. A stand-still is a stretch of 25 ms to 1 s in which the drawn position did not
// change, with movement just before and just after (a player who really stops is not a stand-still). Returns frames for stillStats()
// for the other player who was drawn most often, or null when the game never called api.drawn.
export function customFrames(samples, mySeat) {
  if (!samples || !samples.length) return null;
  const by = new Map(); for (const r of samples) if (r[1] !== mySeat) { if (!by.has(r[1])) by.set(r[1], []); by.get(r[1]).push(r); }
  let best = null; for (const a of by.values()) if (!best || a.length > best.length) best = a;
  if (!best) return null;
  const same = (a, b) => a[2] === b[2] && a[3] === b[3], f = best.map((r) => [r[0], 0, r[2], r[3]]);
  let i = 1;
  while (i < best.length) {
    if (!same(best[i], best[i - 1])) { i++; continue; }
    let j = i; while (j + 1 < best.length && same(best[j + 1], best[j])) j++;       // best[i-1..j] share one position
    const len = best[j][0] - best[i - 1][0], moved = i - 1 > 0 && j + 1 < best.length;
    if (moved && len <= 1000) for (let k = i; k <= j; k++) f[k][1] = 1;
    i = j + 1;
  }
  return f;
}

// own unit: frames = [[ms, x, y], ...] -> how many times it stood still over 25 ms (the key is held in the tests, so any stand-still is a freeze or a wall)
export function ownStats(o) {
  if (!o || o.length < 2) return null;
  let n = 0, longest = 0, start = null;
  for (let i = 1; i < o.length; i++) {
    const same = o[i][1] === o[i - 1][1] && o[i][2] === o[i - 1][2];
    if (same) { if (start === null) start = o[i - 1][0]; }
    else { if (start !== null) { const l = o[i - 1][0] - start; if (l > 25) { n++; if (l > longest) longest = l; } } start = null; }
  }
  return { frames: o.length, stills: n, longest: Math.round(longest) };
}
// whole picture: px = [[ms, meanDiff], ...] -> share of near-frozen frames (mean difference under eps) and the longest run in ms
export function frozenStats(px, eps = 0.05) {
  if (!px || px.length < 2) return null;
  let fz = 0, run = null, longest = 0;
  for (let i = 1; i < px.length; i++) {
    if (px[i][1] < eps) { fz++; if (run === null) run = px[i - 1][0]; const l = px[i][0] - run; if (l > longest) longest = l; } else run = null;
  }
  return { frames: px.length, frozenPct: +(100 * fz / (px.length - 1)).toFixed(1), longest: Math.round(longest) };
}
