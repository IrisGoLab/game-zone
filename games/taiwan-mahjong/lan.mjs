// The local server: the game page and the room API on one port. No packages to install.
//
//   node lan.mjs            this computer only (127.0.0.1)
//   node lan.mjs --lan      also other devices on the same network (0.0.0.0); prints the links
//   PORT=8791 node lan.mjs  another port (default 8790)
//   node lan.mjs --summary logs/seating-….jsonl   print the summary of an earlier run again
//
// Plain HTTP, rooms in memory. Use --lan only on a network you trust, and never expose it
// to the internet as it is. Ctrl+C stops it.
//
// While it runs it keeps a seating log (logs/seating-<date>-<time>.jsonl, LOG_DIR to change
// the folder): one line for each step of getting people seated, with the time, the room code,
// the seat, the step, "phone" or "desktop" and the browser family. No names, no addresses.
// When the server stops it prints a short summary of that log and saves it next to the file.

import { createServer } from "node:http";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { api, createStore } from "./room.mjs";

/** The only files the server hands out. */
const FILES = {
  "/": ["client/index.html", "text/html; charset=utf-8"],
  "/app.js": ["client/app.js", "application/javascript; charset=utf-8"],
  "/tiles.js": ["client/tiles.js", "application/javascript; charset=utf-8"],
  "/build.js": ["client/build.js", "application/javascript; charset=utf-8"],
  "/style.css": ["client/style.css", "text/css; charset=utf-8"],
  "/rules.md": ["docs/rules.md", "text/markdown; charset=utf-8"],
};

export function createApp(store = createStore()) {
  return createServer(async (req, res) => {
    try {
      const path = new URL(req.url, "http://local").pathname;
      if (path === "/room") {
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 4000) throw new Error("too long");
        }
        const answer = await api(new Request(`http://${req.headers.host}/room`, { method: req.method, headers: req.headers, body: req.method === "POST" ? body : undefined }), store);
        res.writeHead(answer.status, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(await answer.text());
        return;
      }
      const file = FILES[path];
      if (!file || (req.method !== "GET" && req.method !== "HEAD")) {
        res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
        return;
      }
      res.writeHead(200, { "content-type": file[1], "cache-control": "no-cache", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
      res.end(readFileSync(new URL(`./${file[0]}`, import.meta.url)));
    } catch {
      res.writeHead(400, { "content-type": "text/plain" }).end("Invalid request");
    }
  });
}

/** IPv4 addresses other devices could use, the home or office network first. */
export function lanAddresses(interfaces = networkInterfaces()) {
  const all = Object.values(interfaces).flat().filter((a) => a && !a.internal && a.family === "IPv4").map((a) => a.address);
  const isPrivate = (ip) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  return [...new Set(all)].sort((a, b) => isPrivate(b) - isPrivate(a));
}

/** What the server says when it starts. `lan`: it listens on every interface. */
export function startupNote({ port, lan, addresses = [], logFile = null }) {
  const lines = [];
  if (!lan) {
    lines.push(`Mahjong rooms: http://localhost:${port}`);
    lines.push("Listening on 127.0.0.1: only this computer can reach it.");
    lines.push("For a phone or another computer on the same Wi-Fi: node lan.mjs --lan");
  } else {
    const bar = "!".repeat(72);
    lines.push(bar);
    lines.push("  WARNING: --lan. This server now answers every device on this network.");
    lines.push("  Plain HTTP, no accounts, no passwords: anyone on the same Wi-Fi who has the");
    lines.push("  address can open a room or join one. Use it on a network you trust only,");
    lines.push("  never forward this port to the internet, and stop it (Ctrl+C) when done.");
    lines.push(bar);
    if (addresses.length === 0) {
      lines.push("No network address found. Is this computer on Wi-Fi or Ethernet?");
    } else {
      lines.push("Open the room on THIS computer with the network link, not localhost,");
      lines.push("so that the invite link it shows also works on the phone:");
      for (const ip of addresses) {
        const kind = /^100\./.test(ip) ? "  (Tailscale: only devices on the same tailnet)" : /^169\.254\./.test(ip) ? "  (link-local: usually not reachable)" : "";
        lines.push(`  http://${ip}:${port}${kind}`);
      }
    }
    lines.push(`On this computer only, http://localhost:${port} also works (its invite link will not).`);
  }
  if (logFile) lines.push(`Seating log: ${logFile}`);
  lines.push("Stop with Ctrl+C.");
  return lines;
}

const clockTime = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour12: false });
const seconds = (from, to) => `${((Date.parse(to.t) - Date.parse(from.t)) / 1000).toFixed(1)} s`;
const kindOf = (entry) => (entry.device ? `${entry.device} ${entry.browser}` : "");

/**
 * The seating log as a few lines for a person: each room's steps in order, how long each
 * newcomer took from the link to a seat, and how long anybody was away.
 */
export function summarize(entries) {
  if (entries.length === 0) return ["Seating log: nothing happened."];
  const lines = [];
  const rooms = new Map();
  for (const entry of entries) rooms.set(entry.room, [...(rooms.get(entry.room) ?? []), entry]);
  lines.push(`Seating log: ${entries.length} entries, ${rooms.size} room${rooms.size === 1 ? "" : "s"}.`);
  for (const [code, list] of rooms) {
    lines.push("", `Room ${code}`);
    for (const e of list) lines.push(`  ${clockTime(e.t)}  ${e.seat === null ? "  -   " : `seat ${e.seat}`}  ${e.event.padEnd(17)} ${kindOf(e)}`.trimEnd());

    const last = (event, before, test = () => true) => list.filter((e) => e.event === event && Date.parse(e.t) <= Date.parse(before.t) && test(e)).at(-1);
    const used = new Set();
    const seatings = [];
    for (const seated of list.filter((e) => e.event === "seated")) {
      // The page that became this seat: the latest unclaimed join page of the same kind of device.
      const loaded = last("join_page_loaded", seated, (e) => !used.has(e) && kindOf(e) === kindOf(seated)) ?? last("join_page_loaded", seated, (e) => !used.has(e));
      if (loaded) used.add(loaded);
      const typed = loaded && list.find((e) => e.event === "name_started" && kindOf(e) === kindOf(seated) && Date.parse(e.t) >= Date.parse(loaded.t) && Date.parse(e.t) <= Date.parse(seated.t));
      const sent = last("link_copied", loaded ?? seated) ?? last("invite_shown", loaded ?? seated) ?? last("room_opened", loaded ?? seated);
      const parts = [];
      if (sent && loaded) parts.push(`${sent.event} → join page loaded ${seconds(sent, loaded)}`);
      if (loaded && typed) parts.push(`page loaded → first key in the name ${seconds(loaded, typed)}`);
      if (loaded) parts.push(`page loaded → seated ${seconds(loaded, seated)}`);
      if (sent) parts.push(`${sent.event} → seated ${seconds(sent, seated)}`);
      seatings.push(`    seat ${seated.seat} (${kindOf(seated)}): ${parts.join("; ") || "no earlier step recorded"}`);
    }
    const opened = list.find((e) => e.event === "room_opened");
    const host = [];
    const step = (from, to, label) => from && to && Date.parse(to.t) >= Date.parse(from.t) && host.push(`${label} ${seconds(from, to)}`);
    const shown = list.find((e) => e.event === "invite_shown");
    const copied = list.find((e) => e.event === "link_copied");
    const firstSeated = list.find((e) => e.event === "seated");
    const started = list.find((e) => e.event === "hand_started");
    step(opened, shown, "room opened → invite shown");
    step(shown ?? opened, copied, "→ link copied");
    step(firstSeated, started, "first guest seated → hand started");
    if (seatings.length || host.length) lines.push("  From the link to a seat");
    if (host.length) lines.push(`    host: ${host.join("; ")}`);
    lines.push(...seatings);

    const moves = [];
    for (const start of list.filter((e) => e.event === "hand_started")) {
      const end = list.find((e) => e.event === "hand_started" && Date.parse(e.t) > Date.parse(start.t));
      for (const move of list.filter((e) => e.event === "first_move" && Date.parse(e.t) >= Date.parse(start.t) && (!end || Date.parse(e.t) < Date.parse(end.t)))) {
        moves.push(`    seat ${move.seat}: first move ${seconds(start, move)} after the hand started (${clockTime(start.t)})`);
      }
    }
    if (moves.length) lines.push("  First moves", ...moves);

    const aways = [];
    for (const [index, e] of list.entries()) {
      if (e.event !== "left" && e.event !== "left_silent") continue;
      const back = list.slice(index + 1).find((x) => x.seat === e.seat && x.event === "rejoined");
      const how = e.event === "left" ? "closed the page" : "went quiet";
      aways.push(`    seat ${e.seat} ${how} at ${clockTime(e.t)}: ${back ? `back after ${seconds(e, back)}` : "did not come back"}`);
    }
    if (aways.length) lines.push("  Away and back", ...aways);
  }
  return lines;
}

/** A seating log on disk: one JSON line per entry, written as it happens. */
export function openLog(file) {
  const entries = [];
  let failed = false;
  return {
    file,
    entries,
    log(entry) {
      entries.push(entry);
      if (failed) return;
      try {
        appendFileSync(file, `${JSON.stringify(entry)}\n`);
      } catch (error) {
        failed = true; // the game goes on; the summary still has everything
        console.error(`Seating log: cannot write ${file} (${error.code ?? error.message}).`);
      }
    },
  };
}

const readLog = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const again = process.argv.indexOf("--summary");
  if (again >= 0) {
    console.log(summarize(readLog(process.argv[again + 1])).join("\n"));
    process.exit(0);
  }
  const port = Number(process.env.PORT) || 8790;
  const lan = process.argv.includes("--lan");
  const folder = process.env.LOG_DIR || fileURLToPath(new URL("./logs/", import.meta.url));
  mkdirSync(folder, { recursive: true });
  const d = new Date();
  const two = (n) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
  const seating = openLog(`${folder.replace(/\/$/, "")}/seating-${stamp}.jsonl`);
  const store = createStore();
  store.log = seating.log;
  const server = createApp(store);

  server.on("error", (error) => {
    console.error(error.code === "EADDRINUSE" ? `Port ${port} is in use. Try: PORT=${port + 1} node lan.mjs${lan ? " --lan" : ""}` : `Cannot start: ${error.message}`);
    process.exit(1);
  });
  server.listen(port, lan ? "0.0.0.0" : "127.0.0.1", () => {
    console.log(startupNote({ port, lan, addresses: lan ? lanAddresses() : [], logFile: seating.file }).join("\n"));
  });

  let stopping = false;
  const stop = (signal) => {
    if (stopping) process.exit(1); // a second Ctrl+C: do not wait
    stopping = true;
    const summary = summarize(seating.entries);
    console.log(`\n${signal}: stopping. Rooms are gone; nothing else was kept.`);
    console.log(summary.join("\n"));
    if (seating.entries.length > 0) {
      const text = seating.file.replace(/\.jsonl$/, ".summary.txt");
      try {
        writeFileSync(text, `${summary.join("\n")}\n`);
        console.log(`\nLog: ${seating.file}\nSummary: ${text}`);
      } catch {
        console.log(`\nLog: ${seating.file}`);
      }
    }
    server.close(() => process.exit(0));
    server.closeAllConnections(); // open pages keep polling; do not wait for them
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on("SIGINT", () => stop("Ctrl+C"));
  process.on("SIGTERM", () => stop("SIGTERM"));
}
