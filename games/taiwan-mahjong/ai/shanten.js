// How many tile changes a hand is from ready ("shanten"): -1 is a win, 0 is ready.
// A hand needs `need` sets and a pair; sets already melded are not passed in.
//
//   shanten = 2 * need - 2 * sets - partials - pair
//
// with sets + partials capped at `need`. Each suit is searched once for its best
// (sets, partials) splits and the splits are combined across suits.

import { PLAY_KINDS, WIND_START } from "../engine/tiles.js";

const suitCache = new Map();

/** Pareto-best [sets, partials] splits of one suit's nine counts. */
function suitSplits(counts, offset) {
  const key = counts.slice(offset, offset + 9).join("");
  const cached = suitCache.get(key);
  if (cached) return cached;
  const c = counts.slice(offset, offset + 9);
  const found = new Set();
  const walk = (i, sets, partials) => {
    while (i < 9 && c[i] === 0) i += 1;
    if (i >= 9) {
      found.add(sets * 16 + partials);
      return;
    }
    if (c[i] >= 3) {
      c[i] -= 3;
      walk(i, sets + 1, partials);
      c[i] += 3;
    }
    if (i <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
      c[i] -= 1; c[i + 1] -= 1; c[i + 2] -= 1;
      walk(i, sets + 1, partials);
      c[i] += 1; c[i + 1] += 1; c[i + 2] += 1;
    }
    if (c[i] >= 2) {
      c[i] -= 2;
      walk(i, sets, partials + 1);
      c[i] += 2;
    }
    if (i <= 7 && c[i + 1] > 0) {
      c[i] -= 1; c[i + 1] -= 1;
      walk(i, sets, partials + 1);
      c[i] += 1; c[i + 1] += 1;
    }
    if (i <= 6 && c[i + 2] > 0) {
      c[i] -= 1; c[i + 2] -= 1;
      walk(i, sets, partials + 1);
      c[i] += 1; c[i + 2] += 1;
    }
    // Leave this tile unused.
    const keep = c[i];
    c[i] = 0;
    walk(i + 1, sets, partials);
    c[i] = keep;
  };
  walk(0, 0, 0);
  const all = [...found].map((v) => [v >> 4, v & 15]);
  const best = all.filter(([s, p]) => !all.some(([s2, p2]) => (s2 >= s && p2 >= p) && (s2 > s || p2 > p)));
  suitCache.set(key, best);
  return best;
}

function honorSplit(counts) {
  let sets = 0;
  let partials = 0;
  for (let k = WIND_START; k < PLAY_KINDS; k += 1) {
    if (counts[k] >= 3) sets += 1;
    else if (counts[k] === 2) partials += 1;
  }
  return [sets, partials];
}

function bestWithoutPair(counts, need) {
  let combos = [honorSplit(counts)];
  for (const offset of [0, 9, 18]) {
    const next = [];
    for (const [s, p] of combos) for (const [s2, p2] of suitSplits(counts, offset)) next.push([s + s2, p + p2]);
    combos = next;
  }
  let best = 0;
  for (const [sets, partials] of combos) {
    const s = Math.min(sets, need);
    const p = Math.min(partials, need - s);
    best = Math.max(best, 2 * s + p);
  }
  return best;
}

/** `counts` are the concealed tiles (34 kinds); `need` is 5 minus the number of melds. */
export function shanten(counts, need) {
  let best = 2 * need - bestWithoutPair(counts, need);
  for (let k = 0; k < PLAY_KINDS; k += 1) {
    if (counts[k] < 2) continue;
    counts[k] -= 2;
    best = Math.min(best, 2 * need - bestWithoutPair(counts, need) - 1);
    counts[k] += 2;
  }
  return best;
}

/**
 * The kinds that bring the hand closer to ready, and how many of them are still unseen.
 * `seen` are counts of every tile this player can see (own hand, all melds, all discards).
 */
export function usefulTiles(counts, need, seen) {
  const base = shanten(counts, need);
  const kinds = [];
  let total = 0;
  for (let k = 0; k < PLAY_KINDS; k += 1) {
    const left = 4 - seen[k];
    if (left <= 0) continue;
    counts[k] += 1;
    if (shanten(counts, need) < base) {
      kinds.push(k);
      total += left;
    }
    counts[k] -= 1;
  }
  return { shanten: base, kinds, total };
}
