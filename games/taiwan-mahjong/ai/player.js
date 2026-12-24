// The rule-based seat: no model, no lookahead beyond one tile.
//
// It works from three rough readings of the table:
//
//   distance  how many tiles the hand is from ready, and how many unseen tiles would move it on
//   chance    how often a hand that far from ready, with that many draws left, goes on to win
//             (WIN_CHANCE, measured by ai/calibrate.mjs)
//   danger    the chance that a discard gives somebody the hand (ai/defence.js)
//
//   discard  ─ the hand's own order first: closest to ready, then most useful tiles, then the
//              tile least worth keeping. It walks down that order to the first tile whose
//              danger is acceptable for how close the hand would be (MAX_DANGER). A ready hand
//              pushes almost anything; a hand far from ready, or late in the wall, gives up
//              tiles to stay safe. Taiwanese rules have no furiten, so no tile is ever counted
//              as certain: "safe" means less likely.
//   claims   ─ always win. A chow, pong or kong only when it brings the hand closer (a kong or
//              a set that carries a tai may also keep the distance), when the chance it buys
//              beats the chance of the hand as it is plus the premium for staying concealed,
//              and when the tile it then has to throw is not too dangerous. So a concealed
//              hand early in the wall stays concealed and a slow hand later takes the speed.
//
// It sees what its seat sees (`viewFor`): its own tiles, every meld and every discard.
// Each choice comes with its reasons, which is what the "hint" shows a human player.

import { countsOf, isDragon, isHonor, isSuited, rankOf, tileName, WIND_START, PLAY_KINDS } from "../engine/tiles.js";
import { shanten, usefulTiles } from "./shanten.js";
import { readTable, dangerOf, mainThreat, safetyOf } from "./defence.js";

/**
 * How often a seat went on to win. Rows: tiles from ready after its discard, 0 to 5 and more.
 * Columns: its own draws left, 0-2, 3-5, 6-8, 9-11, 12-14, 15+. Measured with ai/calibrate.mjs;
 * cells with too few samples follow their neighbours. Used to weigh a claim against waiting.
 */
const WIN_CHANCE = [
  [0.15, 0.32, 0.44, 0.55, 0.66, 0.75],
  [0.02, 0.08, 0.18, 0.31, 0.49, 0.55],
  [0.0, 0.01, 0.1, 0.2, 0.34, 0.36],
  [0.0, 0.0, 0.04, 0.1, 0.22, 0.35],
  [0.0, 0.0, 0.02, 0.09, 0.16, 0.17],
  [0.0, 0.0, 0.01, 0.07, 0.09, 0.15],
];
/** How much more a win with a concealed hand is worth than a win with an opened one. */
const CONCEALED_PREMIUM = 0.4;
/** How much a set of dragons, of the seat's wind or of the round's wind adds. */
const VALUED_SET = 0.3;
const CLAIM_MARGIN = 0.005;
/**
 * The most danger a discard may carry, by how far the hand is from ready after it: a ready
 * hand pushes almost anything, a hand four tiles away gives up at a few percent.
 */
const MAX_DANGER = [0.3, 0.12, 0.09, 0.065, 0.045, 0.04];
/** How large a share of its useful tiles a discard gives up for each point of danger avoided. */
const SAFETY_WEIGHT = [4, 4, 8, 8, 8, 8];

const winChance = (away, drawsLeft) => WIN_CHANCE[Math.min(5, Math.max(0, away))][Math.min(5, Math.floor(drawsLeft / 3))];

/** The danger a hand `away` tiles from ready accepts, with `drawsLeft` draws to go. */
function maxDanger(away, drawsLeft) {
  const row = Math.min(5, Math.max(0, away));
  // Late in the wall a hand that is not ready has little left to gain.
  const late = row === 0 ? 1 : Math.max(0.35, Math.min(1, (drawsLeft + 1) / 9));
  return MAX_DANGER[row] * late;
}

function seenCounts(view) {
  const seen = new Array(PLAY_KINDS).fill(0);
  const me = view.players[view.seat];
  for (const kind of me.hand) seen[kind] += 1;
  for (const player of view.players) {
    for (const meld of player.melds) {
      if (meld.kind === null) continue;
      if (meld.type === "chow") for (const k of [meld.kind, meld.kind + 1, meld.kind + 2]) seen[k] += 1;
      else seen[meld.kind] += meld.type === "pong" ? 3 : 4;
    }
    for (const discard of player.discards) if (discard.claimedBy === undefined) seen[discard.kind] += 1;
  }
  return seen;
}

const isValued = (kind, me, view) => isDragon(kind) || kind === WIND_START + me.wind || kind === WIND_START + view.roundWind;

/** How much a tile is worth keeping when everything else is equal. Lower goes first. */
function keepValue(kind, counts, view) {
  const mine = view.players[view.seat];
  if (isHonor(kind)) {
    const valued = isValued(kind, mine, view);
    if (counts[kind] >= 2) return valued ? 9 : 6;
    return valued ? 2 : 0;
  }
  const rank = rankOf(kind);
  const edge = Math.min(rank - 1, 9 - rank); // 0 for 1 and 9, 4 for 5
  return 3 + Math.min(edge, 3);
}

/**
 * Every discard with what it leaves and how dangerous it is, the hand's favourite first:
 * closest to ready, then most useful tiles (a safer tile may give up a few), then least worth
 * keeping, then the seeded tie-break.
 */
function rankDiscards(counts, need, seen, view, table, rng) {
  const rows = [];
  for (let kind = 0; kind < PLAY_KINDS; kind += 1) {
    if (counts[kind] === 0) continue;
    counts[kind] -= 1;
    const after = usefulTiles(counts, need, seen);
    counts[kind] += 1;
    const danger = dangerOf(table, kind);
    const worth = after.total * Math.max(0, 1 - SAFETY_WEIGHT[Math.min(5, Math.max(0, after.shanten))] * danger);
    rows.push({ kind, shanten: after.shanten, useful: after.kinds, total: after.total, worth, keep: keepValue(kind, counts, view), danger, tie: rng() });
  }
  rows.sort((a, b) => a.shanten - b.shanten || b.worth - a.worth || a.keep - b.keep || a.tie - b.tie);
  return rows;
}

/** The tile the hand alone would throw, with no thought for anyone else. */
const handFavourite = (rows) => rows.reduce((best, row) => (row.shanten - best.shanten || best.total - row.total || row.keep - best.keep || row.tie - best.tie) < 0 ? row : best, rows[0]);

/**
 * Walks down the hand's list to the first tile that is safe enough for how close the hand
 * would be; when none is, the least dangerous tile.
 */
function pickDiscard(rows, drawsLeft) {
  for (const row of rows) if (row.danger <= maxDanger(row.shanten, drawsLeft)) return row;
  return rows.reduce((best, row) => (row.danger < best.danger ? row : best), rows[0]);
}

const without = (counts, kinds) => {
  const out = counts.slice();
  for (const kind of kinds) out[kind] -= 1;
  return out;
};

/**
 * The seat's move for `view` (it must have options). Returns { action, reason }.
 * `rng` only breaks exact ties, so a seeded rng replays the same hand.
 */
export function chooseAction(view, rng) {
  const options = view.options;
  if (options.length === 0) throw new Error("it is not this seat's move");
  const me = view.players[view.seat];
  const need = 5 - me.melds.length;
  const counts = countsOf(me.hand);
  const seen = seenCounts(view);

  const win = options.find((o) => o.type === "win");
  if (win) return { action: win, reason: { kind: "win" } };

  const table = readTable(view, seen);
  const threat = mainThreat(table);
  const drawsLeft = Math.floor(view.wall / 4);
  const opened = me.melds.some((m) => m.type !== "ckong");
  const about = (row) => (threat ? { where: threat.where, melds: threat.melds, turns: threat.turns, safety: safetyOf(table, threat, row.kind) } : null);

  if (view.phase === "act") {
    const ranked = rankDiscards(counts, need, seen, view, table, rng);
    const favourite = handFavourite(ranked);
    for (const option of options) {
      // A kong when it does not set the hand back; not an added kong on a tile somebody may be waiting for.
      if (option.type === "ckong") {
        const after = shanten(without(counts, [option.kind, option.kind, option.kind, option.kind]), need - 1);
        if (after <= favourite.shanten) return { action: option, reason: { kind: "kong", tile: option.kind, before: favourite.shanten, after } };
      }
      if (option.type === "akong" && dangerOf(table, option.kind) < 0.05) {
        const after = shanten(without(counts, [option.kind]), need);
        if (after <= favourite.shanten) return { action: option, reason: { kind: "kong", tile: option.kind, before: favourite.shanten, after } };
      }
    }
    const pick = pickDiscard(ranked, drawsLeft);
    const action = options.find((o) => o.type === "discard" && o.kind === pick.kind);
    const reason = { kind: "discard", tile: pick.kind, shanten: pick.shanten, useful: pick.useful, total: pick.total, lone: counts[pick.kind] === 1, honor: isHonor(pick.kind), edge: isSuited(pick.kind) && (rankOf(pick.kind) === 1 || rankOf(pick.kind) === 9) };
    if (threat) {
      reason.threat = about(pick);
      // The hand wanted another tile; this one was chosen because it is less likely to be claimed for a win.
      if (pick !== favourite) reason.instead = { tile: favourite.kind, shanten: favourite.shanten };
    }
    return { action, reason };
  }

  // A claim on someone's discard (or a kong to rob, where win was the only real option).
  const now = shanten(counts, need);
  const stay = winChance(now, drawsLeft) * (1 + (opened ? 0 : CONCEALED_PREMIUM));
  let pick = null;
  let faster = false; // some claim would bring the hand closer to ready
  let risky = false; // ... but the tile it would then have to throw is too dangerous
  for (const option of options) {
    if (option.type === "pass") continue;
    const carriesTai = isValued(option.kind, me, view) && option.type !== "chow";
    let after;
    if (option.type === "kong") {
      after = shanten(without(counts, [option.kind, option.kind, option.kind]), need - 1);
    } else {
      const taken = option.type === "pong" ? [option.kind, option.kind] : option.tiles;
      const rows = rankDiscards(without(counts, taken), need - 1, seen, view, table, () => 0);
      const best = pickDiscard(rows, drawsLeft);
      after = best.shanten;
      const closer = rows[0].shanten < now; // the hand's own discard would bring it closer
      if (closer) faster = true;
      // ... but that tile is too dangerous, and the tile that is safe enough breaks the hand up again
      if (closer && (after >= now || best.danger > maxDanger(after, drawsLeft))) risky = true;
      if (after < now && best.danger > maxDanger(after, drawsLeft)) continue;
    }
    if (after < now) faster = true;
    // Only a claim that brings the hand closer; a kong or a set that carries a tai may also keep the distance.
    else if (after > now || option.type === "chow" || (option.type === "pong" && !carriesTai)) continue;
    // A concealed hand gives up its premium, so the claim has to buy enough speed to be worth it.
    const score = winChance(after, drawsLeft) * (1 + (carriesTai ? VALUED_SET : 0)) * (option.type === "kong" ? 1.05 : 1);
    if (score > stay + CLAIM_MARGIN && (!pick || score > pick.score)) pick = { option, after, score, carriesTai };
  }
  if (pick) return { action: pick.option, reason: { kind: "claim", claim: pick.option.type, tile: pick.option.kind, before: now, after: pick.after, valued: pick.carriesTai, concealed: !opened } };
  return { action: options.find((o) => o.type === "pass"), reason: { kind: "pass", before: now, faster, risky, concealed: !opened, threat: threat ? { where: threat.where, melds: threat.melds, turns: threat.turns } : null } };
}

const away = (n) => (n <= 0 ? "聽牌" : `離聽牌差 ${n} 張`);
const CLAIM_ZH = { pong: "碰", kong: "槓", chow: "吃" };
const WHERE_ZH = ["你", "下家", "對家", "上家"];
const SAFETY_ZH = {
  gone: "這張其餘的都已經看得到了，沒有人能胡它。",
  passed: "有人剛打過這張而他沒有胡，他現在不是在等這張。",
  own: "他自己打過這張，比較不像在等它（台灣麻將沒有振聽，所以不是保證）。",
  seenHonor: "這張字牌已經出現三張，很難被胡。",
  seen: "這張已經出現三張，能等它的牌型很少。",
  otherSuit: "他副露的都是同一門花色，這張不是那一門。",
  least: "它是目前手上最不容易放槍的一張。",
};
const looksReady = (t) => `${WHERE_ZH[t.where]}看起來快聽牌了（${t.melds > 0 ? `已經亮出 ${t.melds} 組、` : ""}打了 ${t.turns} 張）`;

/** The reasons as one sentence, for the hint. A template: nothing here is generated by a model. */
export function explain(reason) {
  if (reason.kind === "win") return "可以胡牌，直接胡。";
  if (reason.kind === "kong") return `槓${tileName(reason.tile)}：多補一張牌，手牌不會退步（${away(reason.after)}）。`;
  if (reason.kind === "claim") {
    const gain = reason.after < reason.before ? `手牌從「${away(reason.before)}」變成「${away(reason.after)}」` : `手牌不會退步（${away(reason.after)}）`;
    return `${CLAIM_ZH[reason.claim]}${tileName(reason.tile)}：${gain}${reason.valued ? "，而且這組有台" : reason.concealed ? "，現在搶速度比留門清划算" : ""}。`;
  }
  if (reason.kind === "pass") {
    if (!reason.faster) return `不用叫這張：叫了也不會更接近聽牌（現在${away(reason.before)}）。`;
    if (reason.risky && reason.threat) return `先不叫：${looksReady(reason.threat)}，叫了之後要打的牌太危險。`;
    if (reason.concealed) return `先不叫：叫了只快一步，現在留著門清比較值得（門清、門清自摸都有台）。現在${away(reason.before)}。`;
    return `先不叫：叫了之後手牌沒有比現在好（現在${away(reason.before)}）。`;
  }
  const next = reason.shanten <= 0
    ? `打掉後就聽牌，聽 ${reason.useful.map(tileName).join("、") || "（已無牌可聽）"}，還有 ${reason.total} 張沒出現。`
    : `打掉後${away(reason.shanten)}，有 ${reason.useful.length} 種、共 ${reason.total} 張牌能讓手牌前進。`;
  if (reason.instead) {
    return `打${tileName(reason.tile)}，先守：${looksReady(reason.threat)}。手牌原本最想打${tileName(reason.instead.tile)}，但那張比較危險。${SAFETY_ZH[reason.threat.safety]}${next}`;
  }
  const why = reason.honor && reason.lone ? "它是孤張字牌，最難用上。" : reason.edge && reason.lone ? "它是孤張的么九牌，能搭的牌最少。" : reason.lone ? "它和其他牌搭不起來。" : "拆掉它損失最小。";
  const watch = reason.threat ? `注意${looksReady(reason.threat)}${reason.shanten <= 0 ? "，但你也聽牌了，值得拼。" : "。"}` : "";
  return `打${tileName(reason.tile)}：${next}${why}${watch}`;
}
