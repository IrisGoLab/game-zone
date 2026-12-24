// Reading the table for danger: who looks ready, and which tiles they could win on.
//
//   ready(p)    how likely seat p is one tile from winning, from the sets it has claimed and
//               how many tiles it has discarded (a table measured by ai/calibrate.mjs)
//   risk(p, k)  if p is ready, how likely tile k is one of its winning tiles
//   danger(k)   1 - Π over the other seats of (1 - ready(p) × risk(p, k))
//
// Taiwanese rules have no furiten: a player may win on a tile they discarded earlier. So
// nothing here is "safe", only less likely:
//
//   - a tile with every other copy in view cannot complete anything (risk 0);
//   - a tile somebody discarded after p's own last discard: p's hand has not changed since
//     and p did not win on it, so p is not waiting on it now;
//   - a tile p discarded earlier is less likely, but p's hand may have changed since;
//   - the more copies of a tile and of its neighbours are in view, the fewer shapes wait on it;
//   - a seat whose claimed sets are all one suit is more likely waiting in that suit.

import { isSuited, suitOf, rankOf, PLAY_KINDS, WIND_START } from "../engine/tiles.js";

/**
 * How often a seat is ready right after its discard. Rows: claimed sets 0-5. Columns: its
 * discards so far, 1-3, 4-6, 7-9, 10-12, 13-15, 16-18, 19+. Measured with ai/calibrate.mjs
 * (800 hands of this player against itself); cells with too few samples follow their
 * neighbours. People may open their hands sooner or later than this player does.
 */
const READY = [
  [0.0, 0.03, 0.14, 0.29, 0.39, 0.4, 0.4],
  [0.01, 0.09, 0.24, 0.41, 0.5, 0.5, 0.5],
  [0.06, 0.15, 0.38, 0.56, 0.66, 0.66, 0.66],
  [0.2, 0.4, 0.51, 0.63, 0.72, 0.72, 0.75],
  [0.6, 0.8, 0.88, 0.95, 0.95, 0.95, 0.95],
  [0.9, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95],
];
/** How many different tiles a ready hand waits on, on average (ai/calibrate.mjs). */
const WAIT_KINDS = 1.58;
/**
 * The estimate came out low when checked against play: discards it rated at 3%, 6% and 11%
 * were winning tiles 4%, 10% and 16% of the time (300 hands). This brings it level.
 */
const UNDERRATED = 1.5;

const JUST_PASSED = 0.02;
const OWN_DISCARD = 0.4;
const FLUSH_IN = 1.4;
const FLUSH_OUT = 0.5;

/** How many shapes could be waiting on `kind`, given the copies of each tile not in view. */
function waitWeight(kind, hidden) {
  const h = hidden[kind];
  let weight = 0.5 * ((h * (h - 1)) / 2) + 0.15 * h; // a pair wanting a third, or a single wanting its pair
  if (!isSuited(kind)) return weight;
  const rank = rankOf(kind);
  const at = (step) => hidden[kind + step] / 4;
  // Two tiles in a row below, the gap, two in a row above. A shape open at both ends is kept
  // more often than an edge or a gap, so it counts double.
  if (rank >= 3) weight += (rank >= 4 ? 1 : 0.5) * at(-2) * at(-1);
  if (rank >= 2 && rank <= 8) weight += 0.5 * at(-1) * at(1);
  if (rank <= 7) weight += (rank <= 6 ? 1 : 0.5) * at(1) * at(2);
  return weight;
}

/** The one suit a seat's claimed sets are in, when it has claimed at least two suited sets. */
function flushSuit(melds) {
  const suits = melds.filter((m) => m.kind !== null && isSuited(m.kind)).map((m) => suitOf(m.kind));
  if (suits.length < 2 || melds.length < 3) return null;
  return suits.every((s) => s === suits[0]) ? suits[0] : null;
}

/**
 * `seen`: counts of every tile this seat can see (own hand, all melds, all discards).
 * Returns { hidden, threats } with one threat for each other seat:
 * { seat, where (1 next, 2 across, 3 before), ready, melds, turns, passed, own, flush, risk[34] }.
 */
export function readTable(view, seen) {
  const hidden = seen.map((n) => Math.max(0, 4 - n));
  const threats = [];
  for (const p of view.players) {
    if (p.seat === view.seat) continue;
    const last = p.discards.length ? p.discards[p.discards.length - 1].seq : 0;
    const passed = new Set();
    for (const q of view.players) {
      if (q.seat === p.seat) continue;
      for (const d of q.discards) if (d.seq > last) passed.add(d.kind);
    }
    const own = new Set(p.discards.map((d) => d.kind));
    const flush = flushSuit(p.melds);
    const column = Math.min(6, Math.floor((Math.max(1, p.discards.length) - 1) / 3));
    const ready = p.discards.length === 0 && p.melds.length === 0 ? 0 : READY[Math.min(5, p.melds.length)][column];
    const weights = new Array(PLAY_KINDS);
    let sum = 0;
    for (let kind = 0; kind < PLAY_KINDS; kind += 1) {
      let weight = waitWeight(kind, hidden);
      if (passed.has(kind)) weight *= JUST_PASSED;
      else if (own.has(kind)) weight *= OWN_DISCARD;
      if (flush !== null) weight *= isSuited(kind) && suitOf(kind) !== flush ? FLUSH_OUT : FLUSH_IN;
      weights[kind] = weight;
      sum += weight;
    }
    const risk = weights.map((w) => (sum > 0 ? Math.min(0.6, (UNDERRATED * WAIT_KINDS * w) / sum) : 0));
    threats.push({ seat: p.seat, where: (p.seat - view.seat + 4) % 4, ready, melds: p.melds.length, turns: p.discards.length, passed, own, flush, risk });
  }
  return { hidden, threats };
}

/** The chance that discarding `kind` now gives somebody the hand. */
export function dangerOf(table, kind) {
  let clear = 1;
  for (const t of table.threats) clear *= 1 - t.ready * t.risk[kind];
  return 1 - clear;
}

/** The seat most likely to be ready, or null when nobody is likely enough to matter. */
export function mainThreat(table, least = 0.35) {
  let top = null;
  for (const t of table.threats) if (t.ready >= least && (!top || t.ready > top.ready)) top = t;
  return top;
}

/** Why `kind` is a safer discard against `threat`, as a short code for the hint. */
export function safetyOf(table, threat, kind) {
  if (table.hidden[kind] === 0) return "gone";
  if (threat.passed.has(kind)) return "passed";
  if (threat.own.has(kind)) return "own";
  if (kind >= WIND_START && table.hidden[kind] <= 1) return "seenHonor";
  if (table.hidden[kind] <= 1) return "seen";
  if (threat.flush !== null && isSuited(kind) && suitOf(kind) !== threat.flush) return "otherSuit";
  return "least";
}
