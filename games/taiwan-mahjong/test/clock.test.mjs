// The time limit, through `api()` with the clock in the test's hands. The room has no timers:
// a request that finds a limit run out (by the room's clock) makes the move.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { api, createStore, CLOCK, AWAY_MS } from "../room.mjs";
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

const EAST = "5p 99m EEE SSS WWW NNN ZZ";
const READY = "123m 456m 789m 123s 46p 77s";
const PAIR = "55p 147m 147s 258m 2s 8s 9p 1p";
const NOTHING = "258s 369s 369m 147p B F 1p 9p";

function table() {
  const store = createStore();
  const post = (body) => api(new Request("http://test/room", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), store);
  const run = async (body) => (await post(body)).json();
  return { store, post, run };
}

/**
 * A table with the opener in seat 0 and `guests` friends, a hand dealt, and the tiles replaced
 * by the given ones. `p[n]` sends requests as seat n.
 */
async function rigged({ hands = [EAST, PAIR, NOTHING, NOTHING], guests = 0, seconds, wall } = {}) {
  const t = table();
  const host = await t.run({ op: "create", name: "房主", seed: "clock-test", pace: 0, seconds });
  const people = [host];
  for (let i = 0; i < guests; i += 1) people.push(await t.run({ op: "join", code: host.code, name: `朋友${i + 1}` }));
  await t.run({ op: "start", code: host.code, token: host.token });
  const room = t.store.rooms.get(host.code);
  const game = createGame({ hands: hands.map(T), wall: wall ?? new Array(40).fill(one("B")) });
  room.game = game;
  room.clock = null;
  const as = (who) => {
    const send = (body) => t.run({ code: host.code, token: who.token, ...body });
    send.post = (body) => t.post({ code: host.code, token: who.token, ...body });
    send.token = who.token;
    return send;
  };
  const p = people.map(as);
  await p[0]({ op: "sync" }); // the clock for the rigged hand starts here
  /** Lets `ms` pass with the pages in `asking` polling every second, then once more at the end. */
  const wait = async (ms, asking = p) => {
    let view;
    for (let left = ms; left > 0; left -= 1000) {
      clock += Math.min(1000, left);
      for (const send of asking) view = await send({ op: "sync" });
    }
    return view;
  };
  return { ...t, code: host.code, room, game, p, as, wait };
}
const discards = (game, seat) => game.events.filter((e) => e.type === "discard" && e.seat === seat).map((e) => e.kind);
const turnOf = (view, seat) => view.clock.turns.find((t) => t.seat === seat);

test("the four choices, and 10 when nothing is said", async () => {
  const t = table();
  assert.deepEqual(CLOCK.choices, [6, 10, 15, 20]);
  assert.equal((await t.run({ op: "create", name: "A" })).clock.seconds, 10);
  assert.deepEqual(await t.run({ op: "options" }), { choices: [6, 10, 15, 20], seconds: 10 });
  const host = await t.run({ op: "create", name: "A" });
  const send = (body) => t.run({ code: host.code, token: host.token, ...body });
  for (const seconds of CLOCK.choices) assert.equal((await send({ op: "settings", seconds })).clock.seconds, seconds);
  for (const seconds of CLOCK.choices) assert.equal((await t.run({ op: "create", name: "A", seconds })).clock.seconds, seconds);
});

test("seconds that are not a choice are refused, at the table and at create", async () => {
  const t = table();
  const host = await t.run({ op: "create", name: "A" });
  for (const seconds of [0, 5, 7, 30, -6, "6", null, undefined, Infinity]) {
    assert.equal((await t.post({ op: "settings", code: host.code, token: host.token, seconds })).status, 400, `${seconds}`);
  }
  assert.equal((await t.run({ op: "sync", code: host.code, token: host.token })).clock.seconds, 10);
  assert.equal((await t.post({ op: "create", name: "A", seconds: 7 })).status, 400);
});

test("only whoever opened the table may change the limit: not another seat, not a guest in seat 0", async () => {
  const t = table();
  const host = await t.run({ op: "create", name: "房主" });
  const code = host.code;
  const guest = await t.run({ op: "join", code, name: "朋友" });
  assert.equal(guest.clock.host, false);
  assert.equal((await t.post({ op: "settings", code, token: guest.token, seconds: 6 })).status, 403);
  assert.equal((await t.post({ op: "settings", code, token: "0".repeat(32), seconds: 6 })).status, 403);

  // The opener leaves and comes back with the same token: still theirs to change.
  await t.run({ op: "leave", code, token: host.token });
  clock += 30000;
  await t.run({ op: "sync", code, token: guest.token });
  const back = await t.run({ op: "join", code, token: host.token });
  assert.deepEqual([back.you, back.clock.host], [0, true]);
  assert.equal((await t.run({ op: "settings", code, token: host.token, seconds: 15 })).clock.seconds, 15);

  // The opener is gone, the other chairs fill up, and a newcomer gets seat 0.
  await t.run({ op: "join", code, name: "三" });
  await t.run({ op: "join", code, name: "四" });
  await t.run({ op: "leave", code, token: host.token });
  const newcomer = await t.run({ op: "join", code, name: "新客人" });
  assert.equal(newcomer.you, 0);
  assert.equal(newcomer.clock.host, false);
  assert.equal((await t.post({ op: "settings", code, token: newcomer.token, seconds: 20 })).status, 403);
  assert.equal((await t.run({ op: "sync", code, token: newcomer.token })).clock.seconds, 15, "the table keeps its last setting");
});

test("the limit cannot be changed during a hand, and can between two", async () => {
  const r = await rigged();
  assert.equal((await r.p[0].post({ op: "settings", seconds: 6 })).status, 409);
  r.room.phase = "over";
  r.room.next = { dealer: 0, dealerStreak: 1, roundWind: 0 };
  assert.equal((await r.p[0]({ op: "settings", seconds: 6 })).clock.seconds, 6);
});

test("the view carries what is left in ms, and a table that has not changed still answers `same`", async () => {
  const r = await rigged();
  clock += 4000;
  const view = await r.p[0]({ op: "sync" });
  assert.deepEqual(turnOf(view, 0), { seat: 0, total: 20000, left: 16000 });
  clock += 1000;
  assert.deepEqual(await r.p[0]({ op: "sync", v: view.v }), { v: view.v, same: true });
});

test("the dealer's first move has ten more seconds, later moves do not", async () => {
  const r = await rigged();
  assert.equal(turnOf(await r.p[0]({ op: "sync" }), 0).total, 20000);
  await r.wait(20000);
  assert.equal(discards(r.game, 0).length, 0);
  await r.p[0]({ op: "act", action: { type: "discard", kind: one("5p") } });
  // Round the table and back to seat 0: the ordinary limit.
  let view;
  for (let i = 0; i < 50 && !(view = await r.p[0]({ op: "sync" })).clock.turns.length; i += 1) clock += 100;
  assert.equal(turnOf(view, 0).total, 10000);
});

test("a move sent in the last second counts; one past the grace does not", async () => {
  const r = await rigged({ guests: 1, seconds: 6 });
  await r.wait(16000 + CLOCK.graceMs); // the whole 16 s and the whole grace
  assert.equal(discards(r.game, 0).length, 0, "still waiting");
  const view = await r.p[0]({ op: "act", action: { type: "discard", kind: one("5p") } });
  assert.deepEqual(discards(r.game, 0), [one("5p")]);
  assert.equal(view.seats[0].auto, false);
  assert.equal(r.room.seats[0].strikes, 0);

  const late = await rigged({ guests: 1, seconds: 6 });
  await late.wait(16000 + CLOCK.graceMs);
  clock += 1;
  const answer = await late.p[0].post({ op: "act", action: { type: "discard", kind: one("5p") } });
  assert.equal(answer.status, 200, "no error: the page just gets the table as it is");
  assert.equal(late.room.seats[0].strikes, 1);
  assert.equal(discards(late.game, 0).length, 1, "one tile went, the room's choice");
});

test("running out on your own turn throws the tile just drawn", async () => {
  // Seat 0 throws, seat 1 has nothing to claim and draws the wall's first tile (白).
  const r = await rigged({ hands: [EAST, NOTHING, NOTHING, NOTHING], guests: 1 });
  await r.p[0]({ op: "act", action: { type: "discard", kind: one("5p") } });
  const view = await r.p[1]({ op: "sync" });
  assert.equal(view.game.turn, 1);
  assert.equal(view.game.drawn, one("B"));
  await r.wait(10000 + CLOCK.graceMs + 1);
  assert.deepEqual(discards(r.game, 1), [one("B")]);
});

test("after a pong there is no drawn tile: the computer player picks one", async () => {
  const r = await rigged({ guests: 1 });
  await r.p[0]({ op: "act", action: { type: "discard", kind: one("5p") } });
  const view = await r.p[1]({ op: "act", action: { type: "pong", kind: one("5p") } });
  assert.deepEqual([view.game.turn, view.game.drawn], [1, null]);
  const before = r.game.hands[1].slice();
  await r.wait(10000 + CLOCK.graceMs + 1);
  const [thrown] = discards(r.game, 1);
  assert.ok(before.includes(thrown), "a tile from the hand");
  assert.equal(discards(r.game, 1).length, 1);
});

test("the dealer's first move run out (no drawn tile): the computer player picks one", async () => {
  const r = await rigged({ guests: 1 });
  const before = r.game.hands[0].slice();
  await r.wait(20000 + CLOCK.graceMs + 1);
  assert.equal(discards(r.game, 0).length, 1);
  assert.ok(before.includes(discards(r.game, 0)[0]));
});

test("answering a discard: at most ten seconds whatever the setting, and running out is a pass", async () => {
  const r = await rigged({ guests: 1, seconds: 20 });
  await r.p[0]({ op: "act", action: { type: "discard", kind: one("5p") } });
  assert.equal(turnOf(await r.p[1]({ op: "sync" }), 1).total, 10000);
  await r.wait(10000 + CLOCK.graceMs);
  assert.equal(r.game.phase, "claim");
  await r.wait(1);
  assert.equal(r.game.events.some((e) => e.type === "pong"), false);
  assert.equal(r.game.turn, 1, "the pong was let go and seat 1 drew");
});

test("running out while able to win on a discard wins", async () => {
  const r = await rigged({ hands: [EAST, READY, NOTHING, NOTHING], guests: 1, seconds: 6 });
  await r.p[0]({ op: "act", action: { type: "discard", kind: one("5p") } });
  const view = await r.wait(6000 + CLOCK.graceMs + 1);
  assert.equal(view.phase, "over");
  assert.deepEqual([view.game.result.winner, view.game.result.from, view.game.result.selfDraw], [1, 0, false]);
});

test("running out while able to win by self-draw wins", async () => {
  const r = await rigged({ hands: [EAST, READY, NOTHING, NOTHING], guests: 1, wall: T("5p B B B B B B B B B B B B B B B B B B B") });
  await r.p[0]({ op: "act", action: { type: "discard", kind: one("E") } });
  assert.equal(r.game.turn, 1);
  const view = await r.wait(10000 + CLOCK.graceMs + 1);
  assert.equal(view.phase, "over");
  assert.deepEqual([view.game.result.winner, view.game.result.selfDraw], [1, true]);
});

/** Deals the table a new rigged position, seat `dealer` to discard. The seats keep their counts. */
function redeal(r, hands, dealer = 0) {
  r.game = createGame({ dealer, hands: hands.map(T), wall: new Array(40).fill(one("B")) });
  r.room.game = r.game;
  r.room.clock = null;
}

/** Seat 1 lets the time for a pong run out. */
async function letPongGo(r) {
  redeal(r, [EAST, PAIR, NOTHING, NOTHING]);
  await r.p[0]({ op: "act", action: { type: "discard", kind: one("5p") } });
  assert.equal(r.game.phase, "claim");
  await r.wait(6000 + CLOCK.graceMs + 1);
  assert.equal(r.game.phase, "act", "it was passed for them");
}

/** Seat 1 lets its own turn's time run out (the dealer's first move here, ten seconds longer). */
async function letTurnGo(r) {
  redeal(r, [NOTHING, "55p 147m 147s 258m 2s 8s 9p 1p 9m", NOTHING, NOTHING], 1);
  await r.p[0]({ op: "sync" });
  await r.wait(16000 + CLOCK.graceMs + 1);
  assert.equal(discards(r.game, 1).length, 1);
}

test("letting two chances to pong run out does not hand the seat to the computer", async () => {
  const r = await rigged({ guests: 1, seconds: 6 });
  await letPongGo(r);
  await letPongGo(r);
  assert.deepEqual([r.room.seats[1].strikes, r.room.seats[1].auto], [0, false]);
});

test("a discard let go between two run-out turns neither counts nor clears: the computer takes over", async () => {
  const r = await rigged({ guests: 1, seconds: 6 });
  await letTurnGo(r);
  assert.deepEqual([r.room.seats[1].strikes, r.room.seats[1].auto], [1, false]);
  await letPongGo(r);
  assert.deepEqual([r.room.seats[1].strikes, r.room.seats[1].auto], [1, false]);
  await letTurnGo(r);
  assert.deepEqual([r.room.seats[1].strikes, r.room.seats[1].auto], [2, true]);
});

/** Seat 1 runs out twice in a row and is handed to the computer. */
async function lapsedTwice() {
  const r = await rigged({ hands: [EAST, NOTHING, NOTHING, NOTHING], guests: 1, seconds: 6 });
  await r.p[0]({ op: "act", action: { type: "discard", kind: one("5p") } });
  await r.wait(6000 + CLOCK.graceMs + 1);
  assert.equal(r.room.seats[1].strikes, 1);
  assert.equal(r.room.seats[1].auto, false, "once is not enough");
  // Back round to seat 1: the AI seats and seat 0 play until it is its turn again.
  for (let i = 0; i < 100 && !(r.game.phase === "act" && r.game.turn === 1); i += 1) {
    const mine = await r.p[0]({ op: "sync" });
    if (mine.game.options.length) await r.p[0]({ op: "act", action: mine.game.options.find((o) => o.type === "pass") ?? mine.game.options.find((o) => o.type === "discard") });
    await r.p[1]({ op: "sync" });
  }
  assert.equal(r.game.turn, 1);
  const view = await r.wait(6000 + CLOCK.graceMs + 1);
  return { ...r, view };
}

test("two run-outs in a row: the computer plays the seat, shown to old pages as away", async () => {
  const r = await lapsedTwice();
  assert.equal(r.room.seats[1].auto, true);
  const view = await r.p[0]({ op: "sync" });
  assert.deepEqual([view.seats[1].away, view.seats[1].auto, view.seats[1].kind], [true, true, "human"]);
  assert.equal(view.clock.turns.some((t) => t.seat === 1), false, "no countdown for a seat the computer plays");
  // Its page's regular asking does not bring it back.
  await r.wait(8000);
  assert.equal(r.room.seats[1].auto, true);
});

test("`back` gives the seat back at once", async () => {
  const r = await lapsedTwice();
  const view = await r.p[1]({ op: "back" });
  assert.deepEqual([view.seats[1].away, view.seats[1].auto], [false, false]);
  assert.equal(r.room.seats[1].strikes, 0);
});

test("a page from before 1.1 gets the seat back with any act, even a refused one", async () => {
  const r = await lapsedTwice();
  const answer = await r.p[1].post({ op: "act", action: { type: "win" } }); // not legal, no `turn` field
  assert.ok([200, 409].includes(answer.status));
  assert.equal(r.room.seats[1].auto, false);
  assert.equal((await r.p[0]({ op: "sync" })).seats[1].away, false);
});

test("a page from before 1.1 gets the seat back with a hint, even a refused one", async () => {
  const r = await lapsedTwice();
  await r.p[1].post({ op: "hint" });
  assert.equal(r.room.seats[1].auto, false);
});

test("the act that is too late for the second run-out still returns the seat", async () => {
  const r = await rigged({ guests: 1, seconds: 6 });
  r.room.seats[0].strikes = 1;
  await r.wait(16000 + CLOCK.graceMs);
  clock += 1;
  await r.p[0]({ op: "act", action: { type: "discard", kind: one("5p") } });
  assert.equal(discards(r.game, 0).length, 1);
  assert.deepEqual([r.room.seats[0].auto, r.room.seats[0].strikes], [false, 0]);
});

test("a move of one's own ends the count of run-outs", async () => {
  const r = await rigged({ guests: 1 });
  r.room.seats[0].strikes = 1;
  await r.p[0]({ op: "act", action: { type: "discard", kind: one("5p") } });
  assert.equal(r.room.seats[0].strikes, 0);
});

test("a move meant for a decision that is over is dropped", async () => {
  const r = await rigged({ guests: 1 });
  const before = await r.p[0]({ op: "sync" });
  await r.p[0]({ op: "act", action: { type: "discard", kind: one("5p") }, turn: "1:0:claim" });
  assert.equal(discards(r.game, 0).length, 0);
  await r.p[0]({ op: "act", action: { type: "discard", kind: one("5p") }, turn: before.clock.id });
  assert.equal(discards(r.game, 0).length, 1);
});

test("nothing at all heard for a long time (the host slept): the time starts over, no hand is skipped", async () => {
  const r = await rigged({ guests: 1 });
  const events = r.game.events.length;
  clock += 3_600_000;
  const view = await r.p[0]({ op: "sync" });
  assert.equal(r.game.events.length, events, "nothing was played");
  assert.equal(r.room.seats[0].strikes, 0);
  assert.equal(turnOf(view, 0).left, 20000);
  // The same when the first one through the door is someone else: seat 0 is away (as before
  // 1.1), which is not running out of time.
  const s = await rigged({ guests: 1 });
  clock += 3_600_000;
  await s.p[1]({ op: "sync" });
  assert.equal(s.room.seats[0].strikes, 0);
  assert.equal(discards(s.game, 0).length, 1, "one move by the computer for the absent seat, not several turns");
});

test("a seat that drops off before its time is up is away, not timed out", async () => {
  const r = await rigged({ guests: 1 });
  await r.wait(5000);
  await r.wait(AWAY_MS + 12000, [r.p[1]]); // only the friend asks; seat 0 goes away
  assert.deepEqual([r.room.seats[0].away, r.room.seats[0].auto, r.room.seats[0].strikes], [true, false, 0]);
  assert.equal(discards(r.game, 0).length, 1, "the computer played the absent seat");
});

test("computer seats have no limit", async () => {
  const r = await rigged({ guests: 0 });
  await r.p[0]({ op: "act", action: { type: "discard", kind: one("5p") } });
  const view = await r.p[0]({ op: "sync" });
  assert.ok(view.clock.turns.every((t) => t.seat === 0));
});

test("size and time: every reply of whole hands stays under 60 KB and each request under 2 s", async () => {
  const t = table();
  let bytes = 0;
  let slowest = 0;
  const run = async (body) => {
    const from = performance.now();
    const text = await (await t.post(body)).text();
    slowest = Math.max(slowest, performance.now() - from);
    bytes = Math.max(bytes, Buffer.byteLength(text));
    return JSON.parse(text);
  };
  const host = await run({ op: "create", name: "十二個字的很長很長的名字", pace: 0 });
  const people = [host];
  for (const name of ["乙", "丙", "丁"]) people.push(await run({ op: "join", code: host.code, name: name.repeat(12) }));
  for (let hand = 0; hand < 3; hand += 1) {
    let view = await run({ op: "start", code: host.code, token: host.token });
    for (let i = 0; i < 1500 && view.phase === "playing"; i += 1) {
      for (const person of people) {
        const who = { code: host.code, token: person.token };
        view = await run({ op: "sync", ...who });
        if (view.phase !== "playing" || !view.game.options.length) continue;
        const { hint } = await run({ op: "hint", ...who });
        view = await run({ op: "act", ...who, action: hint.action, turn: view.clock.id });
      }
    }
    assert.equal(view.phase, "over");
  }
  console.log(`largest reply ${bytes} bytes, slowest request ${slowest.toFixed(1)} ms`);
  assert.ok(bytes < 60_000, `${bytes}`);
  assert.ok(slowest < 2000, `${slowest}`);
});
