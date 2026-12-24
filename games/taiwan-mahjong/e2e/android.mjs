// One more player from an Android emulator's Chrome.
//
// The server stays on 127.0.0.1. The emulator reaches the Mac's loopback as 10.0.2.2, so the
// phone's link is http://10.0.2.2:<port>/?room=CODE. The host is a headless browser on the
// Mac, the other two seats are AI.
//
//   source <android toolchain>/env.sh      (adb on PATH, an emulator already booted)
//   SERIAL=emulator-5596 node e2e/android.mjs
//
// Chrome on the device is driven over its DevTools socket (Playwright's Android support);
// the link is opened with a VIEW intent, the way a tapped link in a message opens it.

import { _android as android, chromium } from "playwright";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createApp } from "../lan.mjs";
import { createStore } from "../room.mjs";
import { seededShuffle } from "../engine/rng.js";

const out = process.env.OUT ?? new URL("./out-android/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const serial = process.env.SERIAL ?? "emulator-5596";
const port = Number(process.env.PORT ?? 8791);
const pace = Number(process.env.PACE ?? 400);
const log = [];
const say = (line) => {
  log.push(`${new Date().toISOString()} ${line}`);
  console.log(line);
  writeFileSync(`${out}/run.log`, log.join("\n") + "\n");
};
const adb = (...args) => execFileSync("adb", ["-s", serial, ...args], { maxBuffer: 64 << 20 });
const screencap = (name) => writeFileSync(`${out}/${name}.png`, adb("exec-out", "screencap", "-p"));

const store = createStore();
store.testShuffle = seededShuffle; // known hands for the checks; no server sets this
const server = createApp(store);
await new Promise((done) => server.listen(port, "127.0.0.1", done));
say(`server http://127.0.0.1:${port} (127.0.0.1 only); the emulator sees it as http://10.0.2.2:${port}`);

async function move(p) {
  const page = p.page;
  if (await page.locator("#result").count()) return "over";
  try {
    const hint = page.locator('[data-act="hint"]');
    if (!(await hint.count())) return "wait";
    await hint.click({ timeout: 3000 });
    const marked = page.locator(".hinted").first();
    await marked.waitFor({ timeout: 3000 });
    if ((await marked.getAttribute("data-act", { timeout: 3000 })) === "tile") {
      await marked.click({ timeout: 3000 });
      await page.locator(".hand-tile.selected").click({ timeout: 3000 });
    } else {
      await marked.click({ timeout: 3000 });
    }
    p.moves = (p.moves ?? 0) + 1;
    return "moved";
  } catch {
    return "wait";
  }
}
async function playUntil(people, done) {
  for (let i = 0; i < 4000; i += 1) {
    if (await done()) return;
    const states = [];
    for (const p of people) states.push(await move(p));
    if (states.includes("over")) return;
    if (!states.includes("moved")) await people[0].page.waitForTimeout(100);
  }
  throw new Error("the hand did not end");
}

const run = { serial, port, pace };
const desktop = await chromium.launch();
const host = { name: "房主阿明", page: await (await desktop.newContext({ viewport: { width: 1180, height: 820 }, locale: "zh-TW" })).newPage() };
await host.page.goto(`http://127.0.0.1:${port}/?seed=android-1&pace=${pace}`);
await host.page.fill("#name", "阿明");
await host.page.click('[data-act="create"]');
await host.page.waitForSelector("#link");
const code = new URL(await host.page.inputValue("#link")).searchParams.get("room");
const phoneLink = `http://10.0.2.2:${port}/?room=${code}`;
const room = store.rooms.get(code);

const [device] = (await android.devices()).filter((d) => d.serial() === serial);
assert.ok(device, `no adb device ${serial}`);
run.device = { model: device.model(), android: adb("shell", "getprop", "ro.build.version.release").toString().trim(), chrome: adb("shell", "dumpsys", "package", "com.android.chrome").toString().match(/versionName=(\S+)/)?.[1] ?? null };
say(`device ${serial}: ${run.device.model}, Android ${run.device.android}, Chrome ${run.device.chrome}`);

const coldAt = Date.now();
let context = await device.launchBrowser();
run.chromeColdStartMs = Date.now() - coldAt;
say(`Chrome started on the device in ${run.chromeColdStartMs} ms (first run, not part of the join time)`);

async function openByIntent(link) {
  const known = new Set(context.pages());
  const t0 = Date.now();
  adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", link, "com.android.chrome");
  for (let i = 0; i < 300; i += 1) {
    const page = context.pages().find((p) => p.url().startsWith(`http://10.0.2.2:${port}`) && (!known.has(p) || p.url().includes(code)));
    if (page) return { page, t0 };
    await host.page.waitForTimeout(100);
  }
  throw new Error("the link did not open in Chrome");
}

const { page, t0 } = await openByIntent(phoneLink);
const phone = { name: "手機小美", page };
await page.waitForSelector('[data-act="join"]', { timeout: 60000 });
const shownAt = Date.now();
screencap("01-phone-join-screen");
await page.fill("#name", "小美");
await page.click('[data-act="join"]');
await page.waitForSelector(".seats .tag.you", { timeout: 60000 });
const seatedAt = Date.now();
run.join = { linkToJoinScreenMs: shownAt - t0, joinScreenToSeatedMs: seatedAt - shownAt, linkToSeatedMs: seatedAt - t0, actionsAfterOpeningLink: 2, note: "joinScreenToSeated includes one adb screenshot" };
say(`phone: link opened -> join screen ${run.join.linkToJoinScreenMs} ms -> seated ${run.join.linkToSeatedMs} ms (2 actions: type a name, tap 入座)`);
assert.equal(room.seats[1].name, "小美");
assert.equal(room.seats[1].kind, "human");
screencap("02-phone-seated");

await host.page.click('[data-act="start"]');
await page.waitForSelector("#hand .hand-tile", { timeout: 60000 });
assert.equal(await page.locator("#hand .hand-tile").count(), 16);
const handStarted = Date.now();
let shot = false;
await playUntil([host, phone], async () => {
  if (!shot && (phone.moves ?? 0) >= 2) {
    shot = true;
    screencap("03-phone-table");
  }
  return false;
});
await page.waitForSelector("#result", { timeout: 60000 });
screencap("04-phone-result");
const result = room.game.result;
run.hand1 = { seconds: Math.round((Date.now() - handStarted) / 1000), movesOnPhone: phone.moves ?? 0, discards: room.game.discards.flat().length, result: result.type === "win" ? { winner: result.winner, from: result.from, tai: result.score.total, items: result.score.items.map((i) => `${i.zh} ${i.tai}`) } : { draw: true } };
say(`hand 1 ended after ${run.hand1.seconds} s, ${run.hand1.discards} discards, ${run.hand1.movesOnPhone} moves made on the phone: ${JSON.stringify(run.hand1.result)}`);
if (result.type === "win") assert.equal(await page.locator("#tai-total").innerText(), `${result.score.total} 台`);

// Drop and rejoin on the phone: Chrome is killed mid-hand, then the same link is opened again.
await host.page.click('[data-act="start"]');
for (const p of [host, phone]) await p.page.waitForSelector("#result", { state: "detached", timeout: 60000 }); // both have left hand 1's result
await page.waitForSelector("#hand .hand-tile", { timeout: 60000 });
await playUntil([host, phone], async () => room.game.discards.flat().length >= 6);
const before = room.game.discards[1].length;
const killedAt = Date.now();
adb("shell", "am", "force-stop", "com.android.chrome");
await host.page.waitForSelector('.seat[data-seat="1"] .tag.away', { timeout: 30000 });
run.drop = { noticedMs: Date.now() - killedAt };
await playUntil([host], async () => room.phase !== "playing" || room.game.discards[1].length >= before + 1);
run.drop.playedByAi = room.game.discards[1].length - before;
say(`drop: Chrome killed on the phone -> marked away after ${run.drop.noticedMs} ms, the AI played ${run.drop.playedByAi} of the seat's turns`);

const backAt = Date.now();
context = await device.launchBrowser();
const again = await openByIntent(phoneLink);
phone.page = again.page;
await phone.page.waitForSelector(room.phase === "playing" ? "#hand .hand-tile" : "#result", { timeout: 60000 });
run.drop.backMs = Date.now() - backAt;
await host.page.waitForFunction(() => !document.querySelector('.seat[data-seat="1"] .tag.away'));
assert.equal(room.seats[1].name, "小美");
assert.equal(room.seats[1].away, false);
await phone.page.bringToFront();
await phone.page.waitForTimeout(2500); // let the device paint before the screen is captured
screencap("05-phone-back");
say(`rejoin: Chrome reopened on the same link took the seat back in ${run.drop.backMs} ms (includes Chrome's restart), no tap`);

writeFileSync(`${out}/run.json`, JSON.stringify(run, null, 1));
await context.close().catch(() => {});
await device.close();
await desktop.close();
server.close();
say("PASS • Android emulator Chrome joined by link, played a hand, dropped and came back");
