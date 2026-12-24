// Tai (台) count of a winning hand. docs/rules.md is the rules note this follows:
// every item here has a row there, and the tests' expected numbers were worked out
// by hand from that note, not from this file.

import { countsOf, isDragon, isHonor, isWind, suitOf, flowerGroup, flowerNumber, WIND_START, PLAY_KINDS } from "./tiles.js";
import { decompose, waitsOf } from "./win.js";

export const TAI = {
  dealer: { zh: "莊家", en: "Dealer", tai: 1 },
  streak: { zh: "連莊", en: "Dealer streak", tai: 2 }, // per consecutive hand
  concealed: { zh: "門清", en: "Concealed hand", tai: 1 },
  selfDraw: { zh: "自摸", en: "Self-draw", tai: 1 },
  concealedSelfDraw: { zh: "門清自摸", en: "Concealed self-draw", tai: 3 },
  roundWind: { zh: "圈風", en: "Round wind", tai: 1 },
  seatWind: { zh: "門風", en: "Seat wind", tai: 1 },
  dragon: { zh: "三元牌", en: "Dragon pong", tai: 1 },
  seatFlower: { zh: "正花", en: "Seat flower", tai: 1 },
  flowerSet: { zh: "花槓", en: "Flower set", tai: 2 },
  robKong: { zh: "搶槓", en: "Robbing a kong", tai: 1 },
  replacement: { zh: "槓上開花", en: "Win on a replacement tile", tai: 1 },
  lastDraw: { zh: "海底撈月", en: "Last tile self-draw", tai: 1 },
  lastDiscard: { zh: "河底撈魚", en: "Last discard", tai: 1 },
  singleWait: { zh: "獨聽", en: "Single wait", tai: 1 },
  allMelded: { zh: "全求人", en: "All melded", tai: 2 },
  allChows: { zh: "平胡", en: "All chows", tai: 2 },
  threeConcealed: { zh: "三暗刻", en: "Three concealed pongs", tai: 2 },
  fourConcealed: { zh: "四暗刻", en: "Four concealed pongs", tai: 5 },
  fiveConcealed: { zh: "五暗刻", en: "Five concealed pongs", tai: 8 },
  allPongs: { zh: "碰碰胡", en: "All pongs", tai: 4 },
  halfFlush: { zh: "混一色", en: "Half flush", tai: 4 },
  fullFlush: { zh: "清一色", en: "Full flush", tai: 8 },
  allHonors: { zh: "字一色", en: "All honors", tai: 16 },
  smallDragons: { zh: "小三元", en: "Small three dragons", tai: 4 },
  bigDragons: { zh: "大三元", en: "Big three dragons", tai: 8 },
  smallWinds: { zh: "小四喜", en: "Small four winds", tai: 8 },
  bigWinds: { zh: "大四喜", en: "Big four winds", tai: 16 },
  heavenly: { zh: "天胡", en: "Heavenly hand", tai: 24 },
  earthly: { zh: "地胡", en: "Earthly hand", tai: 16 },
};

const item = (id, times = 1) => ({ id, zh: TAI[id].zh, en: TAI[id].en, tai: TAI[id].tai * times, ...(times > 1 ? { times } : {}) });

/** Tiles a meld holds, for the "four already held" check on waits. */
function meldKinds(meld) {
  if (meld.type === "chow") return [meld.kind, meld.kind + 1, meld.kind + 2];
  return new Array(meld.type === "pong" ? 3 : 4).fill(meld.kind);
}

/**
 * ctx = {
 *   concealed: kinds in hand, the winning tile included (17 minus 3 per meld),
 *   melds: [{type: "chow" | "pong" | "kong" | "ckong", kind}]  (ckong = concealed kong),
 *   flowers: kinds, winTile: kind, selfDraw: bool,
 *   seatWind: 0..3 (0 = East, the dealer), roundWind: 0..3,
 *   isDealer, dealerStreak, discarderIsDealer,
 *   replacement, lastTile, robKong, heavenly, earthly
 * }
 * Returns null when the tiles are not a win; otherwise
 * { total, items, vsDealer, waits, sets, pair }: `vsDealer` is the dealer's extra tai on a
 * non-dealer's self-draw, which only the dealer owes and is kept out of `total`.
 */
export function scoreWin(ctx) {
  const melds = ctx.melds ?? [];
  const flowers = ctx.flowers ?? [];
  const need = 5 - melds.length;
  const counts = countsOf(ctx.concealed);
  const decompositions = decompose(counts, need);
  if (decompositions.length === 0) return null;

  const before = counts.slice();
  before[ctx.winTile] -= 1;
  if (before[ctx.winTile] < 0) throw new Error("the winning tile is not in the hand");
  const held = before.slice();
  for (const meld of melds) for (const kind of meldKinds(meld)) held[kind] += 1;
  const waits = waitsOf(before, need, held);
  const special = Boolean(ctx.heavenly || ctx.earthly);

  let best = null;
  for (const d of decompositions) {
    const items = scoreDecomposition(ctx, d, melds, flowers, waits, special);
    const total = items.reduce((sum, it) => sum + it.tai, 0);
    if (!best || total > best.total) best = { total, items, sets: d.sets, pair: d.pair };
  }

  const dealerTai = [item("dealer")];
  if (ctx.dealerStreak > 0) dealerTai.push(item("streak", ctx.dealerStreak));
  const dealerSum = dealerTai.reduce((sum, it) => sum + it.tai, 0);
  let vsDealer = 0;
  if (ctx.isDealer || (!ctx.selfDraw && ctx.discarderIsDealer)) {
    best.items.unshift(...dealerTai);
    best.total += dealerSum;
  } else if (ctx.selfDraw) {
    vsDealer = dealerSum;
  }
  return { total: best.total, items: best.items, vsDealer, waits, sets: best.sets, pair: best.pair };
}

function scoreDecomposition(ctx, d, melds, flowers, waits, special) {
  const items = [];
  const win = ctx.winTile;
  const sets = [...melds.map((m) => ({ type: m.type === "chow" ? "chow" : "pong", kind: m.kind })), ...d.sets];
  const chows = sets.filter((s) => s.type === "chow");
  const pongs = sets.filter((s) => s.type === "pong");
  const exposed = melds.filter((m) => m.type !== "ckong").length;

  if (ctx.heavenly) items.push(item("heavenly"));
  if (ctx.earthly) items.push(item("earthly"));

  // Concealed / self-draw.
  if (!special) {
    if (exposed === 0 && ctx.selfDraw) items.push(item("concealedSelfDraw"));
    else if (exposed === 0) items.push(item("concealed"));
    else if (ctx.selfDraw) items.push(item("selfDraw"));
  }

  // How the hand was completed.
  if (ctx.robKong) items.push(item("robKong"));
  if (ctx.replacement && ctx.selfDraw && !special) items.push(item("replacement"));
  if (ctx.lastTile && !special) items.push(item(ctx.selfDraw ? "lastDraw" : "lastDiscard"));

  // Tile groups.
  const kinds = [...ctx.concealed, ...melds.flatMap(meldKinds)];
  const suits = new Set(kinds.filter((k) => !isHonor(k)).map(suitOf));
  const hasHonor = kinds.some(isHonor);
  const allHonors = suits.size === 0;
  const noHonorAnywhere = !hasHonor;

  const allMelded = melds.length === 5 && exposed === 5 && !ctx.selfDraw;
  const allChows = chows.length === 5 && noHonorAnywhere && flowers.length === 0 && !ctx.selfDraw && waits.length >= 2 && !special;
  if (allMelded) items.push(item("allMelded"));
  if (allChows) items.push(item("allChows"));
  if (waits.length === 1 && !allMelded && !special) items.push(item("singleWait"));

  // Concealed pongs: a pong finished by someone else's tile is not concealed, unless that
  // tile can sit in a chow or the pair of this reading instead.
  const winInChow = d.sets.some((s) => s.type === "chow" && win >= s.kind && win <= s.kind + 2);
  const ronBreaksPong = !ctx.selfDraw && d.sets.some((s) => s.type === "pong" && s.kind === win) && !winInChow && d.pair !== win;
  const concealedPongs = d.sets.filter((s) => s.type === "pong").length - (ronBreaksPong ? 1 : 0) + melds.filter((m) => m.type === "ckong").length;
  if (concealedPongs >= 5) items.push(item("fiveConcealed"));
  else if (concealedPongs === 4) items.push(item("fourConcealed"));
  else if (concealedPongs === 3) items.push(item("threeConcealed"));

  if (allHonors) items.push(item("allHonors"));
  else {
    if (chows.length === 0) items.push(item("allPongs"));
    if (suits.size === 1) items.push(item(hasHonor ? "halfFlush" : "fullFlush"));
  }

  // Dragons.
  const dragonPongs = pongs.filter((s) => isDragon(s.kind)).length;
  if (dragonPongs === 3) items.push(item("bigDragons"));
  else if (dragonPongs === 2 && isDragon(d.pair)) items.push(item("smallDragons"));
  else if (dragonPongs > 0) items.push(item("dragon", dragonPongs));

  // Winds.
  const windPongs = pongs.filter((s) => isWind(s.kind));
  if (windPongs.length === 4) items.push(item("bigWinds"));
  else if (windPongs.length === 3 && isWind(d.pair)) items.push(item("smallWinds"));
  else {
    if (windPongs.some((s) => s.kind === WIND_START + ctx.roundWind)) items.push(item("roundWind"));
    if (windPongs.some((s) => s.kind === WIND_START + ctx.seatWind)) items.push(item("seatWind"));
  }

  // Flowers: a whole group of four is a flower set; otherwise the one that matches the seat.
  for (const group of [0, 1]) {
    const mine = flowers.filter((f) => flowerGroup(f) === group);
    if (mine.length === 4) items.push(item("flowerSet"));
    else if (mine.some((f) => flowerNumber(f) === ctx.seatWind + 1)) items.push(item("seatFlower"));
  }
  return items;
}

/** Whether `kind` completes a hand of `concealed` (one tile short) with `meldCount` melds. */
export function completes(concealed, meldCount, kind) {
  if (kind >= PLAY_KINDS) return false;
  const counts = countsOf(concealed);
  counts[kind] += 1;
  return decompose(counts, 5 - meldCount).length > 0;
}
