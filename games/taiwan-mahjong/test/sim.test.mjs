// Whole hands played by four rule-based seats: the tiles are conserved, a declared win is
// a win by an independent check, and a seed replays the same hand.

import test from "node:test";
import assert from "node:assert/strict";
import { playHand } from "../sim.mjs";
import { remaining } from "../engine/game.js";
import { fullSet, PLAY_KINDS, ALL_KINDS } from "../engine/tiles.js";

/** Every tile is somewhere: the wall, a hand, a meld, a flower row or a discard nobody took. */
function tileCensus(state) {
  const counts = new Array(ALL_KINDS).fill(0);
  for (let i = state.head; i < state.tail; i += 1) counts[state.wall[i]] += 1;
  for (const hand of state.hands) for (const k of hand) counts[k] += 1;
  for (const flowers of state.flowers) for (const k of flowers) counts[k] += 1;
  for (const river of state.discards) for (const d of river) if (d.claimedBy === undefined) counts[d.kind] += 1;
  for (const melds of state.melds) {
    for (const m of melds) {
      if (m.type === "chow") for (const k of [m.kind, m.kind + 1, m.kind + 2]) counts[k] += 1;
      else counts[m.kind] += m.type === "pong" ? 3 : 4;
    }
  }
  return counts;
}

const EXPECTED = (() => {
  const counts = new Array(ALL_KINDS).fill(0);
  for (const k of fullSet()) counts[k] += 1;
  return counts;
})();

/** A win checked without the engine's own decomposition: brute force over sets and a pair. */
function bruteWin(tiles) {
  const counts = new Array(PLAY_KINDS).fill(0);
  for (const k of tiles) counts[k] += 1;
  const rest = (c, left) => {
    if (left === 0) return true;
    const i = c.findIndex((n) => n > 0);
    if (c[i] >= 3) {
      c[i] -= 3;
      const ok = rest(c, left - 3);
      c[i] += 3;
      if (ok) return true;
    }
    if (i < 27 && i % 9 <= 6 && c[i + 1] && c[i + 2]) {
      c[i] -= 1; c[i + 1] -= 1; c[i + 2] -= 1;
      const ok = rest(c, left - 3);
      c[i] += 1; c[i + 1] += 1; c[i + 2] += 1;
      if (ok) return true;
    }
    return false;
  };
  for (let pair = 0; pair < PLAY_KINDS; pair += 1) {
    if (counts[pair] < 2) continue;
    counts[pair] -= 2;
    const ok = rest(counts, tiles.length - 2);
    counts[pair] += 2;
    if (ok) return true;
  }
  return false;
}

test("300 seeded hands: tiles are conserved after every action and every win is a win", () => {
  let wins = 0;
  let draws = 0;
  for (let i = 0; i < 300; i += 1) {
    // A wrongly claimed discard would show up here as a missing or extra tile. The winning
    // discard is the exception: it is marked taken and sits in the result, not in a hand.
    const check = (state) => {
      const census = tileCensus(state);
      const r = state.result;
      if (r?.type === "win" && !r.selfDraw) census[r.winTile] += r.robKong ? 0 : 1;
      assert.deepEqual(census, EXPECTED);
    };
    const { state } = playHand(`inv-${i}`, { dealer: i % 4, check });
    if (state.result.type === "draw") {
      draws += 1;
      assert.ok(remaining(state) <= 16);
      continue;
    }
    wins += 1;
    const r = state.result;
    assert.equal(r.concealed.length, 17 - 3 * state.melds[r.winner].length);
    assert.ok(bruteWin(r.concealed), `hand inv-${i} is a win`);
    assert.equal(r.score.items.reduce((sum, it) => sum + it.tai, 0), r.score.total);
    assert.ok(r.score.total >= 0);
  }
  assert.ok(wins > 150, `most hands end in a win (${wins} wins, ${draws} draws)`);
});

test("the same seed replays the same hand, action for action", () => {
  for (const seed of ["replay-1", "replay-2", "replay-3"]) {
    const a = playHand(seed).state;
    const b = playHand(seed).state;
    assert.deepEqual(a.events, b.events);
    assert.deepEqual(a.result, b.result);
    assert.notDeepEqual(a.events, playHand(seed + "x").state.events);
  }
});
