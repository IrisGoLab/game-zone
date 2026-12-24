// The single-file solo game: build it, open it from disk in a headless browser with the
// network switched off, and play two hands against three AI seats by pressing the hinted move.
//
//   node e2e/solo.mjs

import { chromium } from "playwright";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const out = process.env.OUT ?? fileURLToPath(new URL("./out-solo/", import.meta.url));
mkdirSync(out, { recursive: true });
console.log(execFileSync(process.execPath, [fileURLToPath(new URL("offline.mjs", root))]).toString().trim());

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, locale: "zh-TW", offline: true });
const page = await context.newPage();
const errors = [];
const requests = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("request", (r) => requests.push(r.url()));
const file = new URL("dist/mahjong-solo.html", root).href;
await page.goto(`${file}?seed=solo-1&pace=0`);
await page.fill("#name", "阿明");
await page.click('[data-act="create"]');
await page.waitForSelector("#hand .hand-tile");
assert.equal(await page.locator("#hand .hand-tile").count(), 17, "you are the dealer and hold 17 tiles");

async function playHand() {
  let moves = 0;
  for (let i = 0; i < 3000; i += 1) {
    if (await page.locator("#result").count()) return moves;
    const hint = page.locator('[data-act="hint"]');
    try {
      if (await hint.count()) {
        await hint.click({ timeout: 1500 });
        const marked = page.locator(".hinted").first();
        await marked.waitFor({ timeout: 1500 });
        if ((await marked.getAttribute("data-act", { timeout: 1500 })) === "tile") {
          await marked.click({ timeout: 1500 });
          await page.locator(".hand-tile.selected").click({ timeout: 1500 });
        } else {
          await marked.click({ timeout: 1500 });
        }
        moves += 1;
        continue;
      }
    } catch {
      // the table moved on
    }
    await page.waitForTimeout(60);
  }
  throw new Error("the hand did not end");
}

const moves1 = await playHand();
const title = await page.locator("#result h1").innerText();
const total = await page.locator("#tai-total").innerText().catch(() => "流局");
console.log(`hand 1: ${moves1} moves by the player, ${title}, ${total}`);
await page.screenshot({ path: `${out}/solo-result.png`, fullPage: true });
await page.click('[data-act="start"]');
await page.waitForSelector("#result", { state: "detached" });
const moves2 = await playHand();
console.log(`hand 2: ${moves2} moves by the player, ${await page.locator("#result h1").innerText()}`);
await page.click('[data-act="rules"]').catch(() => {});

assert.deepEqual(errors, [], "no page errors");
assert.deepEqual(requests.filter((url) => !url.startsWith("file:")), [], "the page asked the network for nothing");
await browser.close();
console.log("PASS • the single file plays two hands with the network off");
