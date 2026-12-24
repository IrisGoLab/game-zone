// Rooms: every request a player's page makes, and the table state behind it.
//
// One function, `api(request, store)`, on web-standard Request and Response, so the same file
// answers the local server (lan.mjs), the single-file solo page (offline.mjs runs it inside
// the page) and the tests (verify.mjs calls it with no network at all).
//
//   page ── POST /room {op} ──▶ api ──▶ room ──▶ engine/game.js (rules) + ai/player.js (AI seats)
//
//   create  a room; the caller sits East (seat 0)
//   join    by code; with a token the room knows, the caller gets that seat back
//   sync    what this seat can see now; the page polls it
//   start   deal a hand (the first one, or the next after a hand ends)
//   act     one move from this seat
//   hint    what the rule-based player would do here, and why
//   leave   the page is closing; the seat is played by the AI until its token returns
//   mark    the page reached a step worth timing (the invite is on screen, the join page loaded)
//
// Nothing is written anywhere: rooms live in `store.rooms` and are gone when the process ends.
// There are no timers either. AI seats move when a request arrives and their time has come,
// so a table nobody is looking at stands still.
//
// A store may carry `log(entry)`. It then gets one entry for each step of getting people
// seated: { t, room, seat, event, device, browser }. No names, no addresses; of the browser
// only "phone" or "desktop" and its family.

import { createGame, applyAction, viewFor, waitingSeats, nextHand, legalActions } from "./engine/game.js";
import { chooseAction, explain } from "./ai/player.js";
import { makeRng } from "./engine/rng.js";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I
const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
const TOKEN_RE = /^[a-f0-9]{32}$/;
const MAX_BODY = 2000;
const MAX_ROOMS = 200;
/** A seat whose page has not asked for this long is played by the AI. */
export const AWAY_MS = 6000;
const ROOM_IDLE_MS = 30 * 60 * 1000;
const DEFAULT_PACE_MS = 900;
const AI_NAMES = ["電腦甲", "電腦乙", "電腦丙", "電腦丁"];
/** Steps a page may report. The first two need a seat; the last two come before one exists. */
const MARKS = { invite_shown: true, link_copied: true, join_page_loaded: false, name_started: false };
const MAX_LOG_PER_ROOM = 400;

export const createStore = () => ({ rooms: new Map() });

const reply = (value, status = 200) => Response.json(value, { status, headers: { "cache-control": "no-store" } });
const fail = (error, status = 400) => reply({ error }, status);
const randomHex = (bytes) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (x) => x.toString(16).padStart(2, "0")).join("");
const clean = (text, max) => String(text ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").trim().slice(0, max);

function newCode(store) {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const code = Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
    if (!store.rooms.has(code)) return code;
  }
}

/** "phone" or "desktop", and the browser family. Nothing else of the user agent is kept. */
function deviceOf(request) {
  const ua = request.headers.get("user-agent") ?? "";
  if (!ua) return { device: "unknown", browser: "unknown" };
  const device = /Mobi|Android|iPhone|iPad|iPod/i.test(ua) ? "phone" : "desktop";
  const browser = /Edg(e|A|iOS)?\//.test(ua) ? "Edge" : /Firefox\/|FxiOS/.test(ua) ? "Firefox" : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "other";
  return { device, browser };
}

/** One line for the store's log, if it keeps one. */
function note(store, room, seat, event, now, from = null) {
  if (!store.log || room.logged >= MAX_LOG_PER_ROOM) return;
  room.logged += 1;
  store.log({ t: new Date(now).toISOString(), room: room.code, seat, event, device: from?.device ?? null, browser: from?.browser ?? null });
}

const aiSeat = (seat) => ({ kind: "ai", name: AI_NAMES[seat], token: null, seen: 0, away: false });

function newRoom(code, input, now) {
  const pace = Number.isFinite(input.pace) ? Math.max(0, Math.min(3000, input.pace)) : DEFAULT_PACE_MS;
  return {
    code,
    touched: now,
    seats: [0, 1, 2, 3].map(aiSeat),
    phase: "lobby",
    game: null,
    rngs: null,
    handNo: 0,
    next: { dealer: 0, dealerStreak: 0, roundWind: 0 },
    seed: clean(input.seed, 40) || randomHex(8),
    pace,
    nextAiAt: 0,
    windowAt: 0,
    moved: new Set(),
    logged: 0,
    version: 1,
  };
}

/** The seat a new player takes: an AI seat first, then a seat whose player has gone. */
function freeSeat(room) {
  let seat = room.seats.findIndex((s) => s.kind === "ai");
  if (seat < 0) seat = room.seats.findIndex((s) => s.kind === "human" && s.away);
  return seat;
}

function sit(room, seat, name, now) {
  const token = randomHex(16);
  room.seats[seat] = { kind: "human", name: name || `玩家${seat + 1}`, token, seen: now, away: false };
  room.version += 1;
  return token;
}

/** Marks seats whose page went quiet, and brings back the one that is asking. */
function presence(store, room, seat, now, from = null) {
  for (const [index, s] of room.seats.entries()) {
    if (s.kind !== "human") continue;
    if (index === seat) s.seen = now;
    const away = index === seat ? false : s.left === true || now - s.seen > AWAY_MS;
    if (away !== s.away) {
      s.away = away;
      room.version += 1;
      // "left": its page said it was closing. "left_silent": nothing was heard from it for AWAY_MS.
      note(store, room, index, away ? (s.left ? "left" : "left_silent") : "rejoined", now, away ? null : from);
    }
    if (index === seat) s.left = false;
  }
}

const aiDriven = (room, seat) => room.seats[seat].kind === "ai" || room.seats[seat].away;

/** The seed below drives the AI seats, the pauses and the hints. The wall does not come from it. */
function deal(store, room, now) {
  room.handNo += 1;
  const seed = `${room.seed}/${room.handNo}`;
  // `store.testShuffle` exists only in tests, to deal a known wall; no server or host sets it.
  room.game = createGame({ seed, shuffle: store.testShuffle?.(seed), ...room.next });
  room.rngs = [0, 1, 2, 3].map((seat) => makeRng(`${seed}/ai/${seat}`));
  room.phase = "playing";
  room.nextAiAt = now + room.pace;
  room.windowAt = now;
  room.moved = new Set();
  room.version += 1;
}

/** `quiet`: an AI seat answering a discard. The claim window that discard opened keeps running. */
function afterAction(store, room, now, quiet = false) {
  room.version += 1;
  room.nextAiAt = now + room.pace;
  if (!quiet) room.windowAt = now;
  if (room.game.phase === "over") {
    room.phase = "over";
    room.next = nextHand(room.game);
    note(store, room, null, "hand_over", now);
  }
}

/**
 * How long an AI seat waits before it takes a discard (chow, pong, kong or win), so the claim
 * does not land the instant the tile does: 0.6 to 1.1 of the table's pace, different for each
 * discard. It is drawn from the room's seed and the place in the hand, not from the seats' own
 * generators, so it changes nothing about how the hand plays out.
 */
export function claimPause(room) {
  const roll = makeRng(`${room.seed}/pause/${room.handNo}/${room.game.events.length}`)();
  return Math.round(room.pace * (0.6 + 0.5 * roll));
}

/**
 * Lets the AI seats (and the seats of players who are away) move, as far as their time has come.
 *
 *   own turn           waits for the table's pace
 *   answering a discard  only after every person who may take the tile has answered, however
 *                        long they take. Then: letting it go, at once; taking it (chow, pong,
 *                        kong or win), after the claim pause. The engine settles who gets
 *                        it: win, then pong or kong, then chow.
 */
function advance(store, room, now) {
  for (let guard = 0; guard < 1000 && room.phase === "playing"; guard += 1) {
    const game = room.game;
    const waiting = waitingSeats(game);
    const seats = waiting.filter((s) => aiDriven(room, s));
    if (seats.length === 0) return;
    if (game.phase === "act") {
      if (now < room.nextAiAt) return;
      const { action } = chooseAction(viewFor(game, seats[0]), room.rngs[seats[0]]);
      applyAction(game, seats[0], action);
      afterAction(store, room, now);
      continue;
    }
    // People answer first. Until they have, the AI seats say nothing, so the table cannot
    // tell an AI seat that will take the tile from one that will let it go.
    if (waiting.some((s) => !aiDriven(room, s))) return;
    const due = now >= room.windowAt + claimPause(room);
    let moved = false;
    for (const seat of seats) {
      const { action } = chooseAction(viewFor(game, seat), room.rngs[seat]);
      if (action.type !== "pass" && !due) continue;
      applyAction(game, seat, action);
      afterAction(store, room, now, true);
      moved = true;
      break; // the table changed: look again
    }
    if (!moved) return;
  }
}

/** The last few things that happened, without what others drew. */
function recentEvents(game, seat) {
  return game.events.slice(-12).map((e) => (e.type === "draw" && e.seat !== seat ? { seq: e.seq, type: "draw", seat: e.seat } : e));
}

function viewOf(room, seat) {
  return {
    v: room.version,
    code: room.code,
    phase: room.phase,
    you: seat,
    hand: room.handNo,
    pace: room.pace,
    seats: room.seats.map((s, index) => ({ seat: index, name: s.name, kind: s.kind, away: s.away })),
    game: room.game ? { ...viewFor(room.game, seat), recent: recentEvents(room.game, seat) } : null,
    next: room.phase === "over" ? room.next : null,
  };
}

export async function api(request, store) {
  if (request.method !== "POST" || !request.headers.get("content-type")?.startsWith("application/json")) {
    return fail("請從遊戲頁面操作。", 405);
  }
  // A page on another site cannot drive a room here.
  const origin = request.headers.get("origin");
  if (origin) {
    let from = null;
    try {
      from = new URL(origin).host;
    } catch {
      // "null" and anything else that is not a URL is refused below.
    }
    if (!from || (from !== new URL(request.url).host && from !== request.headers.get("host"))) return fail("來源不符。", 403);
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY) return fail("請求太長。");
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return fail("請求格式不對。");
  }
  if (!input || typeof input !== "object") return fail("請求格式不對。");
  const now = Date.now();
  const { op } = input;

  if (op === "create") {
    for (const [code, room] of store.rooms) if (now - room.touched > ROOM_IDLE_MS) store.rooms.delete(code);
    if (store.rooms.size >= MAX_ROOMS) return fail("房間太多了，請晚點再開。", 429);
    const room = newRoom(newCode(store), input, now);
    store.rooms.set(room.code, room);
    const token = sit(room, 0, clean(input.name, 12), now);
    note(store, room, 0, "room_opened", now, deviceOf(request));
    return reply({ token, ...viewOf(room, 0) });
  }

  const code = String(input.code ?? "").toUpperCase();
  if (!CODE_RE.test(code)) return fail("請輸入六個字的房間代碼。");
  const room = store.rooms.get(code);
  if (!room) return fail("找不到這個房間。請確認代碼，或請房主重新開房。", 404);
  room.touched = now;
  const from = deviceOf(request);

  if (op === "mark") {
    // A step on the way to a seat, reported by the page. Only the names above are taken.
    const event = String(input.event);
    if (!Object.hasOwn(MARKS, event)) return fail("不認得這個操作。");
    const marker = TOKEN_RE.test(String(input.token)) ? room.seats.findIndex((s) => s.token === input.token) : -1;
    if (MARKS[event] && marker < 0) return fail("請先入座。", 403);
    note(store, room, marker < 0 ? null : marker, event, now, from);
    return reply({ marked: true });
  }

  if (op === "join") {
    // The same page coming back: its token still names its seat.
    let seat = TOKEN_RE.test(String(input.token)) ? room.seats.findIndex((s) => s.token === input.token) : -1;
    let token = input.token;
    if (seat < 0) {
      presence(store, room, -1, now);
      seat = freeSeat(room);
      if (seat < 0) return fail("這個房間四個位子都有人了。", 409);
      token = sit(room, seat, clean(input.name, 12), now);
      note(store, room, seat, "seated", now, from);
    }
    presence(store, room, seat, now, from);
    advance(store, room, now);
    return reply({ token, ...viewOf(room, seat) });
  }

  if (!TOKEN_RE.test(String(input.token))) return fail("請先入座。", 403);
  const seat = room.seats.findIndex((s) => s.token === input.token);
  if (seat < 0) return fail("這個位子已經換人了。請用邀請連結重新入座。", 403);

  if (op === "leave") {
    room.seats[seat].left = true;
    presence(store, room, -1, now);
    return reply({ left: true });
  }

  presence(store, room, seat, now, from);

  if (op === "start") {
    if (room.phase === "playing") return fail("這一局還在進行。", 409);
    deal(store, room, now);
    note(store, room, seat, "hand_started", now, from);
  } else if (op === "act") {
    if (room.phase !== "playing") return fail("現在沒有牌局。", 409);
    try {
      applyAction(room.game, seat, input.action ?? {});
    } catch {
      return fail("現在不能這樣出牌。", 409);
    }
    if (!room.moved.has(seat)) {
      room.moved.add(seat);
      note(store, room, seat, "first_move", now, from);
    }
    afterAction(store, room, now);
  } else if (op === "hint") {
    if (room.phase !== "playing" || legalActions(room.game, seat).length === 0) return fail("現在還沒輪到你。", 409);
    // A throwaway rng: asking for a hint must not change what the AI seats will do.
    const { action, reason } = chooseAction(viewFor(room.game, seat), makeRng(`${room.seed}/hint/${room.game.events.length}`));
    return reply({ hint: { action, text: explain(reason) } });
  } else if (op !== "sync") {
    return fail("不認得這個操作。");
  }

  advance(store, room, now);
  if (op === "sync" && input.v === room.version) return reply({ v: room.version, same: true });
  return reply(viewOf(room, seat));
}
