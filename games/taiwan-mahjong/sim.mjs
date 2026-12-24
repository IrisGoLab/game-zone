// Plays whole hands with four rule-based seats, no browser and no server.
//   node sim.mjs [hands=200] [seed=sim]
// Prints how the hands ended. test/sim.test.mjs uses playHand for its checks.

import { createGame, applyAction, viewFor, waitingSeats } from "./engine/game.js";
import { chooseAction } from "./ai/player.js";
import { makeRng, seededShuffle } from "./engine/rng.js";
import { fileURLToPath } from "node:url";

/** One hand to its end. `check(state)` runs after every action; `times` collects decision times in ms. */
export function playHand(seed, opts = {}) {
  const state = createGame({ seed, shuffle: seededShuffle(seed), ...opts });
  const rngs = [0, 1, 2, 3].map((seat) => makeRng(`${seed}/ai/${seat}`));
  let steps = 0;
  while (state.phase !== "over") {
    const seat = waitingSeats(state)[0];
    const started = opts.times ? performance.now() : 0;
    const { action } = chooseAction(viewFor(state, seat), rngs[seat]);
    if (opts.times) opts.times.push(performance.now() - started);
    applyAction(state, seat, action);
    steps += 1;
    opts.check?.(state);
    if (steps > 2000) throw new Error(`hand ${seed} does not end`);
  }
  return { state, steps };
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const hands = Number(process.argv[2]) || 200;
  const base = process.argv[3] || "sim";
  const stats = { wins: 0, draws: 0, selfDraw: 0, tai: [], turns: [], items: {}, chow: 0, pong: 0, kong: 0, ownKong: 0, concealedWins: 0, winnerMelds: 0 };
  const times = [];
  const started = Date.now();
  for (let i = 0; i < hands; i += 1) {
    const { state } = playHand(`${base}-${i}`, { times });
    stats.turns.push(state.discards.flat().length);
    for (const [seat, melds] of state.melds.entries()) {
      for (const meld of melds) {
        if (meld.type === "chow") stats.chow += 1;
        else if (meld.type === "pong") stats.pong += 1;
        else if (meld.type === "kong" && !meld.added && meld.from !== seat) stats.kong += 1;
        else stats.ownKong += 1; // concealed kongs, and pongs later made into kongs
        if (meld.added) stats.pong += 1; // an added kong began as a pong claimed from a discard
      }
    }
    if (state.result.type === "draw") {
      stats.draws += 1;
      continue;
    }
    stats.wins += 1;
    if (state.result.selfDraw) stats.selfDraw += 1;
    stats.tai.push(state.result.score.total);
    const melds = state.melds[state.result.winner];
    stats.winnerMelds += melds.filter((m) => m.type !== "ckong").length;
    if (melds.every((m) => m.type === "ckong")) stats.concealedWins += 1;
    for (const it of state.result.score.items) stats.items[it.zh] = (stats.items[it.zh] ?? 0) + 1;
  }
  const mean = (list) => (list.length ? (list.reduce((a, b) => a + b, 0) / list.length).toFixed(2) : "-");
  const pct = (n, of) => (of ? `${((100 * n) / of).toFixed(1)}%` : "-");
  const sorted = (list) => list.slice().sort((a, b) => a - b);
  const at = (list, q) => (list.length ? sorted(list)[Math.min(list.length - 1, Math.floor(q * list.length))] : 0);
  const ms = Date.now() - started;
  const byDiscard = stats.wins - stats.selfDraw;
  const claims = stats.chow + stats.pong + stats.kong;
  const share = (test) => pct(stats.tai.filter(test).length, stats.tai.length);
  console.log(`hands ${hands}  seed base "${base}"  ${ms} ms (${(ms / hands).toFixed(1)} ms a hand)`);
  console.log(`wins ${stats.wins} (${pct(stats.wins, hands)})  draws ${stats.draws} (${pct(stats.draws, hands)})`);
  console.log(`of the wins: on a discard ${byDiscard} (${pct(byDiscard, stats.wins)}), self-drawn ${stats.selfDraw} (${pct(stats.selfDraw, stats.wins)})`);
  console.log(`of the wins: fully concealed hand ${stats.concealedWins} (${pct(stats.concealedWins, stats.wins)}); the winner's claimed sets: mean ${(stats.winnerMelds / Math.max(1, stats.wins)).toFixed(2)}`);
  console.log(`tai of a win: mean ${mean(stats.tai)}, median ${at(stats.tai, 0.5)}, max ${Math.max(0, ...stats.tai)}`);
  console.log(`tai share of wins: 0 tai ${share((t) => t === 0)}, 1 tai ${share((t) => t === 1)}, 2 tai ${share((t) => t === 2)}, 3 tai ${share((t) => t === 3)}, 4 or more ${share((t) => t >= 4)}`);
  console.log(`claims a hand (all four seats): ${(claims / hands).toFixed(2)} (chow ${(stats.chow / hands).toFixed(2)}, pong ${(stats.pong / hands).toFixed(2)}, kong from a discard ${(stats.kong / hands).toFixed(2)}); concealed and added kongs ${(stats.ownKong / hands).toFixed(2)}`);
  console.log(`discards a hand: mean ${mean(stats.turns)}, min ${Math.min(...stats.turns)}, max ${Math.max(...stats.turns)}`);
  console.log(`decision time: ${times.length} decisions, mean ${mean(times)} ms, median ${at(times, 0.5).toFixed(2)} ms, 95th percentile ${at(times, 0.95).toFixed(2)} ms, max ${Math.max(...times).toFixed(1)} ms`);
  const top = Object.entries(stats.items).sort((a, b) => b[1] - a[1]);
  console.log("tai items seen: " + top.map(([name, n]) => `${name} ${n}`).join(", "));
}
