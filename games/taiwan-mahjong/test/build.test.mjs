// The version a player sees: its form, its source, and that every way of serving the page has it.

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { VERSION, BUILD } from "../client/build.js";
import { nextDatecode, taipeiDate } from "../stamp.mjs";
import { createApp } from "../lan.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the version is package.json's and the datecode is a real date and a serial", () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(VERSION, JSON.parse(read("package.json")).version);
  assert.match(BUILD, /^\d{8}(0[1-9]|[1-9]\d)$/);
  const [y, m, d] = [BUILD.slice(0, 4), BUILD.slice(4, 6), BUILD.slice(6, 8)].map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  assert.deepEqual([date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()], [y, m, d]);
});

test("stamping: the Taipei date, 01 on a new day, one more on the same day", () => {
  assert.equal(taipeiDate(new Date("2026-12-23T16:00:00Z")), "20261224");
  assert.equal(taipeiDate(new Date("2026-12-23T15:59:59Z")), "20261223");
  assert.equal(nextDatecode(null, "20261224"), "2026122401");
  assert.equal(nextDatecode("2026122307", "20261224"), "2026122401");
  assert.equal(nextDatecode("2026122401", "20261224"), "2026122402");
  assert.throws(() => nextDatecode("2026122499", "20261224"));
});

test("the local server and the single file both carry it, and the game reads no date for it", async () => {
  const server = createApp();
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const res = await fetch(`http://127.0.0.1:${server.address().port}/build.js`);
  assert.equal(await res.text(), read("client/build.js"));
  server.closeAllConnections();
  server.close();
  execFileSync(process.execPath, [fileURLToPath(new URL("../offline.mjs", import.meta.url))]);
  const html = read("dist/mahjong-solo.html");
  assert.ok(html.includes(`const BUILD = "${BUILD}"`) && html.includes(`const VERSION = "${VERSION}"`));
  assert.doesNotMatch(read("client/build.js"), /Date/);
});
