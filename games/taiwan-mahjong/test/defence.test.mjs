// The rule-based seat reading the table: who looks ready, which tiles are less likely to be
// won on, when it gives up a tile to stay safe, and when it leaves a discard alone to keep
// its hand concealed. The situations are built by hand; the comments say what a person
// looking at the same table would conclude.

import test from "node:test";
import assert from "node:assert/strict";
import { parseTiles, countsOf, PLAY_KINDS } from "../engine/tiles.js";
import { createGame, applyAction, viewFor } from "../engine/game.js";
import { chooseAction, explain } from "../ai/player.js";
import { readTable, dangerOf } from "../ai/defence.js";
import { shanten } from "../ai/shanten.js";
import { seededShuffle } from "../engine/rng.js";

const T = (text) => parseTiles(text);
const one = (text) => parseTiles(text)[0];
const filler = (n) => new Array(n).fill(one("B"));
const pong = (tile, from = 0) => ({ type: "pong", kind: one(tile), from, called: one(tile) });
const steady = () => 0.5;

/** What seat 0 can see of a table where only its own hand is known. */
function seenBy(view) {
  const seen = new Array(PLAY_KINDS).fill(0);
  for (const kind of view.players[view.seat].hand) seen[kind] += 1;
  for (const player of view.players) {
    for (const meld of player.melds) seen[meld.kind] += 3;
    for (const d of player.discards) if (d.claimedBy === undefined) seen[d.kind] += 1;
  }
  return seen;
}

/**
 * Seat 0 is to discard. Seat 1 (the next seat) has `sets` claimed pongs and has discarded
 * East, East and 1s. After its last discard, seat 2 threw 5s and seat 3 threw 4m.
 */
function table(mine, sets) {
  const g = createGame({ hands: [T(mine), T("1p"), T("1p"), T("1p")], wall: filler(60) });
  g.melds[1] = sets.map((tile) => pong(tile));
  g.hands[1] = new Array(16 - 3 * sets.length).fill(one("1p"));
  g.discards[1] = [{ kind: one("E"), seq: 1 }, { kind: one("E"), seq: 5 }, { kind: one("1s"), seq: 9 }];
  g.discards[2] = [{ kind: one("5s"), seq: 10 }];
  g.discards[3] = [{ kind: one("4m"), seq: 11 }];
  return g;
}
const SHOWN = ["3p", "7p", "B", "9m"]; // four claimed sets: one tile from a complete hand

test("reading: a seat with four claimed sets looks ready, a seat with none after three discards does not", () => {
  const view = viewFor(table("123m 456m 777m 22p 56p 89p 5s 9s", SHOWN), 0);
  const { threats } = readTable(view, seenBy(view));
  const next = threats.find((t) => t.seat === 1);
  assert.equal(next.where, 1, "seat 1 is the next seat");
  assert.ok(next.ready >= 0.6, `ready ${next.ready}`);
  const quiet = viewFor(table("123m 456m 777m 22p 56p 89p 5s 9s", []), 0);
  assert.ok(readTable(quiet, seenBy(quiet)).threats.find((t) => t.seat === 1).ready <= 0.05);
});

test("danger: less likely tiles, in the order a person would rank them", () => {
  // Seat 0 holds 9s, 5s, 1s, 4m, West and three Norths; the fourth North is in a river.
  const g = table("123m 456m 22p 56p 89p 5s 9s 1s W NNN", SHOWN);
  g.discards[3].push({ kind: one("N"), seq: 3 });
  const view = viewFor(g, 0);
  const t = readTable(view, seenBy(view));
  const risk = (tile) => t.threats.find((x) => x.seat === 1).risk[one(tile)];
  assert.equal(dangerOf(t, one("N")), 0, "all four Norths are in view: nobody can win on one");
  assert.ok(risk("5s") < risk("9s") / 5, "5s was thrown after seat 1's last discard and it did not win: it is not waiting on 5s now");
  assert.ok(risk("1s") < risk("9s"), "seat 1 threw 1s itself: less likely, though it may still win on it (no furiten)");
  assert.ok(risk("1s") > 0, "a seat's own discard is never counted as certain");
  assert.ok(risk("9s") < risk("6m"), "a 9 completes fewer shapes than a middle tile");
  assert.ok(risk("W") < risk("6m"), "an honor only completes a pair or a triplet");
  assert.ok(dangerOf(t, one("6m")) > 0.02 && dangerOf(t, one("6m")) < 0.3, `a live middle tile against one ready seat: ${dangerOf(t, one("6m"))}`);
});

test("danger: a seat whose claimed sets are all one suit is read as waiting in that suit", () => {
  const g = table("123m 456m 22p 56p 89p 5s 9s 1s W NNN", ["2p", "4p", "B"]);
  const view = viewFor(g, 0);
  const t = readTable(view, seenBy(view)).threats.find((x) => x.seat === 1);
  assert.equal(t.flush, 1, "its suited sets are both circles");
  assert.ok(t.risk[one("6m")] < t.risk[one("6p")], "a middle tile of another suit is less likely than one of its suit");
});

test("discard: with nobody near ready the hand throws its least useful tile", () => {
  // Three sets, a pair and two partial sets; 5s and 9s are loose. The 9 goes first.
  const view = viewFor(table("123m 456m 777m 22p 56p 89p 5s 9s", []), 0);
  const { action, reason } = chooseAction(view, steady);
  assert.deepEqual(action, { type: "discard", kind: one("9s") });
  assert.equal(reason.threat, undefined);
  assert.equal(reason.instead, undefined);
});

test("discard: when the next seat looks ready, the tile it just let go is thrown instead", () => {
  const view = viewFor(table("123m 456m 777m 22p 56p 89p 5s 9s", SHOWN), 0);
  const { action, reason } = chooseAction(view, steady);
  assert.deepEqual(action, { type: "discard", kind: one("5s") }, "5s costs the hand nothing more than 9s and was just passed");
  assert.equal(reason.instead.tile, one("9s"), "the hand alone would have thrown 9s");
  assert.equal(reason.threat.where, 1);
  assert.equal(reason.threat.safety, "passed");
  const text = explain(reason);
  assert.match(text, /先守/);
  assert.match(text, /下家看起來快聽牌了/);
  assert.match(text, /九條/);
});

test("discard: a hand far from ready breaks up its tiles rather than throw a live middle tile late in the wall", () => {
  // Seat 0 is four tiles from ready. Its favourite discard is a loose 5p nobody has shown.
  // Seat 1 has four sets down. The wall is nearly gone, so the hand has nothing to gain.
  const g = table("147m 258m 5p 369s 1s 5s 4m E W Z F", SHOWN);
  g.wall = filler(20);
  g.tail = g.wall.length;
  const view = viewFor(g, 0);
  const { action, reason } = chooseAction(view, steady);
  const t = readTable(view, seenBy(view));
  const thrown = dangerOf(t, action.kind);
  assert.ok(thrown <= 0.02, `it throws ${action.kind} with danger ${thrown}`);
  assert.ok(["passed", "own", "gone"].includes(reason.threat.safety), reason.threat.safety);
});

test("discard: a ready hand keeps pushing", () => {
  // Four sets, a pair and 56p: throwing the loose 6s leaves the hand waiting on 4p and 7p.
  const view = viewFor(table("123m 456m 777m 111s 22p 56p 6s", SHOWN), 0);
  const { action, reason } = chooseAction(view, steady);
  assert.deepEqual(action, { type: "discard", kind: one("6s") });
  assert.equal(reason.shanten, 0);
  assert.equal(reason.instead, undefined);
  assert.match(explain(reason), /值得拼/);
});

// Seat 0 discards 3m; seat 1 (next) holds 12m and may chow it.
function chowTable(seat1, wall, melds = []) {
  const g = createGame({ hands: [T("3m 99m EEE SSS WWW NNN ZZ"), T(seat1), T("147m 147p 147s 2m 5m 8m 2p 5p 8p N"), T("258m 258p 258s 6m 9m 3p 6p 9p F F")], wall: filler(wall) });
  g.melds[1] = melds;
  applyAction(g, 0, { type: "discard", kind: one("3m") });
  return g;
}

test("claim: a concealed hand early in the wall lets a chow go that only gets it ready", () => {
  // One tile from ready already; the chow would make it ready but open the hand.
  const g = chowTable("12m 456p 789s 678m 22s 3p 5p E", 80);
  assert.equal(shanten(countsOf(g.hands[1]), 5), 1);
  const { action, reason } = chooseAction(viewFor(g, 1), steady);
  assert.equal(action.type, "pass");
  assert.equal(reason.faster, true, "the chow would have brought it closer");
  assert.equal(reason.concealed, true);
  assert.match(explain(reason), /門清/);
});

test("claim: the same hand takes the chow once the wall is half gone", () => {
  const g = chowTable("12m 456p 789s 678m 22s 3p 5p E", 44);
  const { action, reason } = chooseAction(viewFor(g, 1), steady);
  assert.equal(action.type, "chow");
  assert.equal(reason.after, 0);
});

test("claim: a hand that is already open takes whatever brings it closer", () => {
  const g = chowTable("12m 789s 678m 22s 3p 5p E", 80, [pong("4p", 2)]);
  const { action } = chooseAction(viewFor(g, 1), steady);
  assert.equal(action.type, "chow");
});

test("claim: a chow that does not bring the hand closer is never taken", () => {
  // 123m is already a set in hand; taking 3m with its 1m and 2m leaves a loose 3m instead.
  const g = chowTable("123m 789s 22s 3p 5p 7p 9p E", 44, [pong("4p", 2)]);
  const { action, reason } = chooseAction(viewFor(g, 1), steady);
  assert.equal(action.type, "pass");
  assert.equal(reason.faster, false);
  assert.match(explain(reason), /不會更接近聽牌/);
});

test("claim: a pong that carries a tai is taken where the same step by a chow was let go", () => {
  // The same shape as the concealed hand above, one tile from ready early in the wall, but the
  // step to ready is a pong of red dragons: the set is worth a tai, so opening the hand pays.
  const g = createGame({ hands: [T("Z 99m EEE SSS WWW NNN 11p"), T("147m 147p 147s 2m 5m 8m 2p 5p 8p N"), T("ZZ 456p 789s 678m 22s 3p 5p E W"), T("258m 258p 258s 6m 9m 3p 6p 9p F F")], wall: filler(80) });
  applyAction(g, 0, { type: "discard", kind: one("Z") });
  const { action, reason } = chooseAction(viewFor(g, 2), steady);
  assert.deepEqual(action, { type: "pong", kind: one("Z") });
  assert.equal(reason.valued, true);
  assert.equal(reason.concealed, true);
  assert.match(explain(reason), /這組有台/);
});

// Seat 1 is two tiles from ready with one set claimed and 20 tiles left in the wall. A chow of
// 3m would bring it one tile closer, and every tile it holds is a live middle tile.
function lateChow(readySeats) {
  const g = chowTable("12m 456p 35s 57m 77p 6s 4m", 20, [pong("N", 2)]);
  const honors = () => "E S W E S W E".split(" ").map((tile, i) => ({ kind: one(tile), seq: i + 1 }));
  if (readySeats >= 1) {
    g.melds[3] = ["1p", "B", "F", "9s"].map((tile) => pong(tile));
    g.hands[3] = T("2p 2p 8p 8p");
    g.discards[3] = honors();
  }
  if (readySeats >= 2) {
    g.melds[2] = ["1s", "Z", "9m", "9p"].map((tile) => pong(tile));
    g.hands[2] = T("2p 2p 8p 8p");
    g.discards[2] = honors();
  }
  return g;
}

test("claim: with nobody near ready the late chow is taken", () => {
  const { action, reason } = chooseAction(viewFor(lateChow(0), 1), steady);
  assert.equal(action.type, "chow");
  assert.deepEqual([reason.before, reason.after], [2, 1]);
});

test("claim: no claim when the tile it would then have to throw is too dangerous", () => {
  for (const readySeats of [1, 2]) {
    const { action, reason } = chooseAction(viewFor(lateChow(readySeats), 1), steady);
    assert.equal(action.type, "pass", `${readySeats} ready seat(s)`);
    assert.equal(reason.faster, true, "the chow would have brought it closer");
    assert.equal(reason.risky, true);
    assert.match(explain(reason), /太危險/);
  }
});

test("hint text: every reason the player can give reads as a sentence", () => {
  for (const seed of ["h1", "h2", "h3"]) {
    const g = createGame({ seed, shuffle: seededShuffle(seed) });
    for (let step = 0; step < 400 && g.phase !== "over"; step += 1) {
      const seat = [0, 1, 2, 3].find((s) => viewFor(g, s).options.length > 0);
      const { action, reason } = chooseAction(viewFor(g, seat), steady);
      const text = explain(reason);
      assert.ok(text.length > 5 && !text.includes("undefined") && !text.includes("NaN"), text);
      applyAction(g, seat, action);
    }
  }
});
