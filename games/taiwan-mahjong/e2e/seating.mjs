// The morning test in miniature, in headless browsers, against `node lan.mjs` on 127.0.0.1:
// a desktop page opens a room and copies the link; a phone-sized page with a phone's user
// agent opens it, types a name and sits down; a hand starts; the phone's tab closes and
// comes back. Then the server gets Ctrl+C and its summary is checked.
//
//   node e2e/seating.mjs        (OUT=folder for the log and the summary, default e2e/out-seating)

import { chromium, devices } from "playwright";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const out = process.env.OUT ?? new URL("./out-seating/", import.meta.url).pathname;
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const port = await new Promise((done) => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const found = probe.address().port;
    probe.close(() => done(found));
  });
});
const server = spawn(process.execPath, [fileURLToPath(new URL("../lan.mjs", import.meta.url))], { env: { ...process.env, PORT: String(port), LOG_DIR: out }, stdio: ["ignore", "pipe", "inherit"] });
let printed = "";
server.stdout.on("data", (chunk) => (printed += chunk));
const exited = new Promise((done) => server.on("exit", (code) => done(code)));
for (let i = 0; i < 600 && !printed.includes("Stop with Ctrl+C."); i += 1) await new Promise((r) => setTimeout(r, 100));
assert.match(printed, /Listening on 127\.0\.0\.1/);
const base = `http://127.0.0.1:${port}`;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
try {
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "zh-TW" });
  const host = await desk.newPage();
  await host.goto(`${base}/?pace=200`);
  await host.fill("#name", "房主");
  await host.click('[data-act="create"]');
  await host.waitForSelector("#link");
  const link = await host.inputValue("#link");
  await pause(1200);
  await host.click('[data-act="copy"]');

  await pause(1500); // the link travels to the phone
  const phone = await browser.newContext({ ...devices["iPhone 14"], locale: "zh-TW" });
  let guest = await phone.newPage();
  await guest.goto(link);
  await guest.waitForSelector('[data-act="join"]');
  await pause(800);
  await guest.locator("#name").pressSequentially("手機");
  await pause(400);
  await guest.click('[data-act="join"]');
  await guest.waitForSelector(".seats .tag.you");

  await host.click('[data-act="start"]');
  await host.waitForSelector("#hand .hand-tile");
  // The host is East and moves first: press the hint, then the marked tile twice.
  await pause(700);
  await host.click('[data-act="hint"]');
  const marked = host.locator(".hinted").first();
  if ((await marked.getAttribute("data-act")) === "tile") {
    await marked.click();
    await host.locator(".hand-tile.selected").first().click();
  } else await marked.click();

  await pause(500);
  await guest.close(); // the tab is closed
  await host.waitForSelector('.seat[data-seat="1"] .tag.away', { timeout: 15000 });
  await pause(1500);
  guest = await phone.newPage();
  await guest.goto(link); // the same link in the same browser
  await guest.waitForSelector("#hand .hand-tile, #result");
  await host.waitForFunction(() => !document.querySelector('.seat[data-seat="1"] .tag.away'));
  await pause(300);
} finally {
  await browser.close();
  server.kill("SIGINT");
}
assert.equal(await exited, 0, "Ctrl+C stops the server cleanly");

const text = printed.slice(printed.indexOf("stopping"));
console.log(printed.replace(/^Room [A-Z0-9]{6}$/m, "Room ······").trimEnd());
const logFile = readdirSync(out).find((f) => f.endsWith(".jsonl"));
const entries = readFileSync(`${out}/${logFile}`, "utf8").trim().split("\n").map((line) => JSON.parse(line));
const steps = entries.map((e) => `${e.seat ?? "-"} ${e.event} ${e.device ?? ""}`.trim());
for (const step of ["0 room_opened desktop", "0 invite_shown desktop", "0 link_copied desktop", "- join_page_loaded phone", "- name_started phone", "1 seated phone", "0 hand_started desktop", "0 first_move desktop", "1 left", "1 rejoined phone"]) {
  assert.ok(steps.includes(step), `the log has no "${step}":\n${steps.join("\n")}`);
}
const order = ["room_opened", "invite_shown", "link_copied", "join_page_loaded", "name_started", "seated", "hand_started", "first_move", "left", "rejoined"].map((event) => entries.findIndex((e) => e.event === event));
assert.deepEqual(order, [...order].sort((a, b) => a - b), "in the order they happened");
assert.equal(steps.filter((s) => s.includes("link_copied")).length, 1, "one click on copy is one entry");
for (const e of entries) assert.deepEqual(Object.keys(e).sort(), ["browser", "device", "event", "room", "seat", "t"]);
assert.equal(entries.find((e) => e.event === "seated").browser, "Safari");
const kept = readFileSync(`${out}/${logFile}`, "utf8") + text;
for (const secret of ["房主", "手機", "Mozilla", "iPhone OS", "127.0.0.1"]) assert.equal(kept.includes(secret), false, `the log kept "${secret}"`);
assert.match(text, /seat 1 \(phone Safari\): link_copied → join page loaded \d+\.\d s; page loaded → first key in the name \d+\.\d s; page loaded → seated \d+\.\d s; link_copied → seated \d+\.\d s/);
assert.match(text, /seat 1 closed the page at \d\d:\d\d:\d\d: back after \d+\.\d s/);
console.log("PASS • the seating log saw every step from the link to the seat, the first move, the closed tab and the return");
