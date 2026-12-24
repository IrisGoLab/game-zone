// End to end, in headless browsers, against a server this script starts on 127.0.0.1:
//
//   1. Invite: the host opens a room; two friends open the link and sit down. Steps and
//      seconds are measured for each friend.
//   2. One whole seeded hand: three people (each plays the hinted move by clicking) and one
//      AI seat. The result on screen is compared with a hand worked out on paper.
//   3. Drop and rejoin: a friend's tab closes mid-hand, the AI plays the seat, and opening
//      the same link gives the seat back.
//
//   node e2e/play.mjs            (PACE=ms for the AI seats, default 120; OUT=folder for logs)
//
// Writes e2e/out/run.json (measurements and the result), events-hand1.json (the raw event
// log of the hand) and screenshots.

import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createApp } from "../lan.mjs";
import { createStore } from "../room.mjs";
import { seededShuffle } from "../engine/rng.js";
import { formatTiles } from "../engine/tiles.js";

const out = process.env.OUT ?? new URL("./out/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const pace = Number(process.env.PACE ?? 120);
const store = createStore();
store.testShuffle = seededShuffle; // known hands for the checks; no server sets this
const server = createApp(store);
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const base = `http://127.0.0.1:${server.address().port}`;
const log = [];
const say = (line) => {
  log.push(`${new Date().toISOString()} ${line}`);
  console.log(line);
};
say(`server ${base} (127.0.0.1 only), AI pace ${pace} ms`);

const browser = await chromium.launch();
const pageErrors = [];
async function person(name, viewport, video = false) {
  const context = await browser.newContext({ viewport, locale: "zh-TW", ...(video ? { recordVideo: { dir: out, size: viewport } } : {}) });
  const open = async () => {
    const page = await context.newPage();
    page.on("pageerror", (e) => pageErrors.push(`${name}: ${e}`));
    page.on("console", (m) => m.type() === "error" && pageErrors.push(`${name}: ${m.text()}`));
    return page;
  };
  return { name, context, open, page: await open() };
}

/** Plays the hinted move, the way a person would: press 提示, then the marked tile or button. */
async function move(p) {
  const page = p.page;
  if (await page.locator("#result").count()) return "over";
  try {
    const hint = page.locator('[data-act="hint"]');
    if (!(await hint.count())) return "wait";
    await hint.click({ timeout: 1500 });
    const marked = page.locator(".hinted").first();
    await marked.waitFor({ timeout: 1500 });
    if ((await marked.getAttribute("data-act", { timeout: 1500 })) === "tile") {
      await marked.click({ timeout: 1500 });
      await page.locator(".hand-tile.selected").click({ timeout: 1500 });
    } else {
      await marked.click({ timeout: 1500 });
    }
    p.moves = (p.moves ?? 0) + 1;
    return "moved";
  } catch {
    return "wait"; // the table moved on (someone else took the tile first)
  }
}

async function playUntil(people, done) {
  for (let i = 0; i < 3000; i += 1) {
    if (await done()) return;
    const states = [];
    for (const p of people) states.push(await move(p));
    if (states.includes("over")) return;
    if (!states.includes("moved")) await people[0].page.waitForTimeout(80);
  }
  throw new Error("the hand did not end");
}

const run = { base, pace, invite: [], hand1: null, drop: null };

// ── 1. Invite ────────────────────────────────────────────────────────────────
const host = await person("房主阿明", { width: 1180, height: 820 }, true);
await host.page.goto(`${base}/?seed=e2e-4&pace=${pace}`);
await host.page.fill("#name", "阿明");
const openedAt = Date.now();
await host.page.click('[data-act="create"]');
await host.page.waitForSelector("#link");
const link = await host.page.inputValue("#link");
const code = new URL(link).searchParams.get("room");
run.hostOpenMs = Date.now() - openedAt;
say(`host: 1 click (開房間) -> room open with its link shown, ${run.hostOpenMs} ms`);
await host.page.screenshot({ path: `${out}/01-host-lobby.png` });

async function joinByLink(p, typedName) {
  const t0 = Date.now();
  await p.page.goto(link);
  await p.page.waitForSelector('[data-act="join"]');
  const shownAt = Date.now();
  let actions = 1; // the tap on 入座
  if (typedName) {
    await p.page.fill("#name", typedName);
    actions += 1;
  }
  await p.page.click('[data-act="join"]');
  await p.page.waitForSelector(".seats .tag.you");
  const seatedAt = Date.now();
  const entry = { who: p.name, screens: 2, actionsAfterOpeningLink: actions, typedName: Boolean(typedName), linkToJoinScreenMs: shownAt - t0, joinScreenToSeatedMs: seatedAt - shownAt, linkToSeatedMs: seatedAt - t0, hostOpenToSeatedMs: seatedAt - openedAt };
  run.invite.push(entry);
  say(`${p.name}: opened the link -> join screen ${entry.linkToJoinScreenMs} ms -> seated ${entry.linkToSeatedMs} ms (${actions} action${actions > 1 ? "s" : ""} after opening the link)`);
}
const friend = await person("朋友小華", { width: 390, height: 780 });
const second = await person("朋友阿珍", { width: 820, height: 900 });
await joinByLink(friend, "小華");
await friend.page.screenshot({ path: `${out}/02-friend-seated-phone.png` });
await joinByLink(second, null); // no name typed: one tap
await host.page.waitForFunction(() => document.querySelectorAll(".seats .tag").length === 2); // one 你, one 電腦
assert.deepEqual(await host.page.locator(".seats li").allInnerTexts().then((rows) => rows.map((r) => r.replace(/\s+/g, " ").trim())), ["東 阿明你", "南 小華", "西 玩家3", "北 電腦丁電腦"]);
say("host sees: 東 阿明 · 南 小華 · 西 玩家3 · 北 電腦丁 (AI)");

// ── 2. One whole hand ────────────────────────────────────────────────────────
const people = [host, friend, second];
await host.page.click('[data-act="start"]');
for (const p of people) await p.page.waitForSelector("#hand .hand-tile");
assert.equal(await host.page.locator("#hand .hand-tile").count(), 17, "the dealer holds 17 tiles");
assert.equal(await friend.page.locator("#hand .hand-tile").count(), 16);
let shots = 0;
const handStarted = Date.now();
await playUntil(people, async () => {
  if (shots === 0 && Date.now() - handStarted > 4000) {
    shots = 1;
    await host.page.screenshot({ path: `${out}/03-table-host.png` });
    await friend.page.screenshot({ path: `${out}/04-table-friend-phone.png` });
  }
  return false;
});
for (const p of people) await p.page.waitForSelector("#result");
await host.page.screenshot({ path: `${out}/05-result-host.png`, fullPage: true });
await friend.page.screenshot({ path: `${out}/06-result-friend-phone.png`, fullPage: true });

const room = store.rooms.get(code);
const game = room.game;
const result = game.result;
writeFileSync(`${out}/events-hand1.json`, JSON.stringify({ seed: `${room.seed}/1`, dealer: game.dealer, events: game.events, result, hands: game.hands, melds: game.melds, flowers: game.flowers }, null, 1));
const shown = {
  title: await host.page.locator("#result h1").innerText(),
  rows: await host.page.locator("#result .tai tbody tr").allInnerTexts().then((rows) => rows.map((r) => r.replace(/\s+/g, " ").trim())).catch(() => []),
  total: await host.page.locator("#tai-total").innerText().catch(() => null),
};
run.hand1 = {
  seconds: Math.round((Date.now() - handStarted) / 1000),
  movesByPeople: Object.fromEntries(people.map((p) => [p.name, p.moves ?? 0])),
  discards: game.discards.flat().length,
  result: result.type === "win" ? { winner: result.winner, from: result.from, selfDraw: result.selfDraw, winTile: formatTiles([result.winTile]), concealed: formatTiles(result.concealed), melds: game.melds[result.winner].map((m) => `${m.type}:${formatTiles([m.kind])}`), flowers: formatTiles(game.flowers[result.winner]), tai: result.score.total, items: result.score.items.map((i) => `${i.zh} ${i.tai}`) } : { draw: true },
  shown,
};
say(`hand 1 ended after ${run.hand1.seconds} s and ${run.hand1.discards} discards: ${JSON.stringify(run.hand1.result)}`);
say(`on screen: ${shown.title} | ${shown.rows.join(" ; ")} | 合計 ${shown.total}`);
// The other pages show the same result.
for (const p of [friend, second]) assert.equal(await p.page.locator("#tai-total").innerText().catch(() => null), shown.total);

// The hand this seed plays, checked on paper (docs/tai-cases.md, "e2e-4"). EXPECTED is filled
// in from that working; if the rule-based player changes it has to be worked out again.
const EXPECTED = JSON.parse(process.env.EXPECTED ?? "null") ?? (await import("./expected.mjs")).default;
if (EXPECTED) {
  assert.deepEqual({ winner: result.winner, from: result.from, selfDraw: result.selfDraw, winTile: run.hand1.result.winTile, tai: result.score.total, items: result.score.items.map((i) => i.id).sort() }, EXPECTED.result);
  assert.equal(shown.total, `${EXPECTED.result.tai} 台`);
  say(`matches the hand worked out on paper: ${EXPECTED.result.tai} tai`);
}

// ── 3. Drop and rejoin ───────────────────────────────────────────────────────
await host.page.click('[data-act="start"]');
for (const p of people) await p.page.waitForSelector("#result", { state: "detached" }); // every page has left hand 1's result
for (const p of people) await p.page.waitForSelector("#hand .hand-tile");
await playUntil(people, async () => room.game.discards.flat().length >= 8);
assert.equal(room.phase, "playing");
const seat = 1; // 小華
const before = room.game.discards[seat].length;
const droppedAt = Date.now();
await friend.page.close(); // the tab is closed
await host.page.waitForSelector(`.seat[data-seat="${seat}"] .tag.away`, { timeout: 15000 });
const noticedMs = Date.now() - droppedAt;
await host.page.screenshot({ path: `${out}/07-friend-away-ai-plays.png` });
await playUntil([host, second], async () => room.phase !== "playing" || room.game.discards[seat].length >= before + 2);
const playedByAi = room.game.discards[seat].length - before;
assert.ok(room.phase !== "playing" || playedByAi >= 2, "the AI played the closed tab's seat");
say(`drop: 小華's tab closed -> marked away after ${noticedMs} ms, the AI played ${playedByAi} of the seat's turns, the hand went on`);

const backAt = Date.now();
friend.page = await friend.open();
await friend.page.goto(link); // the same link, same browser
await friend.page.waitForSelector(room.phase === "playing" ? "#hand .hand-tile" : "#result");
const backMs = Date.now() - backAt;
await host.page.waitForFunction((s) => !document.querySelector(`.seat[data-seat="${s}"] .tag.away`), seat);
assert.equal(room.seats[seat].away, false);
assert.equal(room.seats[seat].name, "小華");
assert.equal(await friend.page.locator(".seat.me .tag.you").count(), 1);
await friend.page.screenshot({ path: `${out}/08-friend-back.png`, fullPage: true });
say(`rejoin: the same link gave seat ${seat} (小華) back in ${backMs} ms with no click`);
run.drop = { noticedMs, playedByAi, backMs, clicksToRejoin: 0 };

await playUntil(people, async () => room.phase !== "playing");
say(`hand 2 ended: ${room.game.result.type === "win" ? `seat ${room.game.result.winner}, ${room.game.result.score.total} tai` : "draw"}`);

assert.deepEqual(pageErrors, [], "no page errors");
run.pageErrors = pageErrors;
writeFileSync(`${out}/run.json`, JSON.stringify(run, null, 1));
writeFileSync(`${out}/run.log`, log.join("\n") + "\n");
const video = host.page.video();
await host.context.close();
await video.saveAs(`${out}/host-recording.webm`); // the host's screen for the whole run
await video.delete();
await browser.close();
server.close();
say("PASS • invite, one whole hand, drop and rejoin");
writeFileSync(`${out}/run.log`, log.join("\n") + "\n");
