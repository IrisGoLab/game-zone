// Tile kinds for Taiwanese 16-tile mahjong.
//
//   0..8   1m..9m  characters (萬)
//   9..17  1p..9p  dots (筒)
//  18..26  1s..9s  bamboo (條)
//  27..30  E S W N winds (東南西北)
//  31..33  Z F B   dragons (中 發 白)
//  34..37  f1..f4  seasons (春夏秋冬)
//  38..41  g1..g4  plants (梅蘭竹菊)
//
// A tile is its kind number; the four copies of a kind are not told apart.

export const PLAY_KINDS = 34;
export const ALL_KINDS = 42;
export const WIND_START = 27;
export const DRAGON_START = 31;
export const FLOWER_START = 34;

const HONOR_CODES = ["E", "S", "W", "N", "Z", "F", "B"];
const SUIT_CODES = ["m", "p", "s"];

export const isFlower = (kind) => kind >= FLOWER_START;
export const isHonor = (kind) => kind >= WIND_START && kind < FLOWER_START;
export const isWind = (kind) => kind >= WIND_START && kind < DRAGON_START;
export const isDragon = (kind) => kind >= DRAGON_START && kind < FLOWER_START;
export const isSuited = (kind) => kind < WIND_START;
/** 0, 1 or 2 for a suited tile; -1 for honors and flowers. */
export const suitOf = (kind) => (kind < WIND_START ? Math.floor(kind / 9) : -1);
/** 1..9 for a suited tile. */
export const rankOf = (kind) => (kind % 9) + 1;
/** 1..4: the seat number a flower belongs to (春/梅 = 1 = East ... 冬/菊 = 4 = North). */
export const flowerNumber = (kind) => ((kind - FLOWER_START) % 4) + 1;
/** 0 for the seasons, 1 for the plants. */
export const flowerGroup = (kind) => Math.floor((kind - FLOWER_START) / 4);

export function tileCode(kind) {
  if (kind < WIND_START) return `${rankOf(kind)}${SUIT_CODES[suitOf(kind)]}`;
  if (kind < FLOWER_START) return HONOR_CODES[kind - WIND_START];
  return `${flowerGroup(kind) === 0 ? "f" : "g"}${flowerNumber(kind)}`;
}

/**
 * "123m 456p EE Z f1 g2" -> kinds. Digits collect until a suit letter;
 * capital letters are honors; f/g followed by a digit is a flower.
 */
export function parseTiles(text) {
  const out = [];
  let digits = [];
  const chars = [...text.replace(/\s+/g, "")];
  for (let i = 0; i < chars.length; i += 1) {
    const c = chars[i];
    if (c >= "1" && c <= "9") {
      digits.push(Number(c));
    } else if ((c === "f" || c === "g") && digits.length === 0) {
      const n = Number(chars[i + 1]);
      if (!(n >= 1 && n <= 4)) throw new Error(`bad flower in "${text}"`);
      out.push(FLOWER_START + (c === "f" ? 0 : 4) + n - 1);
      i += 1;
    } else if (SUIT_CODES.includes(c)) {
      if (digits.length === 0) throw new Error(`suit without ranks in "${text}"`);
      const suit = SUIT_CODES.indexOf(c);
      for (const d of digits) out.push(suit * 9 + d - 1);
      digits = [];
    } else if (HONOR_CODES.includes(c) && digits.length === 0) {
      out.push(WIND_START + HONOR_CODES.indexOf(c));
    } else {
      throw new Error(`cannot read "${c}" in "${text}"`);
    }
  }
  if (digits.length) throw new Error(`ranks without a suit in "${text}"`);
  return out;
}

export const formatTiles = (kinds) => kinds.map(tileCode).join(" ");

/** The 144 tiles: four of each playing kind and one of each flower. */
export function fullSet() {
  const tiles = [];
  for (let kind = 0; kind < PLAY_KINDS; kind += 1) tiles.push(kind, kind, kind, kind);
  for (let kind = FLOWER_START; kind < ALL_KINDS; kind += 1) tiles.push(kind);
  return tiles;
}

/** Counts per playing kind (flowers are not counted). */
export function countsOf(kinds) {
  const counts = new Array(PLAY_KINDS).fill(0);
  for (const kind of kinds) {
    if (kind >= PLAY_KINDS) throw new Error("flowers are not part of a hand");
    counts[kind] += 1;
  }
  return counts;
}

const RANK_ZH = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];
const SUIT_ZH = ["萬", "筒", "條"];
const HONOR_ZH = ["東", "南", "西", "北", "中", "發", "白"];
const FLOWER_ZH = ["春", "夏", "秋", "冬", "梅", "蘭", "竹", "菊"];
export const WIND_ZH = ["東", "南", "西", "北"];

/** The tile's name as it is said: 三萬, 東, 白, 春. */
export function tileName(kind) {
  if (kind < WIND_START) return `${RANK_ZH[rankOf(kind) - 1]}${SUIT_ZH[suitOf(kind)]}`;
  if (kind < FLOWER_START) return HONOR_ZH[kind - WIND_START];
  return FLOWER_ZH[kind - FLOWER_START];
}
