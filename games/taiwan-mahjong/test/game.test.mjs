// The hand as a state machine, on rigged hands and walls. Expected tai are worked out by hand
// from docs/rules.md (see docs/tai-cases.md), not taken from the engine.

import test from "node:test";
import assert from "node:assert/strict";
import { parseTiles, isFlower } from "../engine/tiles.js";
import { seededShuffle } from "../engine/rng.js";
import { createGame, applyAction, legalActions, nextHand, remaining, viewFor, RESERVED } from "../engine/game.js";

const T = (text) => parseTiles(text);
const one = (text) => parseTiles(text)[0];
const filler = (n) => new Array(n).fill(one("B"));
const types = (state, seat) => legalActions(state, seat).map((a) => a.type);
const ids = (state) => state.result.score.items.map((it) => it.id).sort();
const discard = (state, seat, tile) => applyAction(state, seat, { type: "discard", kind: one(tile) });

test("deal: 17 and 16 tiles, flowers replaced, 144 tiles in all", () => {
  for (const seed of ["a", "b", "c", "d", "e"]) {
    const g = createGame({ seed, dealer: 2, shuffle: seededShuffle(seed) });
    assert.deepEqual(g.hands.map((h) => h.length), [16, 16, 17, 16]);
    assert.ok(g.hands.flat().every((k) => !isFlower(k)));
    const total = g.hands.flat().length + g.flowers.flat().length + remaining(g);
    assert.equal(total, 144);
    assert.equal(g.turn, 2);
    assert.deepEqual(createGame({ seed, dealer: 2, shuffle: seededShuffle(seed) }).hands, g.hands, "the same seed deals the same hands");
  }
});

// Seat 0 deals and discards 3m. Seat 1 can chow it, seat 2 can pong it, seat 3 can win on it.
function claimTable(seat1 = "12m 456p 789p 123s 4688s F") {
  return createGame({
    hands: [T("3m 99m EEE SSS WWW NNN ZZ"), T(seat1), T("33m 111p 222p 333p 55s 99s B"), T("45m 678m 999p 222s 66p 567p")],
    wall: filler(40),
  });
}

test("claims: the options each seat gets on a discard", () => {
  const g = discard(claimTable(), 0, "3m");
  assert.equal(g.phase, "claim");
  assert.deepEqual(types(g, 1), ["chow", "pass"]);
  assert.deepEqual(types(g, 2), ["pong", "pass"]);
  assert.deepEqual(types(g, 3), ["win", "pass"]);
  assert.deepEqual(types(g, 0), []);
});

test("claims: a win beats a pong and a chow, whatever the order of answers", () => {
  const g = discard(claimTable(), 0, "3m");
  applyAction(g, 1, { type: "chow", kind: one("3m"), tiles: T("12m") });
  assert.equal(g.phase, "claim", "still waiting for the seats that could take it");
  applyAction(g, 2, { type: "pong", kind: one("3m") });
  assert.equal(g.phase, "claim");
  applyAction(g, 3, { type: "win" });
  assert.equal(g.phase, "over");
  assert.equal(g.result.winner, 3);
  assert.equal(g.result.from, 0);
  // By hand: concealed 1, and the dealer discarded it 1. Two waits (3m, 6m); two concealed pongs only.
  assert.equal(g.result.score.total, 2);
  assert.deepEqual(ids(g), ["concealed", "dealer"]);
});

test("claims: a pong beats a chow; the claimer discards without drawing", () => {
  const g = discard(claimTable(), 0, "3m");
  applyAction(g, 3, { type: "pass" });
  applyAction(g, 1, { type: "chow", kind: one("3m"), tiles: T("12m") });
  applyAction(g, 2, { type: "pong", kind: one("3m") });
  assert.equal(g.phase, "act");
  assert.equal(g.turn, 2);
  assert.deepEqual(g.melds[2].map((m) => [m.type, m.kind, m.from]), [["pong", one("3m"), 0]]);
  assert.equal(g.hands[2].length, 14);
  assert.ok(types(g, 2).every((t) => t === "discard"), "no win or kong right after a pong");
  assert.equal(g.discards[0][0].claimedBy, 2);
});

test("claims: the chow goes through when the others pass", () => {
  const g = discard(claimTable(), 0, "3m");
  applyAction(g, 1, { type: "chow", kind: one("3m"), tiles: T("12m") });
  applyAction(g, 3, { type: "pass" });
  applyAction(g, 2, { type: "pass" });
  assert.equal(g.turn, 1);
  assert.deepEqual(g.melds[1].map((m) => [m.type, m.kind]), [["chow", one("1m")]]);
  assert.equal(g.hands[1].length, 14);
});

test("claims: everyone passes and the next seat draws", () => {
  const g = discard(claimTable(), 0, "3m");
  for (const seat of [1, 2, 3]) applyAction(g, seat, { type: "pass" });
  assert.equal(g.phase, "act");
  assert.equal(g.turn, 1);
  assert.equal(g.hands[1].length, 17);
  assert.equal(g.drawn, one("B"));
});

test("claims: two seats can win, only the one nearest the discarder does", () => {
  const ready = "12m 456p 789p 123s 456s 77s";
  let g = discard(claimTable(ready), 0, "3m");
  assert.deepEqual(types(g, 1), ["win", "chow", "pass"]);
  applyAction(g, 3, { type: "win" });
  assert.equal(g.phase, "claim", "seat 1 is nearer and has not answered");
  applyAction(g, 1, { type: "win" });
  assert.equal(g.result.winner, 1);

  g = discard(claimTable(ready), 0, "3m");
  applyAction(g, 3, { type: "win" });
  applyAction(g, 1, { type: "pass" });
  assert.equal(g.result.winner, 3, "the nearer seat passed");
});

test("chow: only the next seat, and every way to take the tile", () => {
  const g = createGame({
    hands: [T("4m 99m EEE SSS WWW NNN ZZ"), T("2356m 111p 999p 111s 999s"), T("2356m 22p 88p 22s 88s FFF B"), T("147p 258s 369m 147s 258p F")],
    wall: filler(40),
  });
  discard(g, 0, "4m");
  const chows = legalActions(g, 1).filter((a) => a.type === "chow").map((a) => a.tiles);
  assert.deepEqual(chows, [T("23m"), T("35m"), T("56m")]);
  assert.deepEqual(types(g, 2), [], "seat 2 holds the same tiles but is not next");
});

test("concealed kong: replacement from the end of the wall, and a win on it", () => {
  const g = createGame({
    hands: [T("1111p 234m 567m 234s 567s 9s"), T("147m 258m 369p 147s 258s E"), T("147m 258m 369p 147s 258s S"), T("147m 258m 369p 147s 258s W")],
    wall: [...filler(30), one("9s")],
  });
  assert.ok(types(g, 0).includes("ckong"));
  assert.ok(!types(g, 0).includes("win"));
  applyAction(g, 0, { type: "ckong", kind: one("1p") });
  assert.equal(g.phase, "act", "a concealed kong cannot be robbed");
  assert.equal(g.drawn, one("9s"));
  assert.equal(g.replacement, true);
  assert.deepEqual(viewFor(g, 1).players[0].melds, [{ type: "ckong", kind: null, from: 0 }], "others do not see its face");
  applyAction(g, 0, { type: "win" });
  // By hand: dealer 1, concealed self-draw 3 (a concealed kong keeps it concealed),
  // replacement tile 1, single wait on 9s 1. Not a heavenly hand: the kong came first.
  assert.equal(g.result.score.total, 6);
  assert.deepEqual(ids(g), ["concealedSelfDraw", "dealer", "replacement", "singleWait"]);
});

test("exposed kong from a discard: three in hand, then a replacement tile", () => {
  const g = createGame({
    hands: [T("5p 123m 456m 789m 123s 456s 7s"), T("147m 258m 369p 147s 258s E"), T("555p 111m 999m 222s 888s 3p"), T("36m 2288m 333s 999s 6s BBB")],
    wall: [...filler(30), one("E")],
  });
  discard(g, 0, "5p");
  assert.deepEqual(types(g, 2), ["kong", "pong", "pass"]);
  applyAction(g, 2, { type: "kong", kind: one("5p") });
  assert.equal(g.turn, 2);
  assert.deepEqual(g.melds[2].map((m) => m.type), ["kong"]);
  assert.equal(g.drawn, one("E"));
  assert.equal(g.hands[2].length, 14);
});

// Seat 2 pongs the dealer's 5p, later draws the fourth and adds it. Seat 1 waits on 5p.
function robTable() {
  const g = createGame({
    hands: [T("5p 123m 456m 789m 123s 456s 7s"), T("46p EEE SSS WWW ZZZ FF"), T("55p 111m 999m 222s 888s 39p"), T("BBB 33m 66m 999s 36s 28m 48s")],
    wall: [one("N"), one("N"), one("N"), one("5p"), ...filler(30), one("1p")],
  });
  discard(g, 0, "5p");
  applyAction(g, 1, { type: "pass" });
  applyAction(g, 2, { type: "pong", kind: one("5p") });
  discard(g, 2, "3p");
  for (const seat of [3, 0, 1]) discard(g, seat, "N");
  assert.equal(g.turn, 2);
  assert.equal(g.drawn, one("5p"));
  return g;
}

test("robbing a kong: the added tile can be won, and the kong does not happen", () => {
  const g = robTable();
  assert.ok(types(g, 2).includes("akong"));
  applyAction(g, 2, { type: "akong", kind: one("5p") });
  assert.equal(g.phase, "rob");
  assert.deepEqual(types(g, 1), ["win", "pass"]);
  applyAction(g, 1, { type: "win" });
  assert.equal(g.result.winner, 1);
  assert.equal(g.result.from, 2);
  assert.deepEqual(g.melds[2].map((m) => m.type), ["pong"]);
  // By hand, for 456p EEE SSS WWW ZZZ FF, South seat in the East round: concealed 1, robbing a
  // kong 1, round wind 1, seat wind 1, dragon pong 1, half flush 4, four concealed pongs 5
  // (the 5p sits in the chow), single wait 1. Seat 2 is not the dealer.
  assert.equal(g.result.score.total, 15);
  assert.deepEqual(ids(g), ["concealed", "dragon", "fourConcealed", "halfFlush", "robKong", "roundWind", "seatWind", "singleWait"]);
});

test("added kong: when nobody robs it, it becomes a kong and a replacement is drawn", () => {
  const g = robTable();
  applyAction(g, 2, { type: "akong", kind: one("5p") });
  applyAction(g, 1, { type: "pass" });
  assert.equal(g.phase, "act");
  assert.equal(g.turn, 2);
  assert.deepEqual(g.melds[2].map((m) => [m.type, m.added]), [["kong", true]]);
  assert.equal(g.drawn, one("1p"));
  assert.equal(g.replacement, true);
});

test("flower on a draw: shown, and replaced from the end of the wall", () => {
  const g = createGame({
    hands: [T("5p 123m 456m 789m 123s 456s 7s"), T("147m 258m 369p 147s 258s E"), T("147m 258m 369p 147s 258s S"), T("147m 258m 369p 147s 258s W")],
    wall: [one("f3"), ...filler(30), one("2p"), one("g1")],
  });
  discard(g, 0, "7s");
  assert.equal(g.turn, 1);
  assert.deepEqual(g.flowers[1], T("f3 g1"), "the replacement was a flower too");
  assert.equal(g.drawn, one("2p"));
  assert.equal(g.replacement, true);
  assert.equal(g.hands[1].length, 17);
});

// Everyone draws and throws one tile, then seat 1 draws the last tile (16 are left after it).
function lastTable(lastTile, seat1 = "123m 456m 789m 123p 44p 78s") {
  const g = createGame({
    hands: [T("N 258m 369p 147s 258s 369s 1m"), T(seat1), T("22s EEE SSS WWW Z FFF 9m"), T("13s 456s 789s 555p 666p 77p")],
    wall: [...filler(4), one(lastTile), ...filler(RESERVED)],
  });
  discard(g, 0, "N");
  for (const seat of [1, 2, 3, 0]) discard(g, seat, "B");
  assert.equal(g.turn, 1);
  assert.equal(g.lastTile, true);
  assert.equal(remaining(g), RESERVED);
  return g;
}

test("last tile: self-draw on it", () => {
  const g = lastTable("9s");
  applyAction(g, 1, { type: "win" });
  // By hand: concealed self-draw 3, last tile 1. Five chows, but self-drawn, so no all-chows.
  assert.equal(g.result.score.total, 4);
  assert.deepEqual(ids(g), ["concealedSelfDraw", "lastDraw"]);
  assert.equal(g.result.score.vsDealer, 1);
});

test("last tile: the discard after it can only be won, not ponged", () => {
  const g = lastTable("E", "123m 456m 789m 123p 44p 27s");
  discard(g, 1, "2s");
  assert.deepEqual(types(g, 2), [], "seat 2 holds a pair of 2s and gets no pong");
  assert.deepEqual(types(g, 3), ["win", "pass"]);
  applyAction(g, 3, { type: "win" });
  // By hand: concealed 1, last discard 1, single wait (middle 2s) 1.
  assert.equal(g.result.score.total, 3);
  assert.deepEqual(ids(g), ["concealed", "lastDiscard", "singleWait"]);
});

test("draw game: 16 tiles left and nobody wins; the dealer stays with one more streak", () => {
  const g = lastTable("E", "123m 456m 789m 123p 44p 27s");
  discard(g, 1, "E");
  assert.equal(g.phase, "over");
  assert.deepEqual(g.result, { type: "draw" });
  assert.equal(remaining(g), RESERVED);
  assert.deepEqual(nextHand(g), { dealer: 0, dealerStreak: 1, roundWind: 0 });
});

test("heavenly hand: the dealer's dealt tiles are a win", () => {
  const g = createGame({
    hands: [T("123m 456m 234p 678p 99s 555s"), T("147m 258m 369p 147s 258s E"), T("147m 258m 369p 147s 258s S"), T("147m 258m 369p 147s 258s W")],
    wall: filler(40),
  });
  applyAction(g, 0, { type: "win" });
  assert.equal(g.result.score.total, 25); // heavenly 24, dealer 1
  assert.deepEqual(ids(g), ["dealer", "heavenly"]);
});

function earthlyTable(wallHead) {
  return createGame({
    hands: [T("N 258m 369p 147s 258s 36s 11m"), T("123m 456m 789m 123p 44p 78s"), T("NN 147m 258m 369p 147s 25s"), T("147m 258m 369p 147s 258s W")],
    wall: [...wallHead, ...filler(40)],
  });
}

test("earthly hand: a non-dealer wins on the first draw, with no claim before it", () => {
  const g = earthlyTable([one("9s")]);
  discard(g, 0, "3s");
  assert.equal(g.turn, 1);
  applyAction(g, 1, { type: "win" });
  assert.equal(g.result.score.total, 16);
  assert.deepEqual(ids(g), ["earthly"]);
  assert.equal(g.result.score.vsDealer, 1);
});

test("not an earthly hand once someone has claimed a tile", () => {
  const g = earthlyTable([one("B"), one("B"), one("9s")]);
  discard(g, 0, "N");
  applyAction(g, 2, { type: "pong", kind: one("N") });
  discard(g, 2, "2s");
  discard(g, 3, "B");
  discard(g, 0, "B");
  assert.equal(g.turn, 1);
  assert.equal(g.discards[1].length, 0, "still seat 1's first draw");
  applyAction(g, 1, { type: "win" });
  // By hand: concealed self-draw 3 and nothing else (five chows, but self-drawn).
  assert.equal(g.result.score.total, 3);
  assert.deepEqual(ids(g), ["concealedSelfDraw"]);
});

test("illegal moves are refused", () => {
  const g = claimTable();
  assert.throws(() => discard(g, 1, "1m"), /illegal/, "not this seat's turn");
  assert.throws(() => discard(g, 0, "1p"), /illegal/, "a tile that is not in the hand");
  assert.throws(() => applyAction(g, 0, { type: "win" }), /illegal/, "not a winning hand");
  discard(g, 0, "3m");
  assert.throws(() => applyAction(g, 2, { type: "chow", kind: one("3m"), tiles: T("12m") }), /illegal/, "a chow from across the table");
  assert.throws(() => applyAction(g, 0, { type: "pass" }), /illegal/, "the discarder has nothing to answer");
  applyAction(g, 3, { type: "pass" });
  assert.throws(() => applyAction(g, 3, { type: "win" }), /illegal/, "already answered");
});

test("next hand: the dealer keeps the deal on a win, passes it otherwise, and the round wind turns", () => {
  const at = (dealer, result, streak = 0, roundWind = 0) => nextHand({ dealer, dealerStreak: streak, roundWind, result });
  assert.deepEqual(at(1, { type: "win", winner: 1 }, 2), { dealer: 1, dealerStreak: 3, roundWind: 0 });
  assert.deepEqual(at(1, { type: "win", winner: 3 }, 2), { dealer: 2, dealerStreak: 0, roundWind: 0 });
  assert.deepEqual(at(3, { type: "win", winner: 0 }), { dealer: 0, dealerStreak: 0, roundWind: 1 });
  assert.deepEqual(at(3, { type: "win", winner: 0 }, 0, 3), { dealer: 0, dealerStreak: 0, roundWind: 0 });
});

test("view: a seat sees its own tiles and only counts of the others", () => {
  const g = createGame({ seed: "view", shuffle: seededShuffle("view") });
  const view = viewFor(g, 1);
  assert.equal(view.players[1].hand.length, 16);
  assert.deepEqual(view.players.filter((p) => p.seat !== 1).map((p) => p.hand), [null, null, null]);
  assert.deepEqual(view.players.map((p) => p.count), [17, 16, 16, 16]);
  assert.equal(view.drawn, null);
  assert.deepEqual(view.options, []);
  assert.ok(!JSON.stringify(view).includes('"wall":['), "the wall itself is never in a view");
});
