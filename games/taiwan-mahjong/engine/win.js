// Win check: a hand is `sets` sets (a chow or a pong) plus one pair.
// Kongs are melds, so they never appear in the concealed tiles checked here.

import { PLAY_KINDS, WIND_START } from "./tiles.js";

const canStartChow = (kind) => kind < WIND_START && kind % 9 <= 6;

function takeSets(counts, from, sets, current, pair, out) {
  if (sets === 0) {
    for (let k = from; k < PLAY_KINDS; k += 1) if (counts[k]) return;
    out.push({ pair, sets: current.slice() });
    return;
  }
  let k = from;
  while (k < PLAY_KINDS && counts[k] === 0) k += 1;
  if (k === PLAY_KINDS) return;
  if (counts[k] >= 3) {
    counts[k] -= 3;
    current.push({ type: "pong", kind: k });
    takeSets(counts, k, sets - 1, current, pair, out);
    current.pop();
    counts[k] += 3;
  }
  if (canStartChow(k) && counts[k + 1] > 0 && counts[k + 2] > 0) {
    counts[k] -= 1;
    counts[k + 1] -= 1;
    counts[k + 2] -= 1;
    current.push({ type: "chow", kind: k });
    takeSets(counts, k, sets - 1, current, pair, out);
    current.pop();
    counts[k] += 1;
    counts[k + 1] += 1;
    counts[k + 2] += 1;
  }
}

/**
 * Every way to read `counts` as `sets` sets and a pair.
 * Returns [{pair: kind, sets: [{type: "pong" | "chow", kind}]}]; a chow's kind is its lowest tile.
 */
export function decompose(counts, sets) {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total !== sets * 3 + 2) return [];
  const out = [];
  const work = counts.slice();
  for (let pair = 0; pair < PLAY_KINDS; pair += 1) {
    if (work[pair] < 2) continue;
    work[pair] -= 2;
    takeSets(work, 0, sets, [], pair, out);
    work[pair] += 2;
  }
  return out;
}

export const isWin = (counts, sets) => decompose(counts, sets).length > 0;

/**
 * The kinds that complete `counts` (one tile short of `sets` sets and a pair).
 * `held` are counts of tiles the player can see are gone from their own hand and melds:
 * a kind they already hold four of is not a wait.
 */
export function waitsOf(counts, sets, held = counts) {
  const waits = [];
  const work = counts.slice();
  for (let kind = 0; kind < PLAY_KINDS; kind += 1) {
    if (held[kind] >= 4) continue;
    work[kind] += 1;
    if (isWin(work, sets)) waits.push(kind);
    work[kind] -= 1;
  }
  return waits;
}
