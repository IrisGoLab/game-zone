// The time limit and the sounds in headless browsers, against servers this script starts on
// 127.0.0.1. It waits out real limits, so it takes a minute or two.
//
//   node e2e/clock.mjs [shots|sound|old|record|wav ...]     all of them when none is named
//   OUT=folder   where screenshots, the recording and the wav files go (default e2e/out-clock)
//
// shots   960x600 and 1440x900: just your turn, five seconds left, handed to the computer
// sound   nothing before a click, nothing when switched off, no burst after reconnecting
// old     the page from before 1.1 (git show 4a7826f) against this room
// record  a video with the page's own audio mixed in (needs ffmpeg)
// wav     every sound written out as a wav file

import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { createApp } from "../lan.mjs";
import { createStore } from "../room.mjs";
import { soundSamples, SOUND_NAMES } from "../client/tiles.js";

const OLD = "4a7826f";
const out = process.env.OUT ?? new URL("./out-clock/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const want = process.argv.slice(2);
const wanted = (name) => want.length === 0 || want.includes(name);

/** A server of our own; `oldPage` swaps in the app.js of an earlier commit. */
async function serve(oldPage = null) {
  const store = createStore();
  const app = createApp(store);
  const server = createServer((req, res) => {
    if (oldPage && req.url.split("?")[0] === "/app.js") res.writeHead(200, { "content-type": "application/javascript; charset=utf-8" }).end(oldPage);
    else app.emit("request", req, res);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const close = () => {
    server.closeAllConnections();
    server.close();
  };
  return { store, base: `http://127.0.0.1:${server.address().port}`, close };
}

const browser = await chromium.launch({ args: ["--autoplay-policy=user-gesture-required"] });
const errors = [];
async function newPage(context, who) {
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`${who}: ${e}`));
  page.on("console", (m) => m.type() === "error" && !/ERR_INTERNET_DISCONNECTED/.test(m.text()) && errors.push(`${who}: ${m.text()}`));
  return page;
}
const newContext = (viewport, extra = {}) => browser.newContext({ viewport, locale: "zh-TW", ...extra });
const roomOf = (server, page) => server.store.rooms.get(new URL(page.url()).searchParams.get("room"));

async function openRoom(page, server, query) {
  await page.goto(`${server.base}/?${query}`);
  await page.fill("#name", "阿明");
  await page.click('[data-act="create"]');
  await page.waitForSelector('[data-act="start"]');
}

/** A friend without a page: asks as often as one would, and plays the hint on their turn. */
function friendBot(server, code) {
  const post = async (body) => (await fetch(`${server.base}/room`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  let token;
  let stopped = false;
  const running = (async () => {
    token = (await post({ op: "join", code, name: "小華" })).token;
    while (!stopped) {
      const view = await post({ op: "sync", code, token });
      if (view.phase === "over") await post({ op: "start", code, token });
      else if (view.phase === "playing" && view.game.options.length) {
        const { hint } = await post({ op: "hint", code, token });
        if (hint) await post({ op: "act", code, token, action: hint.action });
      }
      await new Promise((done) => setTimeout(done, 500));
    }
  })();
  return async () => {
    stopped = true;
    await running;
  };
}

/** Plays the hinted move by clicking, as e2e/play.mjs does. */
async function move(page) {
  try {
    const hint = page.locator('[data-act="hint"]');
    if (!(await hint.count())) return false;
    await hint.click({ timeout: 1000 });
    const marked = page.locator(".hinted").first();
    await marked.waitFor({ timeout: 1000 });
    const isTile = (await marked.getAttribute("data-act", { timeout: 1000 })) === "tile";
    await marked.click({ timeout: 1000 });
    if (isTile) await page.locator(".hand-tile.selected").click({ timeout: 1000 });
    return true;
  } catch {
    return false;
  }
}

// ── Screenshots ──────────────────────────────────────────────────────────────
/** What must be on screen and not on top of one's own tiles. */
function layout(page) {
  return page.evaluate(() => {
    const box = (el) => el.getBoundingClientRect();
    const inside = (r) => r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
    const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const tiles = [...document.querySelectorAll("#hand .hand-tile")].map(box);
    const items = {};
    for (const [name, selector] of [["ring", "[data-clock]"], ["sound", '[data-act="sound"]'], ["back", '[data-act="back"]']]) {
      const el = document.querySelector(selector);
      if (!el) continue;
      const r = box(el);
      items[name] = { inside: inside(r), coversTile: tiles.some((t) => overlap(r, t)), seconds: name === "ring" ? el.textContent : undefined, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    }
    return { viewport: `${innerWidth}x${innerHeight}`, scroll: `${document.documentElement.scrollWidth}x${document.documentElement.scrollHeight}`, handInside: tiles.every(inside), items };
  });
}

async function shots(server, viewport) {
  const size = `${viewport.width}x${viewport.height}`;
  const context = await newContext(viewport);
  const page = await newPage(context, size);
  const report = [];
  const shoot = async (name) => {
    await page.screenshot({ path: `${out}/${name}-${size}.png` });
    const facts = await layout(page);
    report.push({ shot: `${name}-${size}.png`, ...facts });
    for (const [item, f] of Object.entries(facts.items)) assert.ok(f.inside && !f.coversTile, `${name} ${size}: ${item} ${JSON.stringify(f)}`);
    return facts;
  };
  await openRoom(page, server, "seed=clock-shots&pace=400");
  await page.screenshot({ path: `${out}/0-lobby-${size}.png` });
  await page.click('[data-act="start"]');
  await page.waitForSelector("#hand .hand-tile");
  await page.waitForSelector(".seat.me [data-clock]");
  await page.waitForTimeout(600);
  assert.equal((await shoot("1-your-turn")).items.ring.seconds, "", "no number before the last five seconds");
  await page.waitForSelector(".seat.me [data-clock].warn", { timeout: 30000 });
  await page.waitForTimeout(300);
  assert.match((await shoot("2-five-seconds")).items.ring.seconds, /^[1-5]$/);
  await page.waitForSelector('[data-act="back"]', { timeout: 90000 });
  await shoot("3-computer-playing");
  await page.click('[data-act="back"]');
  await page.waitForSelector('[data-act="back"]', { state: "detached" });
  assert.equal(roomOf(server, page).seats[0].auto, false);
  // The end of the hand: the setting is there for the opener, and the sound button can be pressed.
  for (let i = 0; i < 1500 && !(await page.locator("#result").count()); i += 1) if (!(await move(page))) await page.waitForTimeout(100);
  await page.waitForSelector("#result");
  assert.equal(await page.locator('#result [data-act="seconds"]').count(), 4);
  await page.screenshot({ path: `${out}/4-result-${size}.png` });
  await page.click('[data-act="sound"]', { timeout: 2000 });
  assert.equal(await page.locator('[data-act="sound"]').getAttribute("aria-pressed"), "false");
  await context.close();
  return report;
}

if (wanted("shots")) {
  const server = await serve();
  const report = (await Promise.all([shots(server, { width: 960, height: 600 }), shots(server, { width: 1440, height: 900 })])).flat();
  writeFileSync(`${out}/layout.json`, JSON.stringify(report, null, 1));
  // A guest sees the setting and nothing to press.
  const context = await newContext({ width: 960, height: 600 });
  const host = await newPage(context, "host");
  await openRoom(host, server, "pace=400");
  const guestContext = await newContext({ width: 960, height: 600 });
  const guest = await newPage(guestContext, "guest");
  await guest.goto(host.url());
  await guest.click('[data-act="join"]');
  await guest.waitForSelector(".limit-row");
  assert.equal(await guest.locator('[data-act="seconds"]').count(), 0);
  assert.equal((await guest.locator(".limit-row").innerText()).replace(/\s+/g, " ").trim(), "出牌時限 10 秒");
  await host.click('[data-act="seconds"][data-seconds="20"]');
  await guest.waitForFunction(() => document.querySelector(".limit-row").innerText.includes("20"));
  await guest.screenshot({ path: `${out}/0-lobby-guest-960x600.png` });
  await context.close();
  await guestContext.close();
  server.close();
  for (const r of report) console.log(JSON.stringify(r));
  console.log("PASS • screenshots: ring, number, button on screen and clear of the hand; guest has no setting to press");
}

// ── Sound ────────────────────────────────────────────────────────────────────
/** Counts every audio context made and every sound started. */
const countSounds = () => {
  globalThis.heard = { contexts: 0, starts: 0 };
  const Real = globalThis.AudioContext;
  globalThis.AudioContext = class extends Real {
    constructor(...a) {
      super(...a);
      globalThis.heard.contexts += 1;
    }
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...a) {
    globalThis.heard.starts += 1;
    return start.apply(this, a);
  };
};

if (wanted("sound")) {
  const server = await serve();
  const context = await newContext({ width: 1180, height: 820 });
  await context.addInitScript(countSounds);
  let page = await newPage(context, "sound");
  const heard = () => page.evaluate(() => globalThis.heard);
  const say = (line) => console.log(`  ${line}`);
  const events = () => roomOf(server, page).handNo * 1000 + roomOf(server, page).game.events.length; // grows as things happen
  await openRoom(page, server, "seed=clock-sound&pace=600");
  const stopBot = friendBot(server, new URL(page.url()).searchParams.get("room"));
  await page.waitForTimeout(1200);
  await page.click('[data-act="start"]');
  const playFor = async (ms) => {
    for (const end = Date.now() + ms; Date.now() < end; ) if (!(await move(page))) await page.waitForTimeout(100);
  };
  await playFor(5000);
  const on = await heard();
  assert.ok(on.starts > 5, JSON.stringify(on));
  say(`sound on: ${on.starts} sounds in 5 s of play`);

  await page.click('[data-act="sound"]');
  const offAt = { ...(await heard()), events: events() };
  await playFor(6000);
  const off = await heard();
  assert.equal(off.starts, offAt.starts, "not one sound while switched off");
  say(`sound off: 0 sounds while ${events() - offAt.events} things happened`);
  await page.click('[data-act="sound"]');

  // The link goes down; the friend keeps the table moving; the link comes back.
  await playFor(2000);
  const downAt = events();
  await context.setOffline(true);
  await page.waitForTimeout(12000);
  const before = (await heard()).starts;
  const missed = events() - downAt;
  const back = page.waitForResponse((r) => r.url().endsWith("/room"));
  await context.setOffline(false);
  await back;
  await page.waitForTimeout(250);
  const after = (await heard()).starts;
  assert.ok(missed >= 5, `the table moved while the link was down (${missed})`);
  assert.equal(after - before, 0, "nothing missed is replayed");
  say(`reconnect: at least ${missed % 1000} things happened while offline, ${after - before} sounds on coming back`);

  // Closing the page and opening the link again: silent until clicked, then only new things.
  const url = page.url();
  await page.close();
  await new Promise((done) => setTimeout(done, 5000));
  page = await newPage(context, "sound again");
  await page.goto(url);
  await page.waitForSelector(".felt");
  await page.waitForTimeout(3000);
  const quiet = await heard();
  assert.deepEqual(quiet, { contexts: 0, starts: 0 }, "nothing before the first click");
  say("reopened page, no click: 0 audio contexts, 0 sounds");
  await page.mouse.click(5, 300);
  await page.waitForTimeout(200);
  const clicked = await heard();
  assert.equal(clicked.starts, 0, "the click itself plays nothing that was missed");
  say("first click: 0 sounds for what had already happened");
  await stopBot();
  await context.close();
  server.close();
  console.log("PASS • sound: silent before a click and when off, no burst after reconnecting");
}

// ── The page from before 1.1 ─────────────────────────────────────────────────
if (wanted("old")) {
  const oldPage = execFileSync("git", ["show", `${OLD}:client/app.js`], { cwd: new URL("../", import.meta.url) }).toString();
  assert.ok(!oldPage.includes("data-clock"));
  const server = await serve(oldPage);
  const context = await newContext({ width: 1180, height: 820 });
  const page = await newPage(context, "old page");
  await openRoom(page, server, "seed=clock-old&pace=3000");
  await page.click('[data-act="start"]');
  await page.waitForSelector("#hand .hand-tile");
  const room = roomOf(server, page);
  const started = Date.now();
  await page.waitForSelector(".seat.me .tag.away", { timeout: 90000 });
  console.log(`  old page: handed to the computer after ${Math.round((Date.now() - started) / 1000)} s, shown as "${await page.locator(".seat.me .tag.away").innerText()}"`);
  assert.equal(room.seats[0].auto, true);
  await page.screenshot({ path: `${out}/old-page-computer-playing.png` });
  await page.waitForTimeout(3000);
  assert.equal(room.seats[0].auto, true, "its polling alone does not take the seat back");
  // Its turn comes round again: press 提示, as its player would.
  await page.locator('[data-act="hint"]').click({ timeout: 90000 });
  await page.waitForSelector(".seat.me .tag.away", { state: "detached" });
  assert.equal(room.seats[0].auto, false);
  console.log("  old page: pressing 提示 gave the seat back");
  const thrown = room.game.discards[0].length;
  for (let i = 0; i < 200 && room.game.discards[0].length === thrown && room.phase === "playing"; i += 1) {
    if (!(await move(page))) await page.waitForTimeout(100);
  }
  assert.ok(room.game.discards[0].length > thrown || room.phase === "over", "and it plays on");
  console.log("  old page: played its next move by clicking");
  await page.screenshot({ path: `${out}/old-page-back.png` });
  await context.close();
  server.close();
  console.log(`PASS • the page from ${OLD} plays against this room and takes its seat back`);
}

// ── Recording ────────────────────────────────────────────────────────────────
/** Sends a copy of everything the page plays into a recorder. */
const tapSound = () => {
  const connect = AudioNode.prototype.connect;
  const taps = new WeakMap();
  AudioNode.prototype.connect = function (target, ...rest) {
    if (target === this.context.destination) {
      let tap = taps.get(this.context);
      if (!tap) {
        tap = this.context.createMediaStreamDestination();
        taps.set(this.context, tap);
        // A silent source keeps the recorded track running between sounds.
        const hum = this.context.createConstantSource();
        hum.offset.value = 0;
        connect.call(hum, tap);
        hum.start();
        const chunks = [];
        const recorder = new MediaRecorder(tap.stream);
        recorder.ondataavailable = (e) => chunks.push(e.data);
        recorder.start();
        globalThis.tape = {
          startedAt: Date.now(),
          stop: () =>
            new Promise((done) => {
              recorder.onstop = async () => {
                const reader = new FileReader();
                reader.onload = () => done(reader.result.split(",")[1]);
                reader.readAsDataURL(new Blob(chunks));
              };
              recorder.stop();
            }),
        };
      }
      connect.call(this, tap);
    }
    return connect.call(this, target, ...rest);
  };
};

if (wanted("record")) {
  const server = await serve();
  const viewport = { width: 960, height: 600 };
  const context = await newContext(viewport, { recordVideo: { dir: out, size: viewport } });
  await context.addInitScript(tapSound);
  const videoFrom = Date.now();
  const page = await newPage(context, "record");
  await openRoom(page, server, "seed=clock-video&pace=700");
  await page.waitForTimeout(800);
  await page.click('[data-act="start"]');
  const t0 = Date.now();
  // Play for a while, then sit still: the ring runs down, ticks, and the computer takes over.
  while (Date.now() - t0 < 12000) {
    await page.waitForTimeout(900);
    await move(page);
  }
  await page.waitForSelector('[data-act="back"]', { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.click('[data-act="back"]');
  for (let i = 0; i < 6; i += 1) {
    await page.waitForTimeout(900);
    await move(page);
  }
  const tape = await page.evaluate(async () => ({ startedAt: globalThis.tape.startedAt, data: await globalThis.tape.stop() }));
  const video = page.video();
  await context.close();
  await video.saveAs(`${out}/video-only.webm`);
  await video.delete();
  writeFileSync(`${out}/audio-only.webm`, Buffer.from(tape.data, "base64"));
  const offset = ((tape.startedAt - videoFrom) / 1000).toFixed(3);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", `${out}/video-only.webm`, "-itsoffset", offset, "-i", `${out}/audio-only.webm`, "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", `${out}/recording-with-sound.mp4`]);
  rmSync(`${out}/video-only.webm`);
  rmSync(`${out}/audio-only.webm`);
  const probe = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "default=noprint_wrappers=1", `${out}/recording-with-sound.mp4`]).toString();
  const level = spawnSync("ffmpeg", ["-i", `${out}/recording-with-sound.mp4`, "-vn", "-af", "volumedetect", "-f", "null", "-"]).stderr.toString();
  console.log(probe.trim().replace(/\n/g, " "));
  console.log((level.match(/(mean|max)_volume:.*$/gm) ?? []).join(" | "));
  console.log(`audio offset in the video: ${offset} s`);
  server.close();
  console.log("PASS • recording with the page's audio mixed in");
}

// ── The sounds as files ──────────────────────────────────────────────────────
if (wanted("wav")) {
  const rate = 44100;
  for (const name of SOUND_NAMES) {
    const samples = soundSamples(name, rate);
    const wav = Buffer.alloc(44 + samples.length * 2);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(36 + samples.length * 2, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); // PCM
    wav.writeUInt16LE(1, 22); // mono
    wav.writeUInt32LE(rate, 24);
    wav.writeUInt32LE(rate * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(samples.length * 2, 40);
    samples.forEach((x, i) => wav.writeInt16LE(Math.round(x * 32767), 44 + i * 2));
    writeFileSync(`${out}/sound-${name}.wav`, wav);
  }
  console.log(`PASS • ${SOUND_NAMES.length} wav files`);
}

await browser.close();
assert.deepEqual(errors, [], "no page errors");
