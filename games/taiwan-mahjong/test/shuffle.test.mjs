// The wall comes from the operating system's random numbers, never from a 32-bit seed. A guest
// who sees its own sixteen tiles must not be able to search for the rest of the wall.

import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { osShuffle, randBelow, rand32 } from "../engine/rng.js";
import { createGame, applyAction, viewFor, waitingSeats, remaining } from "../engine/game.js";
import { chooseAction } from "../ai/player.js";
import { makeRng } from "../engine/rng.js";
import { api, createStore } from "../room.mjs";

const realRand = globalThis.__rand32;
afterEach(() => {
  if (realRand === undefined) delete globalThis.__rand32;
  else globalThis.__rand32 = realRand;
});

/** A stand-in for the host's `__rand32`: a counter-driven stream, so two streams can differ. */
function stream(key, log = []) {
  let n = 0;
  globalThis.__rand32 = () => {
    n += 1;
    log.push(n);
    return (Math.imul(n ^ key, 0x9e3779b1) ^ Math.imul(key + n, 0x85ebca6b)) >>> 0;
  };
  return log;
}
const wallOf = (g) => [...g.wall, ...g.hands.flat()].join(",");
const dealOf = (g) => g.hands.map((h) => h.join(".")).join("|");

test("the same seed with different OS random numbers deals different walls", () => {
  stream(1);
  const a = createGame({ seed: "same" });
  stream(2);
  const b = createGame({ seed: "same" });
  assert.notEqual(dealOf(a), dealOf(b));
  assert.notEqual(a.wall.join(","), b.wall.join(","));
  stream(1);
  assert.equal(dealOf(createGame({ seed: "other" })), dealOf(a), "and the seed plays no part: the same OS numbers give the same deal");
});

test("a hand takes at least n - 1 numbers from __rand32, one for each position", () => {
  const log = stream(7);
  const g = createGame({ seed: "count" });
  const n = g.hands.flat().length + g.flowers.flat().length + remaining(g);
  assert.equal(n, 144);
  assert.ok(log.length >= n - 1, `${log.length} draws for ${n} tiles`);
  const shuffled = osShuffle([...Array(10).keys()]);
  assert.equal(shuffled.length, 10);
  assert.equal(new Set(shuffled).size, 10, "still a permutation");
});

test("numbers at or above the largest multiple of n are dropped, so no index is more likely than another", () => {
  const n = 144;
  const limit = 4294967296 - (4294967296 % n);
  const queue = [0xffffffff, limit, limit + 5, 143, 7];
  let calls = 0;
  globalThis.__rand32 = () => (calls += 1, queue.shift() ?? 0);
  assert.equal(randBelow(n), 143, "the three too-large draws were thrown away");
  assert.equal(calls, 4);
  assert.equal(randBelow(n), 7);
  // The edge: limit - 1 is the last accepted value.
  globalThis.__rand32 = () => limit - 1;
  assert.equal(randBelow(n), (limit - 1) % n);
});

test("tables dealt one after another do not repeat a wall (real OS random numbers)", async () => {
  delete globalThis.__rand32; // no host here: the node path, crypto.getRandomValues
  assert.equal(typeof rand32(), "number");
  const walls = new Set();
  for (let i = 0; i < 40; i += 1) walls.add(wallOf(createGame({ seed: "same" })));
  assert.equal(walls.size, 40);
  // Through a room, hand after hand, with the same room seed.
  const store = createStore();
  const post = async (body) => (await api(new Request("http://test/room", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), store)).json();
  const seen = new Set();
  for (let i = 0; i < 6; i += 1) {
    const host = await post({ op: "create", name: "房主", seed: "room-seed", pace: 0 });
    await post({ op: "start", code: host.code, token: host.token });
    seen.add(dealOf(store.rooms.get(host.code).game));
  }
  assert.equal(seen.size, 6);
});

test("the wall shuffle does not touch a seed, makeRng, hashSeed or Math.random", () => {
  const banned = /makeRng|hashSeed|mulberry|Math\.random/;
  for (const fn of [osShuffle, randBelow, rand32]) assert.doesNotMatch(fn.toString(), banned, fn.name);
  assert.doesNotMatch(createGame.toString().match(/const wall = [^\n]*/)?.[0] ?? "", banned);
  assert.match(createGame.toString(), /opts\.shuffle \?\? osShuffle/, "with no injected shuffle, the wall is the OS one");
});

test("a whole hand against three computers, dealt from OS numbers, plays to its end", () => {
  delete globalThis.__rand32;
  for (let hand = 0; hand < 5; hand += 1) {
    const g = createGame({ seed: `solo-${hand}` });
    const rngs = [0, 1, 2, 3].map((seat) => makeRng(`solo-${hand}/ai/${seat}`));
    let steps = 0;
    while (g.phase !== "over") {
      const seat = waitingSeats(g)[0];
      applyAction(g, seat, chooseAction(viewFor(g, seat), rngs[seat]).action);
      assert.ok((steps += 1) < 2000, "the hand ends");
    }
    assert.ok(g.result?.type === "win" || g.result?.type === "draw", String(g.result?.type));
  }
});
