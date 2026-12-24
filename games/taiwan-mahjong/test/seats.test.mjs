import { test } from "node:test";
import assert from "node:assert/strict";
import { sideOf, seatAt, riverTiles, newestDiscardSeat, SIDES } from "../client/tiles.js";

test("every player sees themselves at the bottom and play going round counter-clockwise", () => {
  for (let you = 0; you < 4; you += 1) {
    assert.deepEqual([0, 1, 2, 3].map((k) => sideOf((you + k) % 4, you)), ["me", "right", "top", "left"]);
  }
});

test("seatAt undoes sideOf", () => {
  for (let you = 0; you < 4; you += 1) for (const side of SIDES) assert.equal(sideOf(seatAt(side, you), you), side);
});

test("a called discard leaves the river, the rest keep their place in the list", () => {
  const list = [{ kind: 1 }, { kind: 2, claimedBy: 3 }, { kind: 3 }];
  assert.deepEqual(riverTiles(list), [{ kind: 1, index: 0 }, { kind: 3, index: 2 }]);
});

test("the newest discard is marked only while it is still on the table", () => {
  const players = [{ discards: [{ kind: 5 }] }, { discards: [{ kind: 6, claimedBy: 0 }] }];
  const game = { phase: "claim", players, recent: [{ type: "draw", seat: 0 }, { type: "discard", seat: 0, kind: 5 }] };
  assert.equal(newestDiscardSeat(game), 0);
  game.recent.push({ type: "discard", seat: 1, kind: 6 });
  assert.equal(newestDiscardSeat(game), null, "it was claimed");
  assert.equal(newestDiscardSeat({ ...game, phase: "over", recent: [game.recent[1]] }), null, "the hand is over");
});
