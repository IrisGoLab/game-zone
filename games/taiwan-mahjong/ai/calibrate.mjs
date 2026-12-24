// Measures, over simulated hands, the numbers ai/defence.js and ai/player.js use as tables:
//
//   1. how often a seat is ready (one tile from winning) right after its discard, by how many
//      sets it has claimed and how many tiles it has discarded;
//   2. how many different tiles a ready hand waits on;
//   3. how often a seat goes on to win the hand, by how far it is from ready and how many
//      draws it has left.
//
//   node ai/calibrate.mjs [hands=400] [seed=cal]
//
// The seats here are the rule-based player itself, so the tables describe how it plays, not
// how people play. Run it again after changing the player and copy the tables over.

import { createGame, applyAction, viewFor, waitingSeats } from "../engine/game.js";
import { countsOf, PLAY_KINDS } from "../engine/tiles.js";
import { makeRng } from "../engine/rng.js";
import { chooseAction } from "./player.js";
import { shanten } from "./shanten.js";

const hands = Number(process.argv[2]) || 400;
const base = process.argv[3] || "cal";
const ready = {}; // "melds|turnBucket" -> [ready, all]
const waits = [];
const later = {}; // "shanten|drawsBucket" -> [won, all]
const turnBucket = (n) => Math.min(6, Math.floor((n - 1) / 3)); // discards 1-3, 4-6, ... 19+
const drawBucket = (n) => Math.min(5, Math.floor(n / 3)); // draws left 0-2, 3-5, ... 15+

for (let i = 0; i < hands; i += 1) {
  const seed = `${base}-${i}`;
  const state = createGame({ seed });
  const rngs = [0, 1, 2, 3].map((seat) => makeRng(`${seed}/ai/${seat}`));
  const pending = [];
  while (state.phase !== "over") {
    const seat = waitingSeats(state)[0];
    const wasAct = state.phase === "act";
    const { action } = chooseAction(viewFor(state, seat), rngs[seat]);
    applyAction(state, seat, action);
    if (!wasAct || action.type !== "discard") continue;
    const counts = countsOf(state.hands[seat]);
    const need = 5 - state.melds[seat].length;
    const s = shanten(counts, need);
    const shown = state.melds[seat].length;
    const key = `${shown}|${turnBucket(state.discards[seat].length)}`;
    ready[key] ??= [0, 0];
    ready[key][1] += 1;
    if (s === 0) {
      ready[key][0] += 1;
      let n = 0;
      for (let k = 0; k < PLAY_KINDS; k += 1) {
        counts[k] += 1;
        if (shanten(counts, need) < 0) n += 1;
        counts[k] -= 1;
      }
      waits.push(n);
    }
    const drawsLeft = Math.floor(Math.max(0, state.tail - state.head - 16) / 4);
    pending.push({ seat, key: `${Math.min(5, s)}|${drawBucket(drawsLeft)}` });
  }
  const winner = state.result.type === "win" ? state.result.winner : -1;
  for (const { seat, key } of pending) {
    later[key] ??= [0, 0];
    later[key][1] += 1;
    if (seat === winner) later[key][0] += 1;
  }
}

const cell = (entry) => (entry && entry[1] >= 20 ? (entry[0] / entry[1]).toFixed(2) : " -- ");
console.log(`${hands} hands, seed base "${base}"`);
console.log("\n1. ready right after a discard (rows: claimed sets 0-5; columns: own discards 1-3, 4-6, 7-9, 10-12, 13-15, 16-18, 19+)");
for (let m = 0; m <= 5; m += 1) console.log(`  ${m}: ` + [0, 1, 2, 3, 4, 5, 6].map((b) => cell(ready[`${m}|${b}`])).join("  "));
console.log(`\n2. kinds a ready hand waits on: mean ${(waits.reduce((a, b) => a + b, 0) / waits.length).toFixed(2)} (${waits.length} ready hands)`);
console.log("\n3. went on to win (rows: tiles from ready after the discard, 0-5+; columns: own draws left 0-2, 3-5, 6-8, 9-11, 12-14, 15+)");
for (let s = 0; s <= 5; s += 1) console.log(`  ${s}: ` + [0, 1, 2, 3, 4, 5].map((b) => cell(later[`${s}|${b}`])).join("  "));
