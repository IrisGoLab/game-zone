// One hand of Taiwanese 16-tile mahjong as a state machine. docs/rules.md is the rules note.
//
//   createGame ─▶ deal 16 each, dealer 17 ─▶ opening flower replacement
//        ┌───────────────────────────────────────────────────────────────┐
//        ▼                                                               │
//   act (turn player: win / concealed kong / added kong / discard)       │
//        │ discard            │ added kong            │ kong             │
//        ▼                    ▼                       ▼                  │
//   claim (others answer)   rob (others may win)    replacement draw ────┤
//        │ win ▶ over         │ win ▶ over                               │
//        │ pong/chow ▶ act    │ all pass ▶ replacement draw ─────────────┤
//        │ kong ▶ replacement draw ──────────────────────────────────────┤
//        └ all pass ▶ next seat draws (16 tiles left ▶ over, a draw) ────┘
//
// Seats are 0..3 in turn order. A seat's wind is (seat - dealer) mod 4, East being the dealer.

import { fullSet, isFlower, isSuited, suitOf, countsOf, PLAY_KINDS } from "./tiles.js";
import { osShuffle } from "./rng.js";
import { isWin } from "./win.js";
import { scoreWin, completes } from "./tai.js";

/** Tiles left when the hand ends in a draw. */
export const RESERVED = 16;
const SEATS = [0, 1, 2, 3];
const sortTiles = (tiles) => tiles.sort((a, b) => a - b);

/**
 * opts: { seed, dealer = 0, roundWind = 0, dealerStreak = 0 }. `seed` only labels the hand; it
 * does not decide the wall: the wall is shuffled from the operating system's random numbers.
 * Tests and replay tools may pass `shuffle` (items in, items out) to deal a known wall.
 * Tests may pass `hands` (four arrays, the dealer's with 17 tiles) and `wall` (draws come from
 * its start, replacement tiles from its end) instead of a seed.
 */
export function createGame(opts = {}) {
  const dealer = opts.dealer ?? 0;
  const state = {
    seed: opts.seed ?? null,
    dealer,
    roundWind: opts.roundWind ?? 0,
    dealerStreak: opts.dealerStreak ?? 0,
    wall: [],
    head: 0,
    tail: 0,
    hands: [[], [], [], []],
    melds: [[], [], [], []],
    flowers: [[], [], [], []],
    discards: [[], [], [], []],
    phase: "act",
    turn: dealer,
    drawn: null,
    canDeclare: true,
    replacement: false,
    lastTile: false,
    opening: true,
    anyClaim: false,
    discard: null,
    claims: null,
    rob: null,
    result: null,
    events: [],
  };
  if (opts.hands) {
    state.hands = opts.hands.map((hand) => hand.slice());
    state.wall = (opts.wall ?? []).slice();
  } else {
    const wall = (opts.shuffle ?? osShuffle)(fullSet());
    for (let round = 0; round < 4; round += 1) {
      for (let i = 0; i < 4; i += 1) state.hands[(dealer + i) % 4].push(...wall.splice(0, 4));
    }
    state.hands[dealer].push(wall.shift());
    state.wall = wall;
  }
  state.tail = state.wall.length;
  emit(state, { type: "deal", dealer });
  // Opening flower replacement, dealer first.
  for (let i = 0; i < 4; i += 1) {
    const seat = (dealer + i) % 4;
    for (;;) {
      const at = state.hands[seat].findIndex(isFlower);
      if (at < 0) break;
      const [flower] = state.hands[seat].splice(at, 1);
      state.flowers[seat].push(flower);
      emit(state, { type: "flower", seat, kind: flower });
      if (remaining(state) === 0) throw new Error("the wall ran out during the opening flower replacement");
      state.tail -= 1;
      state.hands[seat].push(state.wall[state.tail]);
    }
    sortTiles(state.hands[seat]);
  }
  return state;
}

export const remaining = (state) => state.tail - state.head;
export const seatWind = (state, seat) => (seat - state.dealer + 4) % 4;

function emit(state, event) {
  state.events.push({ seq: state.events.length + 1, ...event });
}

function removeTiles(hand, kinds) {
  for (const kind of kinds) {
    const at = hand.indexOf(kind);
    if (at < 0) throw new Error("tile not in hand");
    hand.splice(at, 1);
  }
}

/** Chow pairs from `hand` that take `kind`: [[a, b]] with a < b. */
function chowPairs(hand, kind) {
  if (!isSuited(kind)) return [];
  const has = (k) => k >= 0 && k < PLAY_KINDS && suitOf(k) === suitOf(kind) && hand.includes(k);
  const out = [];
  if (has(kind - 2) && has(kind - 1)) out.push([kind - 2, kind - 1]);
  if (has(kind - 1) && has(kind + 1)) out.push([kind - 1, kind + 1]);
  if (has(kind + 1) && has(kind + 2)) out.push([kind + 1, kind + 2]);
  return out;
}

function claimOptions(state, seat, discarder, kind) {
  const hand = state.hands[seat];
  const options = [];
  if (completes(hand, state.melds[seat].length, kind)) options.push({ type: "win" });
  if (!state.lastTile) {
    const same = hand.filter((k) => k === kind).length;
    if (same >= 3 && remaining(state) > 0) options.push({ type: "kong", kind });
    if (same >= 2) options.push({ type: "pong", kind });
    if (seat === (discarder + 1) % 4) for (const tiles of chowPairs(hand, kind)) options.push({ type: "chow", kind, tiles });
  }
  if (options.length) options.push({ type: "pass" });
  return options;
}

/** What `seat` may do now. Empty when it is not this seat's move. */
export function legalActions(state, seat) {
  if (state.phase === "act" && seat === state.turn) {
    const hand = state.hands[seat];
    const actions = [];
    if (state.canDeclare) {
      if (isWin(countsOf(hand), 5 - state.melds[seat].length)) actions.push({ type: "win" });
      if (remaining(state) > 0) {
        const counts = countsOf(hand);
        for (let kind = 0; kind < PLAY_KINDS; kind += 1) if (counts[kind] === 4) actions.push({ type: "ckong", kind });
        for (const meld of state.melds[seat]) if (meld.type === "pong" && counts[meld.kind] > 0) actions.push({ type: "akong", kind: meld.kind });
      }
    }
    for (const kind of new Set(hand)) actions.push({ type: "discard", kind });
    return actions;
  }
  if (state.phase === "claim" && state.claims.options[seat] && !(seat in state.claims.answers)) return state.claims.options[seat];
  if (state.phase === "rob" && state.rob.options[seat] && !(seat in state.rob.answers)) return state.rob.options[seat];
  return [];
}

const sameAction = (a, b) =>
  a.type === b.type && (a.kind ?? null) === (b.kind ?? null) && JSON.stringify(a.tiles ?? null) === JSON.stringify(b.tiles ?? null);

/** Applies one action. Throws when it is not among `legalActions(state, seat)`. */
export function applyAction(state, seat, action) {
  const legal = legalActions(state, seat).find((candidate) => sameAction(candidate, action));
  if (!legal) throw new Error("illegal action");
  if (state.phase === "act") return act(state, seat, legal);
  if (state.phase === "claim") {
    state.claims.answers[seat] = legal;
    return resolveClaims(state);
  }
  state.rob.answers[seat] = legal;
  return resolveRob(state);
}

function act(state, seat, action) {
  const hand = state.hands[seat];
  if (action.type === "win") {
    const heavenly = state.opening && seat === state.dealer && state.drawn === null;
    const earthly = seat !== state.dealer && !state.anyClaim && state.discards[seat].length === 0 && state.melds[seat].length === 0;
    return finishWin(state, seat, null, state.drawn ?? hand[hand.length - 1], { selfDraw: true, heavenly, earthly, replacement: state.replacement, lastTile: state.lastTile });
  }
  state.opening = false;
  if (action.type === "ckong") {
    removeTiles(hand, [action.kind, action.kind, action.kind, action.kind]);
    state.melds[seat].push({ type: "ckong", kind: action.kind, from: seat });
    state.anyClaim = true;
    emit(state, { type: "ckong", seat, kind: action.kind });
    return drawTile(state, seat, true);
  }
  if (action.type === "akong") {
    removeTiles(hand, [action.kind]);
    emit(state, { type: "akong", seat, kind: action.kind });
    const options = {};
    for (const other of SEATS) {
      if (other !== seat && completes(state.hands[other], state.melds[other].length, action.kind)) options[other] = [{ type: "win" }, { type: "pass" }];
    }
    state.rob = { seat, kind: action.kind, options, answers: {} };
    state.phase = "rob";
    state.drawn = null;
    return resolveRob(state);
  }
  // Discard.
  removeTiles(hand, [action.kind]);
  sortTiles(hand);
  state.discards[seat].push({ kind: action.kind, seq: state.events.length + 1 }); // seq: the order of all discards
  state.discard = { seat, kind: action.kind };
  state.drawn = null;
  state.canDeclare = false;
  emit(state, { type: "discard", seat, kind: action.kind });
  const options = {};
  for (const other of SEATS) {
    if (other === seat) continue;
    const list = claimOptions(state, other, seat, action.kind);
    if (list.length) options[other] = list;
  }
  state.claims = { options, answers: {} };
  state.phase = "claim";
  return resolveClaims(state);
}

/** Seats after `seat` in turn order. */
const after = (seat) => [1, 2, 3].map((step) => (seat + step) % 4);

function resolveClaims(state) {
  const { options, answers } = state.claims;
  const { seat: discarder, kind } = state.discard;
  const order = after(discarder);
  const offers = (seat, types) => options[seat]?.some((o) => types.includes(o.type));
  // A win first, and of several the seat nearest the discarder. Then pong or kong, then chow.
  for (const types of [["win"], ["pong", "kong"], ["chow"]]) {
    for (const seat of order) {
      if (!offers(seat, types)) continue;
      if (!(seat in answers)) return state; // still waiting for an answer that could take the tile
      if (types.includes(answers[seat].type)) return takeDiscard(state, seat, answers[seat], discarder, kind);
    }
  }
  state.claims = null;
  state.discard = null;
  return drawTile(state, (discarder + 1) % 4, false);
}

function takeDiscard(state, seat, answer, discarder, kind) {
  state.claims = null;
  if (answer.type === "win") {
    return finishWin(state, seat, discarder, kind, { selfDraw: false, lastTile: state.lastTile });
  }
  state.opening = false;
  state.anyClaim = true;
  state.discards[discarder][state.discards[discarder].length - 1].claimedBy = seat;
  state.discard = null;
  const hand = state.hands[seat];
  if (answer.type === "chow") {
    removeTiles(hand, answer.tiles);
    state.melds[seat].push({ type: "chow", kind: Math.min(kind, ...answer.tiles), from: discarder, called: kind });
  } else {
    const take = answer.type === "kong" ? 3 : 2;
    removeTiles(hand, new Array(take).fill(kind));
    state.melds[seat].push({ type: answer.type, kind, from: discarder, called: kind });
  }
  emit(state, { type: answer.type, seat, kind, from: discarder, tiles: answer.tiles });
  if (answer.type === "kong") return drawTile(state, seat, true);
  state.turn = seat;
  state.phase = "act";
  state.drawn = null;
  state.canDeclare = false;
  state.replacement = false;
  return state;
}

function resolveRob(state) {
  const { seat: konger, kind, options, answers } = state.rob;
  for (const seat of after(konger)) {
    if (!options[seat]) continue;
    if (!(seat in answers)) return state;
    if (answers[seat].type === "win") {
      state.rob = null;
      return finishWin(state, seat, konger, kind, { selfDraw: false, robKong: true, lastTile: false });
    }
  }
  state.rob = null;
  const meld = state.melds[konger].find((m) => m.type === "pong" && m.kind === kind);
  meld.type = "kong";
  meld.added = true;
  state.anyClaim = true;
  return drawTile(state, konger, true);
}

/** `seat` draws: from the front of the wall, or from its end for a replacement tile. */
function drawTile(state, seat, replacement) {
  if (!replacement && remaining(state) <= RESERVED) return finishDraw(state);
  let fromEnd = replacement;
  let kind;
  for (;;) {
    if (remaining(state) === 0) return finishDraw(state);
    if (fromEnd) {
      state.tail -= 1;
      kind = state.wall[state.tail];
    } else {
      kind = state.wall[state.head];
      state.head += 1;
    }
    if (!isFlower(kind)) break;
    state.flowers[seat].push(kind);
    emit(state, { type: "flower", seat, kind });
    fromEnd = true;
  }
  state.hands[seat].push(kind);
  state.turn = seat;
  state.phase = "act";
  state.drawn = kind;
  state.canDeclare = true;
  state.replacement = fromEnd;
  state.lastTile = remaining(state) <= RESERVED;
  emit(state, { type: "draw", seat, kind, replacement: fromEnd });
  return state;
}

function finishDraw(state) {
  state.phase = "over";
  state.claims = null;
  state.discard = null;
  state.result = { type: "draw" };
  emit(state, { type: "drawGame" });
  return state;
}

function finishWin(state, winner, from, winTile, flags) {
  const concealed = state.hands[winner].slice();
  if (!flags.selfDraw) concealed.push(winTile);
  sortTiles(concealed);
  const score = scoreWin({
    concealed,
    melds: state.melds[winner].map((m) => ({ type: m.type, kind: m.kind })),
    flowers: state.flowers[winner],
    winTile,
    selfDraw: flags.selfDraw,
    seatWind: seatWind(state, winner),
    roundWind: state.roundWind,
    isDealer: winner === state.dealer,
    dealerStreak: state.dealerStreak,
    discarderIsDealer: from === state.dealer,
    replacement: Boolean(flags.replacement),
    lastTile: Boolean(flags.lastTile),
    robKong: Boolean(flags.robKong),
    heavenly: Boolean(flags.heavenly),
    earthly: Boolean(flags.earthly) && !flags.heavenly,
  });
  if (!score) throw new Error("a win was declared on tiles that are not a win");
  if (!flags.selfDraw && !flags.robKong) state.discards[from][state.discards[from].length - 1].claimedBy = winner;
  state.phase = "over";
  state.discard = null;
  state.result = {
    type: "win",
    winner,
    from,
    winTile,
    selfDraw: flags.selfDraw,
    robKong: Boolean(flags.robKong),
    concealed,
    score,
  };
  emit(state, { type: "win", seat: winner, from, kind: winTile, selfDraw: flags.selfDraw, tai: score.total });
  return state;
}

/** The dealer, streak and round wind of the hand after this one. */
export function nextHand(state) {
  const keeps = state.result.type === "draw" || state.result.winner === state.dealer;
  if (keeps) return { dealer: state.dealer, dealerStreak: state.dealerStreak + 1, roundWind: state.roundWind };
  const dealer = (state.dealer + 1) % 4;
  return { dealer, dealerStreak: 0, roundWind: dealer === 0 ? (state.roundWind + 1) % 4 : state.roundWind };
}

/** What `seat` can see. Other hands are counts; a concealed kong shows no face until the hand is over. */
export function viewFor(state, seat) {
  const over = state.phase === "over";
  return {
    seat,
    dealer: state.dealer,
    roundWind: state.roundWind,
    dealerStreak: state.dealerStreak,
    wall: Math.max(0, remaining(state) - RESERVED),
    phase: state.phase,
    turn: state.turn,
    lastTile: state.lastTile,
    discard: state.discard,
    players: SEATS.map((s) => ({
      seat: s,
      wind: seatWind(state, s),
      count: state.hands[s].length,
      hand: s === seat || over ? state.hands[s].slice() : null,
      melds: state.melds[s].map((m) => (m.type === "ckong" && s !== seat && !over ? { type: "ckong", kind: null, from: s } : { ...m })),
      flowers: state.flowers[s].slice(),
      discards: state.discards[s].map((d) => ({ ...d })),
    })),
    drawn: seat === state.turn && state.phase === "act" ? state.drawn : null,
    options: legalActions(state, seat),
    waitingFor: waitingSeats(state),
    result: state.result,
    events: state.events.length,
  };
}

/** Seats the hand is waiting on right now. */
export function waitingSeats(state) {
  if (state.phase === "act") return [state.turn];
  if (state.phase === "claim") return Object.keys(state.claims.options).map(Number).filter((s) => !(s in state.claims.answers));
  if (state.phase === "rob") return Object.keys(state.rob.options).map(Number).filter((s) => !(s in state.rob.answers));
  return [];
}
