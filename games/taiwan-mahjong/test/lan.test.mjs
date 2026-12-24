// The local server around the rooms: what it prints when it starts, the seating log it keeps,
// the summary it gives when it stops, and that Ctrl+C stops it. The one server these tests
// start listens on 127.0.0.1; the --lan note is checked as text, without listening anywhere.

import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { lanAddresses, startupNote, summarize, openLog } from "../lan.mjs";

const at = (seconds) => new Date(Date.UTC(2026, 11, 17, 2, 0, 0) + seconds * 1000).toISOString();
const entry = (seconds, seat, event, kind = "") => {
  const [device = null, browser = null] = kind ? kind.split(" ") : [];
  return { t: at(seconds), room: "ABCD23", seat, event, device, browser };
};

test("start-up note: without --lan it says only this computer can reach it", () => {
  const text = startupNote({ port: 8790, lan: false, logFile: "logs/seating-x.jsonl" }).join("\n");
  assert.match(text, /http:\/\/localhost:8790/);
  assert.match(text, /127\.0\.0\.1: only this computer/);
  assert.match(text, /node lan\.mjs --lan/);
  assert.match(text, /Seating log: logs\/seating-x\.jsonl/);
  assert.match(text, /Ctrl\+C/);
  assert.doesNotMatch(text, /WARNING/);
});

test("start-up note: --lan prints a warning first, then the links, the home network before Tailscale", () => {
  const addresses = lanAddresses({
    lo0: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
    utun4: [{ address: "100.101.102.103", family: "IPv4", internal: false }],
    en0: [{ address: "fe80::1", family: "IPv6", internal: false }, { address: "192.168.1.23", family: "IPv4", internal: false }],
  });
  assert.deepEqual(addresses, ["192.168.1.23", "100.101.102.103"]);
  const lines = startupNote({ port: 8790, lan: true, addresses, logFile: "logs/seating-x.jsonl" });
  const text = lines.join("\n");
  assert.match(lines[1], /WARNING: --lan/);
  assert.match(text, /every device on this network/);
  assert.match(text, /no accounts, no passwords/);
  assert.match(text, /never forward this port to the internet/);
  assert.ok(text.indexOf("WARNING") < text.indexOf("http://192.168.1.23:8790"), "the warning comes before the links");
  assert.ok(text.indexOf("http://192.168.1.23:8790") < text.indexOf("http://100.101.102.103:8790"));
  assert.match(text, /100\.101\.102\.103:8790 {2}\(Tailscale/);
  assert.match(text, /not localhost/);
  assert.match(startupNote({ port: 8790, lan: true, addresses: [] }).join("\n"), /No network address found/);
});

test("summary: from the link to a seat, first moves, and away and back", () => {
  const lines = summarize([
    entry(0, 0, "room_opened", "desktop Chrome"),
    entry(1, 0, "invite_shown", "desktop Chrome"),
    entry(9, 0, "link_copied", "desktop Chrome"),
    entry(40, null, "join_page_loaded", "phone Safari"),
    entry(44, null, "name_started", "phone Safari"),
    entry(47.5, 1, "seated", "phone Safari"),
    entry(60, 0, "hand_started", "desktop Chrome"),
    entry(66, 0, "first_move", "desktop Chrome"),
    entry(75, 1, "first_move", "phone Safari"),
    entry(120, 1, "left"),
    entry(141, 1, "rejoined", "phone Safari"),
    entry(200, 1, "left_silent"),
  ]);
  const text = lines.join("\n");
  assert.match(lines[0], /12 entries, 1 room\./);
  assert.match(text, /Room ABCD23/);
  assert.match(text, /host: room opened → invite shown 1\.0 s; → link copied 8\.0 s; first guest seated → hand started 12\.5 s/);
  assert.match(text, /seat 1 \(phone Safari\): link_copied → join page loaded 31\.0 s; page loaded → first key in the name 4\.0 s; page loaded → seated 7\.5 s; link_copied → seated 38\.5 s/);
  assert.match(text, /seat 0: first move 6\.0 s after the hand started/);
  assert.match(text, /seat 1: first move 15\.0 s after the hand started/);
  assert.match(text, /seat 1 closed the page at \d\d:\d\d:\d\d: back after 21\.0 s/);
  assert.match(text, /seat 1 went quiet at \d\d:\d\d:\d\d: did not come back/);
  assert.equal(lines.filter((l) => /^ {2}\d\d:\d\d:\d\d/.test(l)).length, 12, "every entry is listed once");
});

test("summary: two guests are each matched to their own join page", () => {
  const text = summarize([
    entry(0, 0, "room_opened", "desktop Chrome"),
    entry(5, 0, "link_copied", "desktop Chrome"),
    entry(20, null, "join_page_loaded", "phone Chrome"),
    entry(25, null, "join_page_loaded", "phone Safari"),
    entry(30, 1, "seated", "phone Safari"),
    entry(36, 2, "seated", "phone Chrome"),
  ]).join("\n");
  assert.match(text, /seat 1 \(phone Safari\): link_copied → join page loaded 20\.0 s; page loaded → seated 5\.0 s/);
  assert.match(text, /seat 2 \(phone Chrome\): link_copied → join page loaded 15\.0 s; page loaded → seated 16\.0 s/);
  assert.deepEqual(summarize([]), ["Seating log: nothing happened."]);
});

test("log file: one JSON line per entry, written as it happens", () => {
  const folder = mkdtempSync(join(tmpdir(), "mj-log-"));
  try {
    const seating = openLog(join(folder, "seating.jsonl"));
    seating.log(entry(0, 0, "room_opened", "desktop Chrome"));
    assert.equal(readFileSync(seating.file, "utf8"), `${JSON.stringify(entry(0, 0, "room_opened", "desktop Chrome"))}\n`, "on disk before the server stops");
    seating.log(entry(3, null, "join_page_loaded", "phone Safari"));
    assert.equal(readFileSync(seating.file, "utf8").trim().split("\n").length, 2);
    assert.equal(seating.entries.length, 2);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

const freePort = () =>
  new Promise((done) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });

test("the server: 127.0.0.1 by default, logs a room, and Ctrl+C stops it with the summary", { timeout: 120000 }, async () => {
  const folder = mkdtempSync(join(tmpdir(), "mj-lan-"));
  const port = await freePort();
  const child = spawn(process.execPath, [fileURLToPath(new URL("../lan.mjs", import.meta.url))], { env: { ...process.env, PORT: String(port), LOG_DIR: folder }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const exited = new Promise((done) => child.on("exit", (code, signal) => done({ code, signal })));
  try {
    for (let i = 0; i < 600 && !output.includes("Stop with Ctrl+C."); i += 1) await new Promise((r) => setTimeout(r, 100));
    assert.match(output, /Listening on 127\.0\.0\.1: only this computer/);
    assert.doesNotMatch(output, /WARNING/);

    const base = `http://127.0.0.1:${port}`;
    const post = (body, agent) => fetch(`${base}/room`, { method: "POST", headers: { "content-type": "application/json", "user-agent": agent }, body: JSON.stringify(body) }).then((r) => r.json());
    const host = await post({ op: "create", name: "不該出現在紀錄裡的名字" }, "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36");
    await post({ op: "mark", code: host.code, event: "join_page_loaded" }, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1");
    const page = await fetch(base); // a page with a connection kept open must not hold the stop up
    assert.equal(page.status, 200);
    await page.text();

    child.kill("SIGINT");
    const { code, signal } = await exited;
    assert.deepEqual({ code, signal }, { code: 0, signal: null }, output);
    assert.match(output, /Ctrl\+C: stopping/);
    assert.match(output, /Seating log: 2 entries, 1 room\./);
    assert.match(output, /room_opened\s+desktop Chrome/);
    assert.match(output, /join_page_loaded\s+phone Safari/);

    const files = readdirSync(folder).sort();
    assert.equal(files.length, 2);
    assert.match(files[0], /^seating-\d{8}-\d{6}\.jsonl$/);
    assert.match(files[1], /^seating-\d{8}-\d{6}\.summary\.txt$/);
    const logged = readFileSync(join(folder, files[0]), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(logged.map((e) => [e.room, e.seat, e.event, e.device, e.browser]), [[host.code, 0, "room_opened", "desktop", "Chrome"], [host.code, null, "join_page_loaded", "phone", "Safari"]]);
    const everything = readFileSync(join(folder, files[0]), "utf8") + readFileSync(join(folder, files[1]), "utf8") + output;
    for (const secret of ["不該出現在紀錄裡的名字", host.token, "Mozilla", "iPhone OS"]) assert.equal(everything.includes(secret), false, `kept ${secret}`);
    await assert.rejects(fetch(base), "the port is closed");
  } finally {
    child.kill("SIGKILL");
    rmSync(folder, { recursive: true });
  }
});
