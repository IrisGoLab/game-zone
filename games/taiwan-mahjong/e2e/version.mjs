// The version label, in headless browsers: on the screens before a hand, clear of every button,
// gone during a hand. All three ways the page is served: lan.mjs, the single offline file, and
// the client/ files by themselves (what the app package is made from).
//
//   node e2e/version.mjs      OUT=folder for screenshots (default e2e/out-version)

import { chromium } from "playwright";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createApp } from "../lan.mjs";
import { VERSION, BUILD } from "../client/build.js";

const root = new URL("../", import.meta.url);
const out = process.env.OUT ?? fileURLToPath(new URL("./out-version/", import.meta.url));
mkdirSync(out, { recursive: true });
const LABEL = `v${VERSION} (${BUILD})`;
const listen = (server) => new Promise((done) => server.listen(0, "127.0.0.1", () => done(`http://127.0.0.1:${server.address().port}`)));

const lan = createApp();
const lanUrl = await listen(lan);
const plain = createServer((req, res) => {
  const name = req.url.split("?")[0].slice(1) || "index.html";
  const file = new URL(`client/${name}`, root);
  if (!/^[\w.-]+$/.test(name) || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": name.endsWith(".js") ? "application/javascript" : name.endsWith(".css") ? "text/css" : "text/html; charset=utf-8" }).end(readFileSync(file));
});
const plainUrl = await listen(plain);
execFileSync(process.execPath, [fileURLToPath(new URL("offline.mjs", root))]);
const solo = new URL("dist/mahjong-solo.html", root).href;

const browser = await chromium.launch();
const errors = [];

/** The label is there, whole, readable, and on top of nothing. */
async function shown(page, what) {
  const label = page.locator(".build");
  assert.equal(await label.count(), 1, what);
  assert.equal(await label.innerText(), LABEL, what);
  const facts = await label.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = (o) => r.left < o.right && o.left < r.right && r.top < o.bottom && o.top < r.bottom;
    return {
      onScreen: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      size: parseFloat(getComputedStyle(el).fontSize),
      covers: [...document.querySelectorAll("button, input")].filter((e) => hit(e.getBoundingClientRect())).map((e) => e.textContent),
    };
  });
  assert.deepEqual([facts.onScreen, facts.covers], [true, []], `${what} ${JSON.stringify(facts)}`);
  assert.ok(facts.size >= 12, what);
}

for (const [width, height] of [[960, 600], [1440, 900]]) {
  for (const locale of ["zh-TW", "en-US"]) {
    const tag = `${width}x${height}-${locale}`;
    const context = await browser.newContext({ viewport: { width, height }, locale });
    const open = async (url) => {
      const page = await context.newPage();
      page.on("pageerror", (e) => errors.push(`${url}: ${e}`));
      await page.goto(url);
      await page.waitForSelector(".card");
      return page;
    };

    // lan.mjs: the opening screen, the waiting room, a guest's join screen; not during a hand.
    const host = await open(lanUrl);
    await shown(host, `home ${tag}`);
    await host.screenshot({ path: `${out}/home-${tag}.png` });
    await host.click('[data-act="create"]');
    await host.waitForSelector('[data-act="start"]');
    await shown(host, `lobby ${tag}`);
    await host.screenshot({ path: `${out}/lobby-${tag}.png` });
    const guest = await (await browser.newContext({ viewport: { width, height }, locale })).newPage();
    await guest.goto(host.url());
    await guest.waitForSelector('[data-act="join"]');
    await shown(guest, `join ${tag}`);
    await guest.context().close();
    await host.click('[data-act="start"]');
    await host.waitForSelector("#hand .hand-tile");
    assert.equal(await host.locator(".build").count(), 0, `during a hand ${tag}`);

    // The single offline file.
    const one = await open(solo);
    await one.waitForSelector('[data-act="seconds"]');
    await shown(one, `solo file ${tag}`);
    await one.screenshot({ path: `${out}/solo-home-${tag}.png` });
    await one.click('[data-act="create"]');
    await one.waitForSelector("#hand .hand-tile");
    assert.equal(await one.locator(".build").count(), 0, `solo, during a hand ${tag}`);

    // The client/ files alone.
    const files = await open(plainUrl);
    await shown(files, `client files ${tag}`);
    await context.close();
    console.log(`${tag}: "${LABEL}" on home, lobby, join, the single file and the client files; absent during a hand`);
  }
}

await browser.close();
for (const server of [lan, plain]) {
  server.closeAllConnections();
  server.close();
}
assert.deepEqual(errors, [], "no page errors");
console.log("PASS • the version label");
