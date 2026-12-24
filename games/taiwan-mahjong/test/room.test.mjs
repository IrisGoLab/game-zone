// The room around the rules: who gets to answer a discard first, how long an AI seat waits
// before it takes one, and what the seating log keeps. Everything goes through `api()`, with
// the clock in the test's hands; the tiles are rigged so each situation is the one described.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { api, createStore, claimPause, AWAY_MS } from "../room.mjs";
import { createGame } from "../engine/game.js";
import { parseTiles } from "../engine/tiles.js";

const realNow = Date.now;
let clock = 1_800_000_000_000;
Date.now = () => clock;
after(() => {
  Date.now = realNow;
});

const T = (text) => parseTiles(text);
const one = (text) => parseTiles(text)[0];
const PACE = 900;
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36";
const MAC_CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";
const MAC_SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15";
const WIN_EDGE = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 Edg/138.0.0.0";
const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";

function table() {
  const store = createStore();
  const post = (body, agent) => api(new Request("http://test/room", { method: "POST", headers: { "content-type": "application/json", ...(agent ? { "user-agent": agent } : {}) }, body: JSON.stringify(body) }), store);
  const run = async (body, agent) => (await post(body, agent)).json();
  return { store, post, run };
}

// Seat 0 holds a 5p to throw. READY waits on 5p alone. PAIR holds two 5p (a pong). SIDES holds
// 4p and 6p (a chow, for the next seat). OPEN has one set claimed already and two 5p: the pong
// brings it to ready, so the rule-based player takes it. NOTHING can do nothing with a 5p.
const EAST = "5p 99m EEE SSS WWW NNN ZZ";
const READY = "123m 456m 789m 123s 46p 77s";
const PAIR = "55p 147m 147s 258m 2s 8s 9p 1p";
const SIDES = "46p 147m 147s 258m 2s 8s 9p 1p";
const OPEN = "55p 123m 789s 77s 46m E";
const NOTHING = "258s 369s 369m 147p B F 1p 9p";
const NOTHING_TOO = "147m 147s 258m 2s 8s 9p 1p 9p 1s";

/**
 * A room with the host in seat 0 and a friend in seat 1 (seats 2 and 3 are AI), a hand
 * started, and the dealt tiles replaced by the given ones. Seat 0 is to discard.
 */
async function rigged(hands, { open = [], pace = PACE } = {}) {
  const t = table();
  const host = await t.run({ op: "create", name: "房主", seed: "room-test", pace });
  const friend = await t.run({ op: "join", code: host.code, name: "朋友" });
  await t.run({ op: "start", code: host.code, token: host.token });
  const room = t.store.rooms.get(host.code);
  const game = createGame({ hands: hands.map(T), wall: new Array(40).fill(one("B")) });
  for (const seat of open) game.melds[seat] = [{ type: "pong", kind: one("F"), from: 0, called: one("F") }];
  room.game = game;
  const as = (who) => (body) => t.run({ code: host.code, token: who.token, ...body });
  return { ...t, room, game, host: as(host), friend: as(friend) };
}
const throw5p = (r) => r.host({ op: "act", action: { type: "discard", kind: one("5p") } });
const types = (view) => view.game.options.map((o) => o.type).sort();

test("claim window: an AI seat that can win waits for the person who can pong, for all of their time", async () => {
  const r = await rigged([EAST, PAIR, READY, NOTHING]);
  let view = await throw5p(r);
  assert.equal(view.game.phase, "claim");
  // Ten seconds go by, the whole limit. Both pages keep asking, the friend has not answered.
  for (let i = 0; i < 5; i += 1) {
    clock += 2000;
    view = await r.host({ op: "sync" });
    assert.equal(view.phase, "playing", "the AI seat has not taken the tile");
    assert.equal(view.game.phase, "claim");
    view = await r.friend({ op: "sync" });
    assert.deepEqual(types(view), ["pass", "pong"], "the friend can still answer");
  }
  assert.equal(r.game.events.at(-1).type, "discard", "nothing has happened since the discard");

  // The friend lets it go. The AI seat then takes it after its pause, not in the same instant.
  view = await r.friend({ op: "act", action: { type: "pass" } });
  assert.equal(view.phase, "playing");
  const pause = claimPause(r.room);
  assert.ok(pause > 0);
  clock += pause - 1;
  assert.equal((await r.host({ op: "sync" })).phase, "playing", "one millisecond early: not yet");
  clock += 1;
  view = await r.host({ op: "sync" });
  assert.equal(view.phase, "over");
  assert.deepEqual([view.game.result.winner, view.game.result.from, view.game.result.selfDraw], [2, 0, false]);
});

test("claim window: while a person decides, the table cannot tell which AI seat wants the tile", async () => {
  // Seat 2 will let the 5p go (a concealed hand far from ready), seat 3 has nothing to say.
  const r = await rigged([EAST, SIDES, PAIR, NOTHING]);
  let view = await throw5p(r);
  clock += 5000;
  view = await r.host({ op: "sync" });
  assert.deepEqual([...view.game.waitingFor].sort(), [1, 2], "seat 2 is still listed: it has not answered either");
  view = await r.friend({ op: "act", action: { type: "pass" } });
  assert.equal(view.game.phase, "act", "once the friend answered, the AI seat's pass took no time");
  assert.equal(view.game.turn, 1);
  assert.equal(r.game.events.some((e) => e.type === "pong"), false);
});

test("priority: a win comes before a pong, whoever answered first", async () => {
  const r = await rigged([EAST, PAIR, READY, NOTHING]);
  await throw5p(r);
  clock += 3000;
  const pongView = await r.friend({ op: "act", action: { type: "pong", kind: one("5p") } });
  assert.equal(pongView.game.phase, "claim", "the pong waits for the seat that may win");
  assert.deepEqual(pongView.game.players[1].melds, []);
  clock += claimPause(r.room);
  const view = await r.friend({ op: "sync" });
  assert.equal(view.phase, "over");
  assert.equal(view.game.result.winner, 2);
  assert.deepEqual(view.game.players[1].melds, [], "the friend's pong did not happen");
});

test("priority: a person's win is settled at once; the AI seat's pong never lands", async () => {
  const r = await rigged([EAST, READY, OPEN, NOTHING], { open: [2] });
  let view = await throw5p(r);
  assert.equal(view.game.phase, "claim");
  view = await r.friend({ op: "sync" });
  assert.deepEqual(types(view), ["chow", "pass", "win"]);
  view = await r.friend({ op: "act", action: { type: "win" } });
  assert.equal(view.phase, "over");
  assert.equal(view.game.result.winner, 1);
  assert.equal(r.game.events.some((e) => e.type === "pong"), false);
});

test("priority: a pong comes before a chow, and the person who asked for the chow sees it wait", async () => {
  const r = await rigged([EAST, SIDES, OPEN, NOTHING], { open: [2] });
  await throw5p(r);
  let view = await r.friend({ op: "sync" });
  const chow = view.game.options.find((o) => o.type === "chow");
  assert.ok(chow, "the next seat may chow");
  clock += 4000;
  view = await r.friend({ op: "act", action: chow });
  assert.equal(view.game.phase, "claim", "the chow waits for the seat that may pong");
  const pause = claimPause(r.room);
  clock += pause - 1;
  assert.equal((await r.friend({ op: "sync" })).game.phase, "claim");
  clock += 1;
  view = await r.friend({ op: "sync" });
  assert.deepEqual(view.game.players[2].melds.map((m) => [m.type, m.kind]), [["pong", one("F")], ["pong", one("5p")]]);
  assert.deepEqual(view.game.players[1].melds, [], "the chow did not happen");
});

test("pause: with no person able to take the tile, the AI seat still waits its pause", async () => {
  const r = await rigged([EAST, NOTHING_TOO, OPEN, NOTHING], { open: [2] });
  const view = await throw5p(r);
  assert.equal(view.game.phase, "claim", "not in the same instant as the discard");
  assert.deepEqual(view.game.options, [], "the friend and the host have nothing to answer");
  const pause = claimPause(r.room);
  clock += pause - 1;
  assert.equal((await r.host({ op: "sync" })).game.phase, "claim");
  clock += 1;
  const taken = await r.host({ op: "sync" });
  assert.equal(taken.game.phase, "act");
  assert.equal(taken.game.players[2].melds.at(-1).kind, one("5p"));
});

test("pause: an AI seat that lets the tile go does so at once and unseen", async () => {
  // Seat 2 holds two 5p but its hand is concealed and far from ready: it passes. Nobody waits.
  const r = await rigged([EAST, NOTHING_TOO, PAIR, NOTHING], { pace: PACE });
  const view = await throw5p(r);
  assert.equal(r.game.events.some((e) => e.type === "pong"), false);
  assert.equal(view.game.phase, "act", "the hand moved on in the same request");
  assert.equal(view.game.turn, 1);
});

test("pause: 0.6 to 1.1 of the table's pace, not the same every time, and none at pace 0", async () => {
  const r = await rigged([EAST, NOTHING_TOO, OPEN, NOTHING], { open: [2] });
  const seen = new Set();
  for (let n = 0; n < 60; n += 1) {
    r.game.events.push({ seq: r.game.events.length + 1, type: "test" });
    const pause = claimPause(r.room);
    assert.equal(pause, claimPause(r.room), "the same place in the hand gives the same pause");
    assert.ok(pause >= 0.6 * PACE && pause <= 1.1 * PACE, `${pause}`);
    seen.add(pause);
  }
  assert.ok(seen.size >= 20, `only ${seen.size} different pauses in 60`);
  assert.ok(Math.max(...seen) - Math.min(...seen) >= 0.3 * PACE, "they spread over the range");
  const instant = await rigged([EAST, NOTHING_TOO, OPEN, NOTHING], { open: [2], pace: 0 });
  assert.equal(claimPause(instant.room), 0);
  const view = await throw5p(instant);
  assert.equal(view.game.players[2].melds.at(-1).kind, one("5p"), "tests and the simulator are not slowed down");
});

test("claim window: a person whose page has gone does not hold the table", async () => {
  const r = await rigged([EAST, PAIR, READY, NOTHING]);
  await throw5p(r);
  // Only the host keeps asking. After AWAY_MS the friend's seat is played for them.
  let view;
  for (let waited = 0; waited <= AWAY_MS + 2 * PACE; waited += 1000) {
    clock += 1000;
    view = await r.host({ op: "sync" });
    if (waited < AWAY_MS - 1000) assert.equal(view.phase, "playing", "still the friend's window");
  }
  assert.equal(view.seats[1].away, true);
  assert.equal(view.phase, "over");
  assert.equal(view.game.result.winner, 2);
});

// ── The seating log ──────────────────────────────────────────────────────────

test("log: one entry per step, holding the room, the seat, the event, the time and the kind of device only", async () => {
  const t = table();
  const entries = [];
  t.store.log = (entry) => entries.push(entry);
  const start = clock;
  const host = await t.run({ op: "create", name: "桌主阿南", seed: "log-test", pace: 0 }, MAC_CHROME);
  // The host's page keeps asking, as an open page does, while the seconds go by.
  const pass = async (seconds) => {
    for (let i = 0; i < seconds; i += 1) {
      clock += 1000;
      await t.run({ op: "sync", code: host.code, token: host.token }, MAC_CHROME);
    }
  };
  await pass(4);
  await t.run({ op: "mark", code: host.code, token: host.token, event: "invite_shown" }, MAC_CHROME);
  await pass(9);
  await t.run({ op: "mark", code: host.code, token: host.token, event: "link_copied" }, MAC_CHROME);
  await pass(21);
  await t.run({ op: "mark", code: host.code, event: "join_page_loaded" }, IPHONE);
  await pass(3);
  await t.run({ op: "mark", code: host.code, event: "name_started" }, IPHONE);
  await pass(5);
  const friend = await t.run({ op: "join", code: host.code, name: "手機上的我" }, IPHONE);
  await pass(2);
  await t.run({ op: "start", code: host.code, token: host.token }, MAC_CHROME);

  assert.deepEqual(entries.map((e) => [e.event, e.seat, e.device, e.browser]), [
    ["room_opened", 0, "desktop", "Chrome"],
    ["invite_shown", 0, "desktop", "Chrome"],
    ["link_copied", 0, "desktop", "Chrome"],
    ["join_page_loaded", null, "phone", "Safari"],
    ["name_started", null, "phone", "Safari"],
    ["seated", 1, "phone", "Safari"],
    ["hand_started", 0, "desktop", "Chrome"],
  ]);
  assert.deepEqual(entries.map((e) => Date.parse(e.t) - start), [0, 4000, 13000, 34000, 37000, 42000, 44000]);
  for (const entry of entries) {
    assert.deepEqual(Object.keys(entry).sort(), ["browser", "device", "event", "room", "seat", "t"]);
    assert.equal(entry.room, host.code);
  }
  const text = JSON.stringify(entries);
  for (const secret of ["桌主阿南", "手機上的我", host.token, friend.token, "Mozilla", "iPhone OS", "18_5", "Mac OS X", "127.0.0.1"]) {
    assert.equal(text.includes(secret), false, `the log must not hold ${secret}`);
  }
});

test("log: left, left without a word, and back again", async () => {
  const t = table();
  const entries = [];
  t.store.log = (entry) => entries.push(entry);
  const host = await t.run({ op: "create", name: "A", pace: 0 }, MAC_SAFARI);
  const friend = await t.run({ op: "join", code: host.code, name: "B" }, ANDROID);
  entries.length = 0;

  // The friend's page says it is closing; the same token comes back later.
  clock += 1000;
  await t.run({ op: "leave", code: host.code, token: friend.token }, ANDROID);
  clock += 30000;
  await t.run({ op: "sync", code: host.code, token: host.token }, MAC_SAFARI);
  const back = await t.run({ op: "join", code: host.code, token: friend.token }, ANDROID);
  assert.equal(back.you, 1);
  // Then it goes quiet without saying so (the phone locked), and comes back again.
  for (let i = 0; i < 5; i += 1) {
    clock += 2000;
    await t.run({ op: "sync", code: host.code, token: host.token }, MAC_SAFARI);
  }
  await t.run({ op: "sync", code: host.code, token: friend.token }, ANDROID);

  assert.deepEqual(entries.map((e) => [e.event, e.seat, e.device, e.browser]), [
    ["left", 1, null, null],
    ["rejoined", 1, "phone", "Chrome"],
    ["left_silent", 1, null, null],
    ["rejoined", 1, "phone", "Chrome"],
  ]);
  assert.equal(Date.parse(entries[1].t) - Date.parse(entries[0].t), 30000, "away for thirty seconds");
});

test("log: first move of each seat in a hand, and the end of the hand", async () => {
  const r = await rigged([EAST, READY, NOTHING_TOO, NOTHING]);
  const entries = [];
  r.store.log = (entry) => entries.push(entry);
  r.room.moved = new Set();
  await throw5p(r);
  await r.friend({ op: "act", action: { type: "win" } });
  assert.deepEqual(entries.map((e) => [e.event, e.seat]), [["first_move", 0], ["first_move", 1], ["hand_over", null]]);
});

test("log: only the named steps are taken, and the two that need a seat need its token", async () => {
  const t = table();
  const entries = [];
  t.store.log = (entry) => entries.push(entry);
  const host = await t.run({ op: "create", name: "A", pace: 0 });
  entries.length = 0;
  assert.equal((await t.post({ op: "mark", code: host.code, event: "invite_shown" })).status, 403);
  assert.equal((await t.post({ op: "mark", code: host.code, token: "0".repeat(32), event: "link_copied" })).status, 403);
  assert.equal((await t.post({ op: "mark", code: host.code, token: host.token, event: "anything else" })).status, 400);
  assert.equal((await t.post({ op: "mark", code: host.code, token: host.token, event: "constructor" })).status, 400);
  assert.equal((await t.post({ op: "mark", code: "ZZZZZZ", event: "join_page_loaded" })).status, 404);
  assert.deepEqual(entries, []);
  // A room cannot be made to fill the log.
  for (let i = 0; i < 600; i += 1) await t.post({ op: "mark", code: host.code, event: "join_page_loaded" });
  assert.ok(entries.length <= 400, `${entries.length} entries`);
});

test("log: phone or desktop and the browser family, from the usual browsers", async () => {
  const t = table();
  const entries = [];
  t.store.log = (entry) => entries.push(entry);
  const host = await t.run({ op: "create", name: "A", pace: 0 });
  entries.length = 0;
  for (const agent of [IPHONE, ANDROID, MAC_CHROME, MAC_SAFARI, WIN_EDGE, FIREFOX, "curl/8.7.1", undefined]) {
    await t.run({ op: "mark", code: host.code, event: "join_page_loaded" }, agent);
  }
  assert.deepEqual(entries.map((e) => `${e.device} ${e.browser}`), ["phone Safari", "phone Chrome", "desktop Chrome", "desktop Safari", "desktop Edge", "desktop Firefox", "desktop other", "unknown unknown"]);
});

test("log: a store without a log works the same and keeps nothing", async () => {
  const t = table();
  const host = await t.run({ op: "create", name: "A", pace: 0 });
  assert.equal((await t.post({ op: "mark", code: host.code, token: host.token, event: "invite_shown" })).status, 200);
  assert.deepEqual(Object.keys(t.store), ["rooms"]);
});
