// Screenshots of a game in progress at four sizes, from the checkout named by ROOT
// (default: this one). Plays by the hinted move until every seat has discards, a meld has
// been called and it is the player's turn, then photographs the same position four times.
//
//   ROOT=/path/to/checkout OUT=docs/table-view/before PORT=8795 node e2e/table-shots.mjs

import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root = resolve(process.env.ROOT ?? fileURLToPath(new URL("../", import.meta.url)));
const out = resolve(process.env.OUT ?? "docs/table-view/shots");
const port = Number(process.env.PORT ?? 8795);
const seed = process.env.SEED ?? "table-1";
const minDiscards = Number(process.env.MIN ?? 6);
mkdirSync(out, { recursive: true });

const { createApp } = await import(pathToFileURL(`${root}/lan.mjs`).href);
const { createStore } = await import(pathToFileURL(`${root}/room.mjs`).href);
const server = createApp(createStore());
await new Promise((done) => server.listen(port, "127.0.0.1", done));

const SIZES = { "1440x900": [1440, 900], "1024x768": [1024, 768], "phone-portrait-390x844": [390, 844], "phone-landscape-844x390": [844, 390] };
const browser = await chromium.launch();
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-TW" });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${port}/?seed=${seed}&pace=0`);
  await page.fill("#name", "阿明");
  await page.click('[data-act="create"]');
  await page.waitForSelector('[data-act="start"]');
  if (process.env.FRIEND) {
    // A second person with a long name sits down and never comes back: the seat shows 離開中.
    const code = await page.evaluate(() => Object.keys(localStorage).find((k) => k.startsWith("mj:room:")).slice(8));
    await fetch(`http://127.0.0.1:${port}/room`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "join", code, name: "很長很長的朋友名字" }) });
    await page.waitForTimeout(8000);
  }
  await page.click('[data-act="start"]');
  await page.waitForSelector("#hand .hand-tile");

  // The room is asked directly for the counts, so this works for any markup.
  const counts = async () => {
    const token = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("mj:room:")).map((k) => [k.slice(8), localStorage.getItem(k)])[0]);
    const res = await fetch(`http://127.0.0.1:${port}/room`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "sync", code: token[0], token: token[1] }) });
    const v = await res.json();
    return v.game.players.map((p) => p.discards.length).concat([v.game.players.reduce((n, p) => n + p.melds.length, 0), v.game.players.reduce((n, p) => n + p.flowers.length, 0)]);
  };
  for (let i = 0; i < 2000; i += 1) {
    if (await page.locator("#result").count()) throw new Error("the hand ended before the position was reached");
    const c = await counts();
    const myTurn = (await page.locator("#hand .hand-tile:not([disabled])").count()) > 0;
    if (c.slice(0, 4).every((n) => n >= minDiscards) && c[4] >= 1 && myTurn) {
      // Still my turn after a moment: the screen was not showing an old position.
      await page.waitForTimeout(500);
      if (!(await page.locator("#result").count()) && (await page.locator("#hand .hand-tile:not([disabled])").count()) > 0) break;
      continue;
    }
    const hint = page.locator('[data-act="hint"]');
    try {
      if (await hint.count()) {
        await hint.click({ timeout: 1500 });
        const marked = page.locator(".hinted").first();
        await marked.waitFor({ timeout: 1500 });
        if ((await marked.getAttribute("data-act")) === "tile") {
          await marked.click({ timeout: 1500 });
          await page.locator(".hand-tile.selected").click({ timeout: 1500 });
        } else await marked.click({ timeout: 1500 });
        continue;
      }
    } catch {
      // the table moved on
    }
    await page.waitForTimeout(40);
  }
  console.log("position counts (discards x4, melds, flowers):", (await counts()).join(" "));
  for (const [name, [width, height]] of Object.entries(SIZES)) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
    const scroll = await page.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight }));
    console.log(name, "page", scroll.w, "x", scroll.h);
    const facts = await page.evaluate(() => {
      const box = (sel) => document.querySelector(sel)?.getBoundingClientRect();
      const pond = box("#pond");
      const me = box(".seat.me");
      const hand = [...document.querySelectorAll("#hand .hand-tile")].map((t) => t.getBoundingClientRect());
      const river = [...document.querySelectorAll(".river .tile")].map((t) => t.getBoundingClientRect());
      return {
        overflowX: document.documentElement.scrollWidth - innerWidth,
        pondAboveMySeat: pond.bottom <= me.top + 0.5,
        handTileHeight: Math.round(Math.min(...hand.map((r) => r.height))),
        handTileWidth: Math.round(Math.min(...hand.map((r) => r.width))),
        riverTileWidth: Math.round(Math.min(...river.map((r) => Math.min(r.width, r.height)))),
        pondTiles: river.length,
        fitsScreen: document.documentElement.scrollHeight <= innerHeight,
      };
    });
    console.log(name, JSON.stringify(facts));
    await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
  }
} finally {
  await browser.close();
  await new Promise((done) => server.close(done));
}
if (errors.length) console.log("page errors:", errors);
