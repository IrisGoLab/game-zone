// Room tests through `api()` itself: no server, no browser, no network.
//   node verify.mjs
// Two people and two AI seats play one whole seeded hand; then one person's page goes away
// mid-hand, the AI plays the seat, and the same token takes it back.

import assert from "node:assert/strict";
import { api, createStore, AWAY_MS } from "./room.mjs";
import { chooseAction } from "./ai/player.js";
import { makeRng, seededShuffle } from "./engine/rng.js";
import { createGame } from "./engine/game.js";

const store = createStore();
store.testShuffle = seededShuffle; // the checks below replay known hands; no server sets this
const post = (body, headers = {}) => api(new Request("http://test/room", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }), store);
const run = async (body) => (await post(body)).json();

// The clock is ours, so "six seconds without a request" needs no waiting.
const realNow = Date.now;
let clock = realNow();
Date.now = () => clock;

// ── Rooms, seats and codes ───────────────────────────────────────────────────
const host = await run({ op: "create", name: "房主", seed: "verify-5", pace: 0 });
assert.match(host.code, /^[A-HJ-NP-Z2-9]{6}$/);
assert.equal(host.you, 0);
assert.equal(host.phase, "lobby");
assert.deepEqual(host.seats.map((s) => s.kind), ["human", "ai", "ai", "ai"]);

const friend = await run({ op: "join", code: host.code.toLowerCase(), name: "朋友" });
assert.equal(friend.you, 1, "the friend takes the next seat");
assert.notEqual(friend.token, host.token);
assert.ok(!JSON.stringify(friend).includes(host.token), "nobody is sent another seat's token");

assert.equal((await post({ op: "join", code: "ZZZZZZ", name: "x" })).status, 404);
assert.equal((await post({ op: "join", code: "nope", name: "x" })).status, 400);
assert.equal((await post({ op: "sync", code: host.code, token: "0".repeat(32) })).status, 403);
assert.equal((await post({ op: "sync", code: host.code })).status, 403);
assert.equal((await post({ op: "create" }, { origin: "http://evil.example" })).status, 403, "another site's page is refused");
assert.equal((await post({ op: "create" }, { origin: "null" })).status, 403);
assert.equal((await api(new Request("http://test/room"), store)).status, 405);
assert.equal((await post({ op: "create", name: "x".repeat(5000) })).status, 400, "an oversized request is refused");
const named = await run({ op: "create", name: "<b>阿明</b>\u0007", pace: 0 });
assert.equal(named.seats[0].name, "b 阿明 /b", "names are cleaned");
console.log("PASS • create, join by code, tokens kept private, bad codes, wrong origin, oversized and unclean input");

// ── One whole hand: two people, two AI seats ─────────────────────────────────
// The two people play what the rule-based player would play, each with their own seeded rng,
// so the hand can be replayed. Each only ever sees their own seat's view.
const players = [
  { ...host, rng: makeRng("verify-5/human/0") },
  { ...friend, rng: makeRng("verify-5/human/1") },
];
let view = await run({ op: "start", code: host.code, token: host.token });
assert.equal(view.phase, "playing");
assert.equal(view.game.players[0].hand.length, 17);
assert.deepEqual(view.game.players.slice(1).map((p) => p.hand), [null, null, null], "other hands are not sent");
assert.equal((await post({ op: "start", code: host.code, token: friend.token })).status, 409, "no second deal while a hand is on");

async function playOut(until = () => false) {
  let moves = 0;
  for (let guard = 0; guard < 600; guard += 1) {
    let progressed = false;
    for (const p of players) {
      const mine = await run({ op: "sync", code: host.code, token: p.token });
      if (mine.phase !== "playing") return mine;
      if (until(mine)) return mine;
      if (mine.game.options.length === 0) continue;
      const { action } = chooseAction(mine.game, p.rng);
      const answer = await post({ op: "act", code: host.code, token: p.token, action });
      assert.equal(answer.status, 200);
      moves += 1;
      progressed = true;
    }
    assert.ok(progressed, "someone can always move");
  }
  throw new Error(`the hand did not end after ${moves} moves`);
}

view = await playOut();
assert.equal(view.phase, "over");
const result = view.game.result;
console.log(`PASS • one full hand through the room: ${result.type === "win" ? `seat ${result.winner} wins, ${result.score.total} tai (${result.score.items.map((i) => i.zh).join("、") || "無台"})` : "draw"}`);
// The hand this seed plays, checked by hand against docs/rules.md (docs/tai-cases.md, "verify-5"):
// North (seat 3) wins on the dealer's 7s with a pong of 發; concealed 66m 789m 789p 123s 56s
// + 7s. Dragon pong 1; the dealer threw the winning tile, so 莊家 1. 56s waits on 4s and 7s,
// the hand is open and has a pong: nothing else. 2 tai.
// If the rule-based player changes, this hand changes and has to be worked out again.
assert.deepEqual(
  { type: result.type, winner: result.winner, from: result.from, winTile: result.winTile, selfDraw: result.selfDraw, tai: result.score.total, items: result.score.items.map((i) => i.id).sort() },
  { type: "win", winner: 3, from: 0, winTile: 24, selfDraw: false, tai: 2, items: ["dealer", "dragon"] },
);
assert.deepEqual(result.concealed, [5, 5, 6, 7, 8, 15, 16, 17, 18, 19, 20, 22, 23, 24]);
assert.deepEqual(view.game.players[3].melds.map((m) => [m.type, m.kind]), [["pong", 32]]);
assert.deepEqual(view.game.players[3].flowers, [39], "蘭 is flower 2; North is the fourth seat");
assert.ok(view.game.players.every((p) => Array.isArray(p.hand)), "all hands are shown when the hand is over");
assert.equal((await post({ op: "act", code: host.code, token: host.token, action: { type: "pass" } })).status, 409);

// An illegal move is refused and changes nothing.
view = await run({ op: "start", code: host.code, token: friend.token });
assert.equal(view.hand, 2);
const before = (await run({ op: "sync", code: host.code, token: host.token })).v;
assert.equal((await post({ op: "act", code: host.code, token: host.token, action: { type: "discard", kind: 41 } })).status, 409);
assert.equal((await post({ op: "act", code: host.code, token: host.token, action: { type: "win" } })).status, 409);
assert.equal((await run({ op: "sync", code: host.code, token: host.token, v: before })).same, true);
console.log("PASS • illegal moves refused, an unchanged table answers `same`");

// ── Drop and rejoin ──────────────────────────────────────────────────────────
// The friend's page goes quiet mid-hand. After AWAY_MS the seat is the AI's; the hand goes on.
view = await playOut((mine) => mine.game.players.reduce((n, p) => n + p.discards.length, 0) >= 8);
assert.equal(view.phase, "playing");
const friendDiscardsBefore = view.game.players[1].discards.length;
players.pop(); // only the host keeps asking
clock += AWAY_MS + 1;
view = await run({ op: "sync", code: host.code, token: host.token });
assert.equal(view.seats[1].away, true);
assert.equal(view.seats[1].kind, "human", "the seat is kept for its player");
view = await playOut((mine) => mine.game.players[1].discards.length >= friendDiscardsBefore + 3);
assert.ok(view.phase !== "playing" || view.game.players[1].discards.length >= friendDiscardsBefore + 3, "the AI played the empty seat");
console.log(`PASS • drop: seat 1 went quiet, the AI played ${view.game.players[1].discards.length - friendDiscardsBefore} of its turns and the hand went on`);

// A stranger cannot take a seat that is only away while AI seats are free.
const third = await run({ op: "join", code: host.code, name: "第三人" });
assert.equal(third.you, 2);
// The same token (the page's saved one) takes seat 1 back.
const back = await run({ op: "join", code: host.code, token: friend.token, name: "朋友" });
assert.equal(back.you, 1);
assert.equal(back.token, friend.token);
assert.equal(back.seats[1].away, false);
if (back.phase === "playing") assert.equal(back.game.players[1].hand.length, back.game.players[1].count, "and sees its own tiles again");
console.log("PASS • rejoin: the saved token took seat 1 back; a new player got a free AI seat instead");

// `leave` (the page closing) frees the seat at once, without waiting for the timeout.
await run({ op: "leave", code: host.code, token: third.token });
view = await run({ op: "sync", code: host.code, token: host.token });
assert.equal(view.seats[2].away, true);

// A full room: four present players, a fifth is refused; a gone player's seat can be taken.
const full = await run({ op: "create", name: "A", pace: 0 });
const others = [];
for (const name of ["B", "C", "D"]) others.push(await run({ op: "join", code: full.code, name }));
assert.deepEqual(others.map((o) => o.you), [1, 2, 3]);
assert.equal((await post({ op: "join", code: full.code, name: "E" })).status, 409);
await run({ op: "leave", code: full.code, token: others[1].token });
const e = await run({ op: "join", code: full.code, name: "E" });
assert.equal(e.you, 2);
assert.equal((await post({ op: "sync", code: full.code, token: others[1].token })).status, 403, "the old token no longer has a seat");
console.log("PASS • full room refused, a gone player's seat goes to the next joiner");

// ── The seeded hand is the one the simulator plays ───────────────────────────
// A room's hand N is dealt from the seed "<room seed>/N", which is what sim.mjs replays.
const solo = await run({ op: "create", name: "S", seed: "verify-solo", pace: 0 });
const dealt = await run({ op: "start", code: solo.code, token: solo.token });
assert.deepEqual(dealt.game.players[0].hand, createGame({ seed: "verify-solo/1", shuffle: seededShuffle("verify-solo/1") }).hands[0]);
console.log("PASS • a room's seed deals the same tiles as the simulator");

// ── Hint ─────────────────────────────────────────────────────────────────────
const hint = await run({ op: "hint", code: solo.code, token: solo.token });
assert.match(hint.hint.text, /^(打|槓|可以胡牌)/);
assert.ok(dealt.game.options.some((o) => o.type === hint.hint.action.type));
const again = await run({ op: "hint", code: solo.code, token: solo.token });
assert.deepEqual(again, hint, "asking twice gives the same hint and changes nothing");
console.log(`PASS • hint: "${hint.hint.text}"`);

Date.now = realNow;
