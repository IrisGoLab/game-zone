// The tiles, drawn here as SVG. No image files, no mahjong glyph font: the suits are our own
// shapes (discs for 筒, rods for 條), the rest is ordinary text in the reader's system font,
// with a small Arabic number in the corner of every suited tile.

const INK = "#24324b";
const RED = "#c5412f";
const GREEN = "#1f7a5c";
const BLUE = "#2c62a3";
const FACE = "#fbf7ec";
const EDGE = "#cfc4a8";
const FONT = `"Songti TC","Noto Serif TC","Noto Serif CJK TC","PMingLiU","Noto Sans TC","PingFang TC",serif`;

const RANKS = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];
const HONORS = ["東", "南", "西", "北", "中", "發", "白"];
const FLOWERS = ["春", "夏", "秋", "冬", "梅", "蘭", "竹", "菊"];
const NAMES = (() => {
  const out = [];
  for (const suit of ["萬", "筒", "條"]) for (const rank of RANKS) out.push(rank + suit);
  return [...out, ...HONORS, ...FLOWERS];
})();

export const tileName = (kind) => NAMES[kind] ?? "牌";

// Disc centres [x, y, r] on the 60 x 80 face.
const DISCS = [
  [[30, 43, 14]],
  [[30, 27, 9.5], [30, 59, 9.5]],
  [[17, 24, 8], [30, 43, 8], [43, 62, 8]],
  [[19, 28, 8.5], [41, 28, 8.5], [19, 59, 8.5], [41, 59, 8.5]],
  [[18, 26, 7.5], [42, 26, 7.5], [30, 43, 7.5], [18, 60, 7.5], [42, 60, 7.5]],
  [[19, 23, 7], [41, 23, 7], [19, 43, 7], [41, 43, 7], [19, 63, 7], [41, 63, 7]],
  [[15, 21, 6], [30, 21, 6], [45, 21, 6], [20, 42, 6.5], [40, 42, 6.5], [20, 62, 6.5], [40, 62, 6.5]],
  [[19, 20, 6], [41, 20, 6], [19, 35, 6], [41, 35, 6], [19, 50, 6], [41, 50, 6], [19, 65, 6], [41, 65, 6]],
  [[15, 22, 6], [30, 22, 6], [45, 22, 6], [15, 43, 6], [30, 43, 6], [45, 43, 6], [15, 64, 6], [30, 64, 6], [45, 64, 6]],
];
const DISC_COLOURS = [BLUE, RED, GREEN];

// Rods [x, y, height, colour index] (x is the rod's centre, y its top).
const ROD = 0;
const ROD_RED = 1;
const RODS = [
  [[30, 18, 50, ROD_RED]],
  [[30, 16, 22, ROD], [30, 46, 22, ROD]],
  [[30, 16, 22, ROD], [19, 46, 22, ROD], [41, 46, 22, ROD]],
  [[19, 16, 22, ROD], [41, 16, 22, ROD], [19, 46, 22, ROD], [41, 46, 22, ROD]],
  [[17, 16, 22, ROD], [43, 16, 22, ROD], [30, 31, 22, ROD_RED], [17, 46, 22, ROD], [43, 46, 22, ROD]],
  [[16, 16, 22, ROD], [30, 16, 22, ROD], [44, 16, 22, ROD], [16, 46, 22, ROD], [30, 46, 22, ROD], [44, 46, 22, ROD]],
  [[30, 13, 17, ROD_RED], [16, 33, 17, ROD], [30, 33, 17, ROD], [44, 33, 17, ROD], [16, 53, 17, ROD], [30, 53, 17, ROD], [44, 53, 17, ROD]],
  [[13, 16, 22, ROD], [24.5, 16, 22, ROD], [35.5, 16, 22, ROD], [47, 16, 22, ROD], [13, 46, 22, ROD], [24.5, 46, 22, ROD], [35.5, 46, 22, ROD], [47, 46, 22, ROD]],
  [[16, 13, 17, ROD], [30, 13, 17, ROD_RED], [44, 13, 17, ROD], [16, 33, 17, ROD], [30, 33, 17, ROD_RED], [44, 33, 17, ROD], [16, 53, 17, ROD], [30, 53, 17, ROD_RED], [44, 53, 17, ROD]],
];

const text = (x, y, size, fill, value, weight = 700) =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="middle" font-family='${FONT}'>${value}</text>`;

const corner = (n) => `<text x="7.5" y="13" font-size="10" font-weight="700" fill="#8a8170" text-anchor="middle" font-family="system-ui,sans-serif">${n}</text>`;

function disc([x, y, r], i) {
  const colour = DISC_COLOURS[i % 3];
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="${colour}"/><circle cx="${x}" cy="${y}" r="${(r * 0.55).toFixed(1)}" fill="none" stroke="${FACE}" stroke-width="${(r * 0.18).toFixed(1)}"/><circle cx="${x}" cy="${y}" r="${(r * 0.18).toFixed(1)}" fill="${FACE}"/>`;
}

function rod([x, y, h, c], wide) {
  const w = wide ? 11 : 7;
  const colour = c === ROD_RED ? RED : GREEN;
  const mid = y + h / 2;
  return `<rect x="${x - w / 2}" y="${y}" width="${w}" height="${h}" rx="${w / 2}" fill="${colour}"/><rect x="${x - w / 2}" y="${mid - 1}" width="${w}" height="2" fill="${FACE}"/>`;
}

function face(kind) {
  if (kind < 9) return corner(kind + 1) + text(30, 40, 30, INK, RANKS[kind]) + text(30, 70, 27, RED, "萬");
  if (kind < 18) return corner(kind - 8) + DISCS[kind - 9].map(disc).join("");
  if (kind < 27) return corner(kind - 17) + RODS[kind - 18].map((r) => rod(r, kind === 18)).join("");
  if (kind < 31) return text(30, 56, 42, INK, HONORS[kind - 27]);
  if (kind === 31) return text(30, 56, 42, RED, "中");
  if (kind === 32) return text(30, 56, 42, GREEN, "發");
  if (kind === 33) return `<rect x="13" y="16" width="34" height="50" rx="5" fill="none" stroke="${BLUE}" stroke-width="3.5"/><rect x="20" y="23" width="20" height="36" rx="3" fill="none" stroke="${BLUE}" stroke-width="1.5"/>`;
  const n = ((kind - 34) % 4) + 1;
  const colour = kind < 38 ? RED : GREEN;
  return `<circle cx="11" cy="12" r="7.5" fill="${colour}"/><text x="11" y="15.8" font-size="11" font-weight="700" fill="${FACE}" text-anchor="middle" font-family="system-ui,sans-serif">${n}</text>` +
    text(32, 60, 36, colour, FLOWERS[kind - 34]) +
    `<path d="M44 10 q8 2 6 10 q-8 -1 -6 -10z" fill="${colour}" opacity="0.55"/>`;
}

const frame = (inner, fill = FACE) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 80" class="tile-svg" aria-hidden="true"><rect x="1" y="1" width="58" height="78" rx="7" fill="${EDGE}"/><rect x="1" y="1" width="58" height="75" rx="7" fill="${fill}" stroke="${EDGE}" stroke-width="1"/>${inner}</svg>`;

const BACK = `<g stroke="#e9f3ee" stroke-width="1.6" opacity="0.55" fill="none"><path d="M12 22 L30 10 L48 22 L48 56 L30 68 L12 56 Z"/><path d="M30 10 L30 68 M12 22 L48 56 M48 22 L12 56"/></g>`;

/** A tile's SVG. `kind` null or undefined draws the back. */
export function tileSvg(kind) {
  if (kind === null || kind === undefined) return frame(BACK, "#2a7f72");
  return frame(face(kind));
}

// ── Table geometry ───────────────────────────────────────────────────────────
// Where each seat sits and which discards are still on the table (plain functions, no page;
// test/seats.test.mjs checks them). They live here because the room server only serves
// these client files.
//
//             對家 (top)
//    上家 (left)       下家 (right)
//              你 (me)        play goes round counter-clockwise: 你, 下家, 對家, 上家

/** Sides in play order, starting with the player's own seat. */
export const SIDES = ["me", "right", "top", "left"];
export const SIDE_ZH = { me: "你", right: "下家", top: "對家", left: "上家" };

/** The side of the table seat `seat` is on, for the player in seat `you`. */
export const sideOf = (seat, you) => SIDES[(seat - you + 4) % 4];

/** The seat that is on `side` for the player in seat `you`. */
export const seatAt = (side, you) => (you + SIDES.indexOf(side)) % 4;

/**
 * The discards still lying in front of a seat, each with its place in the full list. A tile
 * someone called (chi, pon, kan or hu) leaves the river: it is in that player's melds now.
 */
export function riverTiles(discards) {
  const out = [];
  discards.forEach((d, index) => {
    if (d.claimedBy === undefined) out.push({ kind: d.kind, index });
  });
  return out;
}

/** The seat whose discard is the newest one still on the table, or null. */
export function newestDiscardSeat(game) {
  if (game.phase === "over") return null;
  const last = game.recent.filter((e) => e.type === "discard").at(-1);
  if (!last) return null;
  const list = game.players[last.seat].discards;
  return list.length > 0 && list[list.length - 1].claimedBy === undefined ? last.seat : null;
}
