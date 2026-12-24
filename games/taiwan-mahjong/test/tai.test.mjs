// Win check and tai count against a table of hands.
//
// Every `tai` and `items` below was worked out by hand from docs/rules.md (the working is in
// docs/tai-cases.md), not taken from the engine's output. Unless a case says otherwise the
// winner sits South (seat wind 1) in the East round, is not the dealer, wins on another
// non-dealer's discard, and has no flowers.

import test from "node:test";
import assert from "node:assert/strict";
import { parseTiles, countsOf } from "../engine/tiles.js";
import { scoreWin, completes } from "../engine/tai.js";
import { isWin, waitsOf } from "../engine/win.js";

const meld = (text) => {
  const [type, tile] = text.split(":");
  return { type, kind: parseTiles(tile)[0] };
};

function score(c) {
  return scoreWin({
    concealed: parseTiles(c.hand),
    melds: (c.melds ?? []).map(meld),
    flowers: parseTiles(c.flowers ?? ""),
    winTile: parseTiles(c.win)[0],
    selfDraw: false,
    seatWind: 1,
    roundWind: 0,
    isDealer: false,
    dealerStreak: 0,
    discarderIsDealer: false,
    ...c.ctx,
  });
}

const PLAIN = { melds: ["chow:1m"], hand: "456m 234p 678p 99s 555s", win: "5s" };
const CONCEALED = { hand: "123m 456m 234p 678p 99s 555s", win: "5s" };
const CHOWS = { hand: "123m 456m 234p 678p 99s 456s", win: "6s" };
const PONGS = { melds: ["pong:2m", "pong:8p"], hand: "333s 777s 44m 666p", win: "6p" };
const HONOR_BASE = { hand: "123m 456p 789s 22p 555s", win: "5s" };
const DARK4 = { hand: "222p 444s 888s 666m 234m 99p", win: "4m" };
const DARK5 = { hand: "222p 444s 888s 666m 99p 111m", win: "1m" };

const CASES = [
  // Plain win, self-draw, concealed hand.
  { name: "plain win: exposed chow, a pong, two waits", ...PLAIN, tai: 0, items: [] },
  { name: "self-draw with an exposed meld", ...PLAIN, ctx: { selfDraw: true }, tai: 1, items: ["selfDraw"] },
  { name: "concealed hand on a discard", ...CONCEALED, tai: 1, items: ["concealed"] },
  { name: "concealed self-draw is 3, not 1 + 1", ...CONCEALED, ctx: { selfDraw: true }, tai: 3, items: ["concealedSelfDraw"] },
  { name: "a concealed kong keeps the hand concealed", melds: ["ckong:2m"], hand: "456m 234p 678p 99s 555s", win: "5s", tai: 1, items: ["concealed"] },
  { name: "an exposed kong breaks the concealed hand", melds: ["kong:2m"], hand: "456m 234p 678p 99s 555s", win: "5s", tai: 0, items: [] },

  // All chows (平胡).
  { name: "all chows, concealed, two-sided wait", ...CHOWS, tai: 3, items: ["concealed", "allChows"] },
  { name: "all chows with an exposed chow", melds: ["chow:1m"], hand: "456m 234p 678p 99s 456s", win: "6s", tai: 2, items: ["allChows"] },
  { name: "not all chows: self-drawn", ...CHOWS, ctx: { selfDraw: true }, tai: 3, items: ["concealedSelfDraw"] },
  { name: "not all chows: a flower", ...CHOWS, flowers: "f1", tai: 1, items: ["concealed"] },
  { name: "not all chows: middle wait, counts as single wait", ...CHOWS, win: "5s", tai: 2, items: ["concealed", "singleWait"] },
  { name: "not all chows: honor pair", hand: "123m 456m 234p 678p WW 456s", win: "6s", tai: 1, items: ["concealed"] },

  // All pongs.
  { name: "all pongs on a discard", ...PONGS, tai: 4, items: ["allPongs"] },
  { name: "all pongs self-drawn: three concealed pongs too", ...PONGS, ctx: { selfDraw: true }, tai: 7, items: ["selfDraw", "threeConcealed", "allPongs"] },
  { name: "not all pongs: one chow", melds: ["pong:2m", "pong:8p"], hand: "333s 777s 44m 567p", win: "7p", tai: 0, items: [] },

  // Flushes.
  { name: "half flush", melds: ["chow:1m"], hand: "456m 789m 234m WW 678m", win: "8m", tai: 4, items: ["halfFlush"] },
  { name: "not a half flush: a second suit", melds: ["chow:1m"], hand: "456m 789m 234p WW 678m", win: "8m", tai: 0, items: [] },
  { name: "full flush, all chows", melds: ["chow:1m"], hand: "456m 789m 234m 99m 678m", win: "8m", tai: 10, items: ["allChows", "fullFlush"] },
  { name: "full flush self-drawn", melds: ["chow:1m"], hand: "456m 789m 234m 99m 678m", win: "8m", ctx: { selfDraw: true }, tai: 9, items: ["selfDraw", "fullFlush"] },

  // Dragons.
  { name: "one dragon pong", melds: ["pong:Z"], ...HONOR_BASE, tai: 1, items: ["dragon"] },
  { name: "two dragon pongs, pair is not a dragon", melds: ["pong:Z", "pong:F"], hand: "123m 456p 22p 555s", win: "5s", tai: 2, items: ["dragon"] },
  { name: "small three dragons", melds: ["pong:Z", "pong:F"], hand: "123m 456p BB 789s", win: "9s", tai: 4, items: ["smallDragons"] },
  { name: "big three dragons", melds: ["pong:Z", "pong:F"], hand: "BBB 123m 55p 789s", win: "9s", tai: 8, items: ["bigDragons"] },

  // Winds.
  { name: "seat wind pong", melds: ["pong:S"], ...HONOR_BASE, tai: 1, items: ["seatWind"] },
  { name: "round wind pong", melds: ["pong:E"], ...HONOR_BASE, tai: 1, items: ["roundWind"] },
  { name: "a wind that is neither seat nor round", melds: ["pong:W"], ...HONOR_BASE, tai: 0, items: [] },
  { name: "dealer's East in the East round", melds: ["pong:E"], ...HONOR_BASE, ctx: { seatWind: 0, isDealer: true }, tai: 3, items: ["dealer", "roundWind", "seatWind"] },
  { name: "small four winds", melds: ["pong:E", "pong:S", "pong:W"], hand: "NN 123m 456p", win: "6p", tai: 8, items: ["smallWinds"] },
  { name: "big four winds, all pongs", melds: ["pong:E", "pong:S", "pong:W"], hand: "NNN 22m 555p", win: "5p", tai: 20, items: ["allPongs", "bigWinds"] },
  { name: "all honors with small three dragons and two wind pongs", melds: ["pong:E", "pong:S", "pong:Z"], hand: "WWW FF BBB", win: "B", tai: 22, items: ["allHonors", "smallDragons", "roundWind", "seatWind"] },

  // Flowers.
  { name: "seat flower", ...PLAIN, flowers: "f2", tai: 1, items: ["seatFlower"] },
  { name: "both seat flowers", ...PLAIN, flowers: "f2 g2", tai: 2, items: ["seatFlower", "seatFlower"] },
  { name: "flowers of other seats", ...PLAIN, flowers: "f1 g3", tai: 0, items: [] },
  { name: "a flower set does not also count its seat flower", ...PLAIN, flowers: "f1 f2 f3 f4", tai: 2, items: ["flowerSet"] },
  { name: "a flower set and the other group's seat flower", ...PLAIN, flowers: "f1 f2 f3 f4 g2", tai: 3, items: ["flowerSet", "seatFlower"] },
  { name: "three seasons with the seat flower, and all four plants", ...PLAIN, flowers: "f1 f2 f3 g1 g2 g3 g4", tai: 3, items: ["seatFlower", "flowerSet"] },

  // Kong replacement.
  { name: "win on the replacement tile after an exposed kong", melds: ["kong:2m"], hand: "456m 234p 678p 99s 555s", win: "5s", ctx: { selfDraw: true, replacement: true }, tai: 2, items: ["selfDraw", "replacement"] },
  { name: "win on the replacement tile after a concealed kong", melds: ["ckong:2m"], hand: "456m 234p 678p 99s 555s", win: "5s", ctx: { selfDraw: true, replacement: true }, tai: 4, items: ["concealedSelfDraw", "replacement"] },
  { name: "win on the replacement tile after a flower", ...PLAIN, flowers: "f1", ctx: { selfDraw: true, replacement: true }, tai: 2, items: ["selfDraw", "replacement"] },
  { name: "a kong but the win is on a discard: no replacement tai", melds: ["kong:2m"], hand: "456m 234p 678p 99s 555s", win: "5s", tai: 0, items: [] },

  // Last tile.
  { name: "last tile self-drawn", ...PLAIN, ctx: { selfDraw: true, lastTile: true }, tai: 2, items: ["selfDraw", "lastDraw"] },
  { name: "last discard", ...PLAIN, ctx: { lastTile: true }, tai: 1, items: ["lastDiscard"] },

  // Robbing a kong.
  { name: "robbing a kong", melds: ["pong:2m"], hand: "456m 234p 678p 99s 456s", win: "6s", ctx: { robKong: true }, tai: 1, items: ["robKong"] },
  { name: "the same hand on an ordinary discard", melds: ["pong:2m"], hand: "456m 234p 678p 99s 456s", win: "6s", tai: 0, items: [] },

  // Single wait and all melded.
  { name: "single wait on the pair", melds: ["chow:1m"], hand: "456m 234p 678p 555s 99s", win: "9s", waits: "9s", tai: 1, items: ["singleWait"] },
  { name: "edge wait: all chows but a single wait", melds: ["chow:1m"], hand: "456m 234p 678p 99s 123s", win: "3s", waits: "3s", tai: 1, items: ["singleWait"] },
  { name: "all melded", melds: ["chow:1m", "chow:4p", "pong:7s", "pong:9p", "chow:3s"], hand: "22m", win: "2m", tai: 2, items: ["allMelded"] },
  { name: "five melds but self-drawn: self-draw and single wait", melds: ["chow:1m", "chow:4p", "pong:7s", "pong:9p", "chow:3s"], hand: "22m", win: "2m", ctx: { selfDraw: true }, tai: 2, items: ["selfDraw", "singleWait"] },

  // Concealed pongs.
  { name: "three concealed pongs, won on a chow", melds: ["chow:1m"], hand: "222p 444s 888s 99m 678m", win: "8m", tai: 2, items: ["threeConcealed"] },
  { name: "four concealed pongs on a discard", ...DARK4, tai: 6, items: ["concealed", "fourConcealed"] },
  { name: "four concealed pongs self-drawn", ...DARK4, ctx: { selfDraw: true }, tai: 8, items: ["concealedSelfDraw", "fourConcealed"] },
  { name: "five concealed pongs self-drawn", ...DARK5, ctx: { selfDraw: true }, tai: 15, items: ["concealedSelfDraw", "fiveConcealed", "allPongs"] },
  { name: "the fifth pong made by a discard is not concealed", ...DARK5, tai: 10, items: ["concealed", "fourConcealed", "allPongs"] },
  { name: "the discard can sit in a chow, so the pong stays concealed", hand: "222p 444s 888s 345m 555m 99p", win: "5m", tai: 6, items: ["concealed", "fourConcealed"] },

  // Dealer.
  { name: "dealer wins", ...PLAIN, ctx: { seatWind: 0, isDealer: true }, tai: 1, items: ["dealer"] },
  { name: "dealer wins on a streak of two", ...PLAIN, ctx: { seatWind: 0, isDealer: true, dealerStreak: 2 }, tai: 5, items: ["dealer", "streak"] },
  { name: "dealer discards the winning tile, streak of one", ...PLAIN, ctx: { discarderIsDealer: true, dealerStreak: 1 }, tai: 3, items: ["dealer", "streak"] },
  { name: "non-dealer self-draw: the dealer's extra is listed apart", ...PLAIN, ctx: { selfDraw: true, dealerStreak: 1 }, tai: 1, items: ["selfDraw"], vsDealer: 3 },
  { name: "neither winner nor discarder is the dealer", ...PLAIN, ctx: { dealerStreak: 3 }, tai: 0, items: [], vsDealer: 0 },

  // Heavenly and earthly hands.
  { name: "heavenly hand", ...CONCEALED, ctx: { seatWind: 0, isDealer: true, selfDraw: true, heavenly: true }, tai: 25, items: ["dealer", "heavenly"] },
  { name: "earthly hand", ...CONCEALED, ctx: { selfDraw: true, earthly: true }, tai: 16, items: ["earthly"], vsDealer: 1 },

  // The reading with the most tai wins.
  { name: "111222333 reads as three pongs, not three chows", melds: ["pong:7p"], hand: "111m 222m 333m 99s 555p", win: "5p", tai: 6, items: ["threeConcealed", "allPongs"] },
];

for (const c of CASES) {
  test(`tai: ${c.name}`, () => {
    const result = score(c);
    assert.ok(result, "the hand is a win");
    assert.deepEqual(
      { tai: result.total, items: result.items.map((it) => it.id).sort() },
      { tai: c.tai, items: c.items.slice().sort() },
    );
    // Each listed item adds up to the total.
    assert.equal(result.items.reduce((sum, it) => sum + it.tai, 0), result.total);
    if (c.vsDealer !== undefined) assert.equal(result.vsDealer, c.vsDealer);
    if (c.waits) assert.deepEqual(result.waits, parseTiles(c.waits));
  });
}

const NOT_WINS = [
  { name: "a plain hand with one set broken", hand: "123m 456m 234p 678p 99s 557s", win: "7s" },
  { name: "five sets and no pair", hand: "123m 456m 789m 123p 456p 78s", win: "8s" },
  { name: "eight pairs and a single tile", hand: "11m 44m 77m 22p 55p 88p EE SS Z", win: "Z" },
  { name: "a chow across two suits", hand: "123m 456m 234p 678p 99s 89m 1p", win: "1p" },
  { name: "a chow that wraps 8-9-1", hand: "123m 456m 234p 678p 55s 891s", win: "1s" },
  { name: "winds are not a chow", hand: "123m 456m 234p 678p 99s ESW", win: "W" },
  { name: "dragons are not a chow", hand: "123m 456m 234p 678p 99s ZFB", win: "B" },
  { name: "all pongs with one pong broken", melds: ["pong:2m", "pong:8p"], hand: "333s 777s 44m 665p", win: "5p" },
  { name: "half flush shape with a set missing", melds: ["chow:1m"], hand: "456m 789m 234m WW 679m", win: "9m" },
  { name: "full flush shape with a set missing", melds: ["chow:1m"], hand: "456m 789m 234m 99m 668m", win: "8m" },
  { name: "three dragon pongs but the rest is not sets", melds: ["pong:Z", "pong:F"], hand: "BBB 123m 55p 79s 1s", win: "1s" },
  { name: "four wind pongs and no pair", melds: ["pong:E", "pong:S", "pong:W"], hand: "NNN 22m 56p 9p", win: "9p" },
  { name: "a 14-tile hand (four sets and a pair) is not a 16-tile win", hand: "123m 456m 234p 678p 99s", win: "9s" },
  { name: "five melds and two different tiles", melds: ["chow:1m", "chow:4p", "pong:7s", "pong:9p", "chow:3s"], hand: "2m 3m", win: "3m" },
];

for (const c of NOT_WINS) {
  test(`not a win: ${c.name}`, () => {
    assert.equal(score(c), null);
  });
}

test("win check: tiles shared between a pair, a pong and a chow", () => {
  assert.ok(isWin(countsOf(parseTiles("33345m 678p 123s 456s 789s")), 5));
  assert.ok(isWin(countsOf(parseTiles("11123455678999m")), 4));
  assert.ok(!isWin(countsOf(parseTiles("1112345678999m 5p")), 4));
});

test("waits: a nine-sided wait, and a kind already held four times is not a wait", () => {
  const nine = waitsOf(countsOf(parseTiles("1112345678999m")), 4);
  assert.deepEqual(nine, parseTiles("123456789m"));
  // 4m 6m 9p 9p waits on 5m by shape. With a kong of 5m among the melds there is no fifth 5m.
  const counts = countsOf(parseTiles("46m 99p"));
  assert.deepEqual(waitsOf(counts, 1), parseTiles("5m"));
  const held = counts.slice();
  held[parseTiles("5m")[0]] += 4;
  assert.deepEqual(waitsOf(counts, 1, held), []);
});

test("completes: the tile that finishes a hand, and one that does not", () => {
  const hand = parseTiles("123m 456m 234p 678p 99s 45s");
  assert.ok(completes(hand, 0, parseTiles("3s")[0]));
  assert.ok(completes(hand, 0, parseTiles("6s")[0]));
  assert.ok(!completes(hand, 0, parseTiles("5s")[0]));
  assert.ok(!completes(hand, 0, parseTiles("f1")[0]));
});
