# Tai cases worked out by hand

The expected numbers in the tests do not come from the engine. Each one was worked out from
`docs/rules.md` first and written into the test; the engine then had to match it.

| Where | What is pinned |
| --- | --- |
| `test/tai.test.mjs` | About 60 winning hands, one or more per row of the tai table, each with its expected items and total; 14 hands that are not a win; wait lists. |
| `test/game.test.mjs` | Rigged deals for the state machine: concealed kong then replacement win (6), robbing a kong (15), last tile self-draw (4), last discard (3), heavenly (25), earthly (16). |
| `verify.mjs` | One whole seeded hand through the room API: seed `verify-5`. |
| `e2e/expected.mjs` | One whole seeded hand through three browsers and one AI seat: seed `e2e-4`. |

Tile shorthand: `m` 萬, `p` 筒, `s` 條, `E S W N` winds, `Z` 中, `F` 發, `B` 白,
`f1..f4` 春夏秋冬, `g1..g4` 梅蘭竹菊. Seats are 0 to 3; the dealer is East.

## `verify-5`, hand 1

- East round, dealer seat 0, no streak. Seat 3 is North.
- Seat 3 holds a pong of 發 and the flower `g2` (蘭); concealed `66m 789m 789p 123s 56s`.
- Seat 0 (East, the dealer) discards 7s. Seat 3 wins.

Working:

- Sets: pong 發, 789m, 789p, 123s, and 5s 6s 7s with the discard; pair 6m. A win.
- Waits before the discard: `56s` takes 4s or 7s. Two waits: no 獨聽.
- 發 is a dragon set: 三元牌 1.
- The dealer threw the winning tile: 莊家 1. No streak: no 連莊.
- One exposed set, won on a discard: no 門清, no 自摸. A pong and an honor: no 平胡.
- `g2` is flower number 2; North is the fourth seat: no 正花.
- No wind sets. One triplet only. Three suits and an honor: no flush.

Total **2** (莊家 1, 三元牌 1).

## `e2e-4`, hand 1

- East round, dealer seat 0 (阿明), no streak. Seat 1 (小華) is South.
- Seat 1 holds a pong of 發, a chow `789s` (9s taken from seat 0), the flowers `g4` (菊) and
  `f2` (夏), and concealed `234m 345p 23s 99s`.
- Seat 2 (West) discards 1s. Seat 1 wins.

Working:

- Sets: pong 發, 789s, 234m, 345p, and 1s 2s 3s with the discard; pair 9s. A win.
- Waits before the discard: `23s` takes 1s or 4s. Two waits: no 獨聽.
- 發 is a dragon set: 三元牌 1.
- `f2` is flower number 2 and South is the second seat: 正花 1. `g4` is number 4: nothing.
- Two exposed sets, won on a discard: no 門清, no 自摸. A pong and an honor: no 平胡.
- Neither the winner (South) nor the discarder (West) is the dealer: no 莊家.
- No wind sets. Three suits and an honor: no flush.

Total **2** (三元牌 1, 正花 1).

If the rule-based player (`ai/`) changes, the seeded hands play out differently and both
goldens have to be worked out again from the new event logs (`e2e/out/events-hand1.json`).
