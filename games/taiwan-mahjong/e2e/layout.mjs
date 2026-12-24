// The table at its most crowded, in a 960x600 and a 1440x900 window: the hand, the buttons,
// the hint and the ring must be on screen without scrolling, and nothing on top of anything.
// The positions are dealt straight into the room; the page is the real one.
//
//   node e2e/layout.mjs      OUT=folder for screenshots and layout.json (default e2e/out-layout)

import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createApp } from "../lan.mjs";
import { createStore } from "../room.mjs";
import { createGame, applyAction } from "../engine/game.js";
import { parseTiles } from "../engine/tiles.js";

const out = process.env.OUT ?? new URL("./out-layout/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const T = (text) => parseTiles(text);
const one = (text) => T(text)[0];
const FLOWER = 34; // the first of the eight flower kinds
const flowers = (from, n) => Array.from({ length: n }, (_, i) => FLOWER + from + i);
const pong = (kind) => ({ type: "pong", kind: one(kind), from: 0, called: one(kind) });
const chow = (kind) => ({ type: "chow", kind: one(kind), from: 3, called: one(kind) });
const kong = (kind) => ({ type: "kong", kind: one(kind), from: 0, called: one(kind) });
/** `n` discards for each seat, a mix of tiles. */
const rivers = (game, n) => {
  game.discards = [0, 1, 2, 3].map((seat) => Array.from({ length: n }, (_, i) => ({ kind: (seat * 7 + i * 5) % 34, seq: i * 4 + seat + 1 })));
};

const ANY = "147m 258m 369m 147p 258s E";
const SEVENTEEN = "123m 456m 789m 123p 456p E S";
/** A position: the four hands, then whatever is changed on the dealt game. */
const SCENES = {
  // My turn as dealer with all 17 tiles; every river full.
  "seventeen-tiles": () => {
    const game = createGame({ hands: [T(SEVENTEEN), T(ANY), T(ANY), T(ANY)], wall: new Array(30).fill(one("B")) });
    game.flowers = [flowers(0, 2), flowers(2, 2), flowers(4, 2), flowers(6, 2)];
    rivers(game, 18);
    return game;
  },
  // Three sets and flowers everywhere; the other players are away (the longest tags).
  "melds-and-flowers": () => {
    const short = "147m 147p E";
    const game = createGame({ hands: [T("147m 258s E S W"), T(short), T(short), T(short)], wall: new Array(30).fill(one("B")) });
    game.melds = [
      [pong("E"), chow("1s"), kong("9p")],
      [kong("1m"), kong("2m"), kong("3m")],
      [pong("4m"), chow("5s"), kong("B")],
      [kong("5m"), kong("6m"), kong("7m")],
    ];
    game.flowers = [flowers(0, 4), flowers(4, 2), flowers(6, 2), flowers(0, 4)];
    rivers(game, 16);
    return game;
  },
  // The player on the left throws 5筒: three chows, 碰, 槓, 胡 and 過 at once.
  "all-claims": () => {
    const game = createGame({ hands: [T("123m 456m 789m 34p 555p 67p"), T(ANY), T(ANY), T(`${ANY} 5p`)], wall: new Array(30).fill(one("B")) });
    game.turn = 3;
    applyAction(game, 3, { type: "discard", kind: one("5p") });
    game.flowers = [flowers(0, 3), flowers(3, 1), flowers(4, 2), flowers(6, 2)];
    const last = game.discards[3].at(-1);
    rivers(game, 17);
    game.discards[3].push(last);
    return game;
  },
};

const store = createStore();
const app = createApp(store);
await new Promise((done) => app.listen(0, "127.0.0.1", done));
const base = `http://127.0.0.1:${app.address().port}`;
const browser = await chromium.launch();
const errors = [];
const report = [];
const failures = [];

/** Everything that is off screen, spills out of its box, or sits on something else. */
function problems(page) {
  return page.evaluate(() => {
    const out = [];
    const all = (s, root = document) => [...root.querySelectorAll(s)];
    const box = (el) => el.getBoundingClientRect();
    const overlap = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    const within = (r, o) => r.left >= o.left - 0.5 && r.top >= o.top - 0.5 && r.right <= o.right + 0.5 && r.bottom <= o.bottom + 0.5;
    const screen = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    if (document.documentElement.scrollHeight > innerHeight) out.push(`page scrolls: ${document.documentElement.scrollHeight} > ${innerHeight}`);
    if (document.documentElement.scrollWidth > innerWidth) out.push("page scrolls sideways");
    for (const el of all(".bar button, .felt .tile, .felt button, .felt .hint, .felt [data-clock], .felt .status, .felt .who, .felt .tag, .felt .info")) {
      if (!el.checkVisibility()) continue;
      const r = box(el);
      const name = `${el.className || el.tagName} "${(el.textContent || el.title || el.getAttribute("aria-label") || "").trim().slice(0, 14)}"`;
      if (!within(r, screen)) out.push(`off screen: ${name} ${Math.round(r.bottom)}`);
      const home = el.closest(".seat, .pond");
      if (home && !within(r, box(home))) out.push(`outside its ${home.className}: ${name}`);
    }
    const apart = (list, what) => {
      for (let i = 0; i < list.length; i += 1) for (let j = i + 1; j < list.length; j += 1) if (overlap(box(list[i]), box(list[j]))) out.push(`${what}: ${list[i].className} / ${list[j].className}`);
    };
    apart(all(".felt > .seat, .felt > .pond"), "areas overlap");
    apart([...all(".river .tile"), ...all(".info > *")], "pond overlap");
    apart([...all("#hand .hand-tile"), ...all(".actions button"), ...all(".seat.me .hint"), ...all(".seat.me header"), ...all(".status")], "my area overlap");
    for (const side of all(".opp")) apart([...all("header > *", side), ...all(".tile", side)].filter((e) => e.checkVisibility()), "opponent overlap");
    return [...new Set(out)];
  });
}
const bounds = (page) =>
  page.evaluate(() => {
    const of = (s) => {
      const list = [...document.querySelectorAll(s)].map((e) => e.getBoundingClientRect());
      return list.length ? { count: list.length, left: Math.round(Math.min(...list.map((r) => r.left))), top: Math.round(Math.min(...list.map((r) => r.top))), right: Math.round(Math.max(...list.map((r) => r.right))), bottom: Math.round(Math.max(...list.map((r) => r.bottom))) } : null;
    };
    return { window: `${innerWidth}x${innerHeight}`, pageHeight: document.documentElement.scrollHeight, hand: of("#hand .hand-tile"), buttons: of(".actions button"), hint: of(".seat.me .hint"), ring: of(".seat.me [data-clock]"), discardsPerSeat: [...document.querySelectorAll(".river")].map((r) => r.children.length) };
  });

async function check(page, name, size) {
  const found = await problems(page);
  const facts = await bounds(page);
  await page.screenshot({ path: `${out}/${name}-${size}.png` });
  report.push({ shot: `${name}-${size}.png`, ...facts, problems: found });
  if (found.length) failures.push(`${name} ${size}: ${found.slice(0, 8).join("; ")}`);
  return facts;
}

// The two sizes asked for, and with SIZES=960x760,1280x800 any others.
const SIZES = (process.env.SIZES ?? "960x600,1440x900").split(",").map((s) => s.split("x").map(Number));
for (const viewport of SIZES.map(([width, height]) => ({ width, height }))) {
  const size = `${viewport.width}x${viewport.height}`;
  const context = await browser.newContext({ viewport, locale: "zh-TW" });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${base}/?pace=3000`);
  await page.fill("#name", "阿明很長的名字");
  await page.click('[data-act="create"]');
  await page.click('[data-act="start"]');
  await page.waitForSelector("#hand .hand-tile");
  const room = store.rooms.get(new URL(page.url()).searchParams.get("room"));
  const put = async (game, seats = () => {}) => {
    room.game = game;
    room.phase = "playing";
    room.clock = null;
    room.nextAiAt = Date.now() + 3_600_000; // the computer seats hold still for the picture
    seats(room.seats);
    room.version += 1;
    await page.waitForTimeout(1500);
  };
  const away = (seats) => {
    for (const i of [1, 2, 3]) seats[i] = { ...seats[i], kind: "human", name: `朋友${i}的長名字`, token: `${i}`.repeat(32), away: true, seen: 0, left: true };
  };
  const computer = (seats) => {
    for (const i of [1, 2, 3]) seats[i] = { kind: "ai", name: `電腦${"乙丙丁"[i - 1]}`, token: null, seen: 0, away: false, strikes: 0, auto: false };
  };

  for (const [name, deal] of Object.entries(SCENES)) {
    await put(deal(), name === "melds-and-flowers" ? away : computer);
    await page.click('[data-act="hint"]'); // the hint's text is on screen too
    await page.waitForSelector(".seat.me .hint");
    const facts = await check(page, name, size);
    assert.ok(facts.ring, `${name} ${size}: the ring is there`);
    if (name === "seventeen-tiles") {
      assert.equal(facts.hand.count, 17);
      // With a tile picked there is also the 打出 button.
      await page.locator("#hand .hand-tile").nth(3).click();
      await page.waitForSelector(".opt-throw");
      await check(page, "seventeen-picked", size);
    }
    if (name === "all-claims") {
      assert.deepEqual(await page.locator(".actions [data-type]").evaluateAll((els) => els.map((e) => e.dataset.type).sort()), ["chow", "chow", "chow", "kong", "pass", "pong", "win"]);
    }
  }

  // Handed to the computer: 我回來了 sits in one's own area, clear of the middle of the table.
  await put(SCENES["melds-and-flowers"](), (seats) => {
    computer(seats);
    seats[0].auto = true;
    seats[0].strikes = 2;
  });
  await page.waitForSelector('.seat.me .actions [data-act="back"]');
  await check(page, "back-button", size);
  const back = await page.locator('[data-act="back"]').boundingBox();
  const pond = await page.locator("#pond").boundingBox();
  assert.ok(back.width >= 200 && back.height >= 44, `large enough: ${JSON.stringify(back)}`);
  assert.ok(back.y >= pond.y + pond.height, "below the middle of the table");
  await page.click('[data-act="back"]');
  await page.waitForSelector('[data-act="back"]', { state: "detached" });
  assert.equal(room.seats[0].auto, false);

  // The result: the setting and 下一局 are whole, with the page as it first appears.
  const over = SCENES["seventeen-tiles"]();
  over.hands[0] = T("123m 456m 789m 123p 456p E E");
  applyAction(over, 0, { type: "win" });
  await put(over);
  room.phase = "over";
  room.next = { dealer: 0, dealerStreak: 1, roundWind: 0 };
  room.version += 1;
  await page.waitForSelector("#result");
  await page.waitForTimeout(300);
  for (const at of ["top", "bottom"]) {
    if (at === "bottom") await page.locator(".overlay").evaluate((el) => (el.scrollTop = el.scrollHeight));
    const boxes = await page.locator('#result [data-act="seconds"], #result [data-act="start"]').evaluateAll((els) => els.map((e) => [e.textContent, Math.round(e.getBoundingClientRect().top), Math.round(e.getBoundingClientRect().bottom), e.contains(document.elementFromPoint(e.getBoundingClientRect().x + 4, e.getBoundingClientRect().bottom - 4))]));
    assert.equal(boxes.length, 5);
    if (viewport.height === 600 || at === "bottom") {
      for (const [label, top, bottom, clear] of boxes) assert.ok(top >= 0 && bottom <= viewport.height && clear, `${label} ${size} ${at}: ${top}-${bottom} ${clear}`);
    }
    report.push({ shot: `result-${at}-${size}.png`, buttons: boxes });
    await page.screenshot({ path: `${out}/result-${at}-${size}.png` });
  }
  await context.close();
}

await browser.close();
app.close();
app.closeAllConnections();
writeFileSync(`${out}/layout.json`, JSON.stringify(report, null, 1));
for (const r of report) console.log(JSON.stringify(r));
assert.deepEqual(errors, [], "no page errors");
assert.deepEqual(failures, [], failures.join("\n"));
console.log(`PASS • everything on screen and nothing overlapping, at ${SIZES.map((s) => s.join("x")).join(" and ")}`);
