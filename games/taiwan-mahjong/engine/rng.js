// Two kinds of random numbers.
//
//  * The wall: dealt with osShuffle, which takes every position from the machine's own random
//    numbers (`__rand32` where the IrisGo app hosts the room, `crypto` anywhere else). Nothing
//    that decides the order of a tile, the ones nobody at the table can see included, passes
//    through a seed. A seat that sees its own hand cannot search for the rest of the wall.
//  * Seeded numbers (mulberry32), so the AI's tie-breaks, its pauses and a hint can be replayed.
//    They never see a hidden tile. `shuffle` and `seededShuffle` are for tests and tools that
//    replay a deal; nothing in a room calls them.

export function hashSeed(seed) {
  const text = String(seed);
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function makeRng(seed) {
  let a = hashSeed(seed);
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(items, rng) {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 32 random bits from the operating system: the host's `__rand32` in the app, else Web Crypto. */
export function rand32() {
  if (typeof globalThis.__rand32 === "function") return globalThis.__rand32() >>> 0;
  return globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
}

/** A whole number in [0, n) with no modulo bias: draws at or above the largest multiple of n are dropped. */
export function randBelow(n) {
  const limit = 4294967296 - (4294967296 % n);
  for (;;) {
    const r = rand32();
    if (r < limit) return r % n;
  }
}

/** Fisher-Yates; each position takes its index from randBelow, so a 144-tile wall draws at least 143 times. */
export function osShuffle(items) {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = randBelow(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** For tests and replay tools: a shuffle that deals the same wall for the same seed. */
export const seededShuffle = (seed) => (items) => shuffle(items, makeRng(seed));
