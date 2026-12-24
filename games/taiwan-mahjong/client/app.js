// The page: home, join and the table. It draws what the room sends (`sync`) and sends back
// one move at a time (`act`). The room decides what is legal; nothing here knows the rules
// beyond the names of things.
//
//   home ── 開房間 ──▶ table (lobby) ── 開始 ──▶ playing ──▶ result ── 下一局 ──▶ playing
//   ?room=CODE ── 入座 ──▶ table          (a saved token for this room skips 入座)

import { tileSvg, tileName, SIDES, SIDE_ZH, seatAt, riverTiles, newestDiscardSeat, soundSamples, newSounds } from "./tiles.js";
import { VERSION, BUILD } from "./build.js";

const app = document.getElementById("app");
const WIND = ["東", "南", "西", "北"];
const POLL_MS = 650;

/** Sends one request to the room. offline.mjs swaps this for a room inside the page. */
const transport =
  globalThis.MJ_TRANSPORT ??
  (async (body) => {
    const res = await fetch("/room", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({ error: "伺服器沒有回應。" }));
    return { ok: res.ok, status: res.status, data };
  });
const SOLO = Boolean(globalThis.MJ_TRANSPORT);

const store = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Private mode: the seat is then only kept while this page stays open.
    }
  },
};

const params = new URLSearchParams(location.search);
const state = {
  screen: "home",
  code: (params.get("room") ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6),
  token: null,
  name: store.get("mj:name") ?? "",
  view: null,
  error: "",
  busy: false,
  selected: null,
  hint: null,
  overlay: null,
  rules: null,
  copied: false,
  seconds: null, // the time limit picked before the room exists (the single-file game)
  choices: [],
};
// Words added in 1.1 follow the system's language.
const ZH = /^zh/i.test(navigator.language || "zh");
const L = (zh, en) => (ZH ? zh : en);
// Timings for the invite measurement (e2e reads them).
const marks = (globalThis.mjMarks = { loaded: Date.now() });

const esc = (text) => String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const tile = (kind, extra = "") => `<span class="tile ${extra}" title="${kind === null ? "" : tileName(kind)}">${tileSvg(kind)}</span>`;
const inviteLink = () => `${location.origin}${location.pathname}?room=${state.code}`;
const localOnly = () => ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

async function call(op, extra = {}) {
  const { ok, data } = await transport({ op, code: state.code, token: state.token, ...extra });
  if (!ok) throw new Error(data.error ?? "出了點問題，請再試一次。");
  return data;
}

// Steps worth timing for the server's seating log: it keeps the time, the room, the seat and
// "phone" or "desktop", nothing else. Each step is reported once; a copy can happen again.
const reported = new Map();
function report(event) {
  if (SOLO || !state.code) return;
  const last = reported.get(event);
  if (last !== undefined && (event !== "link_copied" || Date.now() - last < 1000)) return;
  reported.set(event, Date.now());
  transport({ op: "mark", code: state.code, token: state.token, event }).catch(() => {});
}

function enter(data) {
  state.code = data.code;
  state.token = data.token ?? state.token;
  store.set(`mj:room:${state.code}`, state.token);
  state.screen = "table";
  state.error = "";
  marks.seated = Date.now();
  if (!SOLO) history.replaceState(null, "", `${location.pathname}?room=${state.code}`);
  take(data);
  poll();
}

// ── Sound ────────────────────────────────────────────────────────────────────
// Nothing is made until the first click, and the switch is not remembered.
const sound = { on: true, ctx: null, out: null, buffers: new Map(), live: new Set(), next: 0 };
function unlock() {
  const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!sound.ctx && Context) {
    sound.ctx = new Context();
    // Sounds overlap (a claim, then your turn): turned down together so the sum does not clip.
    sound.out = sound.ctx.createGain();
    sound.out.gain.value = 0.7;
    sound.out.connect(sound.ctx.destination);
  }
  if (sound.ctx?.state === "suspended") sound.ctx.resume();
}
addEventListener("pointerdown", unlock, true);
addEventListener("keydown", unlock, true);

function play(names) {
  const ctx = sound.ctx;
  // A suspended context would hold the sounds and let them all out at once later.
  if (!sound.on || !ctx || ctx.state !== "running") return;
  let at = Math.max(ctx.currentTime, Math.min(sound.next, ctx.currentTime + 0.8));
  for (const name of names) {
    if (!sound.buffers.has(name)) {
      const samples = soundSamples(name, ctx.sampleRate);
      const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
      buffer.getChannelData(0).set(samples);
      sound.buffers.set(name, buffer);
    }
    const source = ctx.createBufferSource();
    source.buffer = sound.buffers.get(name);
    source.connect(sound.out);
    source.onended = () => sound.live.delete(source);
    sound.live.add(source);
    source.start(at);
    at += name === "deal" ? 0.75 : 0.16;
  }
  sound.next = at;
}

function hush() {
  for (const source of sound.live) source.stop();
  sound.live.clear();
  sound.next = 0;
}

// ── The countdown ────────────────────────────────────────────────────────────
// The room sends what is left; the page counts down by its own clock and is corrected by
// every new view. Only the rings are touched, so nothing else on the screen is redrawn.
let ends = new Map(); // seat -> { end, total }
let ticked = "";
let heard = null;
let heardAt = 0;
const STALE_MS = 4000;

function paintClocks() {
  const view = state.view;
  if (!view?.clock) return;
  const warnMs = view.clock.warn * 1000;
  for (const el of app.querySelectorAll("[data-clock]")) {
    const clock = ends.get(Number(el.dataset.clock));
    if (!clock) continue;
    const left = Math.max(0, clock.end - performance.now());
    el.style.setProperty("--left", `${(left / clock.total) * 360}deg`);
    el.classList.toggle("warn", left <= warnMs);
    el.firstChild.textContent = left <= warnMs ? Math.ceil(left / 1000) : "";
  }
  const mine = ends.get(view.you);
  if (!mine || state.error === OFFLINE) return;
  const left = mine.end - performance.now();
  const second = `${view.clock.id}:${Math.ceil(left / 1000)}`;
  if (left > 0 && left <= warnMs && second !== ticked) {
    ticked = second;
    play(["tick"]);
  }
}
setInterval(paintClocks, 100);

function take(data) {
  const now = performance.now();
  const stale = now - heardAt > STALE_MS;
  heardAt = now;
  if (data.same) return;
  if (data.clock) {
    ends = new Map(data.clock.turns.map((t) => [t.seat, { end: now + t.left, total: t.total }]));
    const next = newSounds(heard, data, stale);
    heard = next.heard;
    play(next.names);
  }
  const moved = state.view?.game?.events !== data.game?.events || state.view?.phase !== data.phase;
  state.view = data;
  if (moved) {
    state.selected = null;
    state.hint = null;
  }
  render();
}

let pollTimer = null;
function poll() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    if (state.screen !== "table") return;
    try {
      take(await call("sync", { v: state.view?.v }));
      if (state.error === OFFLINE) {
        state.error = "";
        render();
      }
    } catch (error) {
      const lost = error instanceof TypeError;
      state.error = lost ? OFFLINE : error.message;
      render();
    }
    poll();
  }, POLL_MS);
}
const OFFLINE = "連不上房間，正在重試。這段時間電腦會先幫你代打。";

async function run(work) {
  if (state.busy) return;
  state.busy = true;
  try {
    await work();
  } catch (error) {
    state.error = error instanceof TypeError ? "連不上伺服器。請確認房主的電腦還開著。" : error.message;
    render();
  } finally {
    state.busy = false;
  }
}

const rememberName = () => {
  const field = document.getElementById("name");
  if (field) state.name = field.value.trim().slice(0, 12);
  store.set("mj:name", state.name);
};

const actions = {
  create: () =>
    run(async () => {
      rememberName();
      marks.createClicked = Date.now();
      const seed = params.get("seed") ?? undefined;
      const pace = params.has("pace") ? Number(params.get("pace")) : undefined;
      state.code = "";
      enter(await call("create", { name: state.name, seed, pace, seconds: state.seconds ?? undefined }));
      if (SOLO) take(await call("start"));
    }),
  join: () =>
    run(async () => {
      rememberName();
      const field = document.getElementById("code");
      if (field) state.code = field.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
      marks.joinClicked = Date.now();
      enter(await call("join", { name: state.name }));
    }),
  start: () => run(async () => take(await call("start"))),
  back: () => run(async () => take(await call("back"))),
  seconds: (el) => {
    const seconds = Number(el.dataset.seconds);
    if (state.screen === "table") return run(async () => take(await call("settings", { seconds })));
    rememberName();
    state.seconds = seconds;
    render();
  },
  sound: () => {
    sound.on = !sound.on;
    if (!sound.on) hush();
    render();
  },
  hint: () =>
    run(async () => {
      state.hint = (await call("hint")).hint;
      render();
    }),
  tile: (el) => {
    const index = Number(el.dataset.index);
    const kind = Number(el.dataset.kind);
    const canDiscard = state.view.game.options.some((o) => o.type === "discard" && o.kind === kind);
    if (!canDiscard) return;
    if (state.selected !== index) {
      state.selected = index;
      render();
      return;
    }
    return act({ type: "discard", kind });
  },
  throw: () => {
    const hand = shownHand(state.view.game);
    const kind = hand[state.selected];
    if (kind !== undefined) return act({ type: "discard", kind });
  },
  option: (el) => act(state.view.game.options[Number(el.dataset.index)]),
  rules: async () => {
    state.overlay = "rules";
    render();
    if (state.rules === null) {
      state.rules = globalThis.MJ_RULES ?? (await fetch("/rules.md").then((r) => r.text()).catch(() => "規則載入失敗。"));
      render();
    }
  },
  invite: () => {
    state.overlay = "invite";
    state.copied = false;
    render();
  },
  close: () => {
    state.overlay = null;
    render();
  },
  copy: async () => {
    const field = document.getElementById("link");
    try {
      await navigator.clipboard.writeText(inviteLink());
    } catch {
      // Plain http on a LAN address has no clipboard API: select the text for a manual copy.
      field?.select();
      try {
        document.execCommand("copy");
      } catch {
        // The link stays selected; the player copies it by hand.
      }
    }
    marks.copied = Date.now();
    report("link_copied");
    state.copied = true;
    render();
  },
  home: () => {
    location.href = location.pathname;
  },
};

function act(action) {
  return run(async () => take(await call("act", { action, turn: state.view.clock?.id ?? undefined })));
}

app.addEventListener("click", (event) => {
  const el = event.target.closest("[data-act]");
  if (el && actions[el.dataset.act]) actions[el.dataset.act](el);
});
app.addEventListener("submit", (event) => {
  event.preventDefault();
  const el = event.target.closest("form[data-submit]");
  if (el) actions[el.dataset.submit]();
});

// The link copied by hand (select, then copy) counts as well.
app.addEventListener("copy", (event) => {
  if (event.target?.id === "link") report("link_copied");
});
app.addEventListener("input", (event) => {
  if (state.screen === "join" && event.target?.id === "name") report("name_started");
});

// The page is closing: tell the room now, so the AI covers the seat without waiting.
addEventListener("pagehide", () => {
  if (state.screen !== "table" || SOLO) return;
  const body = new Blob([JSON.stringify({ op: "leave", code: state.code, token: state.token })], { type: "application/json" });
  navigator.sendBeacon?.("/room", body);
});

// ── Screens ──────────────────────────────────────────────────────────────────

function render() {
  app.innerHTML = state.screen === "table" ? table() : state.screen === "join" ? joinScreen() : home();
  if (state.overlay === "invite" || state.view?.phase === "lobby") document.getElementById("link")?.setAttribute("value", inviteLink());
  if (state.screen === "table" && document.getElementById("link")) report("invite_shown");
  paintClocks();
}

const secondsText = (n) => L(`${n} 秒`, `${n} s`);
/** The time limit: buttons for whoever opened the table, plain text for everyone else. */
function limitPicker(choices, current, mayChange) {
  const label = L("出牌時限", "Time per move");
  if (!mayChange) return `<p class="limit-row">${label} <b>${secondsText(current)}</b></p>`;
  const buttons = choices.map((n) => `<button type="button" data-act="seconds" data-seconds="${n}" aria-pressed="${n === current}">${secondsText(n)}</button>`).join("");
  return `<div class="limit-row" role="group" aria-label="${label}"><span>${label}</span>${buttons}</div>`;
}
const clockRing = (view, seat) => (view.clock?.turns.some((t) => t.seat === seat) ? `<span class="clock" data-clock="${seat}" role="timer" aria-label="${L("倒數", "Countdown")}"><b></b></span>` : "");

const nameField = () =>
  `<label class="field"><span>你的名字</span><input id="name" maxlength="12" autocomplete="nickname" placeholder="例如：阿明" value="${esc(state.name)}"></label>`;
const errorLine = () => (state.error ? `<p class="error" role="alert">${esc(state.error)}</p>` : "");
/** The version, on the screens where a table is opened or waited at; never during a hand. */
const buildLabel = `<p class="build">v${VERSION} (${BUILD})</p>`;
const noStakes = `<p class="fine">台灣十六張麻將。沒有賭注：台數只是數字，不換成錢、點數或排名。</p>`;

function home() {
  if (SOLO) {
    return `<section class="card">
      <h1>麻將房間 · 單機</h1>
      <p>這個檔案自己就能玩：你和三個電腦對手，不需要網路。</p>
      <form data-submit="create">${nameField()}${state.choices.length ? limitPicker(state.choices, state.seconds, true) : ""}<button class="primary" data-act="create" type="submit">開始</button></form>
      ${errorLine()}${noStakes}
      <p><button class="link" data-act="rules" type="button">看規則</button></p>
    </section>${buildLabel}${overlay()}`;
  }
  return `<section class="card">
    <h1>麻將房間</h1>
    <p>開一個房間，把連結傳給朋友。空位由電腦代打，兩個人也能湊一桌。</p>
    <form data-submit="create">${nameField()}<button class="primary" data-act="create" type="submit">開房間</button></form>
    <hr>
    <form data-submit="join" class="row">
      <label class="field"><span>已經有房間代碼</span><input id="code" maxlength="6" autocapitalize="characters" autocomplete="off" placeholder="六個字"></label>
      <button data-act="join" type="submit">加入</button>
    </form>
    ${errorLine()}${noStakes}
    <p><button class="link" data-act="rules" type="button">看規則</button></p>
  </section>${buildLabel}${overlay()}`;
}

function joinScreen() {
  return `<section class="card">
    <h1>加入房間 ${esc(state.code)}</h1>
    <p>朋友邀你打麻將。填個名字（可以不填），按「入座」就開始。</p>
    <form data-submit="join">${nameField()}<button class="primary" data-act="join" type="submit">入座</button></form>
    ${errorLine()}${noStakes}
    <p><button class="link" data-act="rules" type="button">看規則</button> · <button class="link" data-act="home" type="button">自己開一個房間</button></p>
  </section>${buildLabel}${overlay()}`;
}

/** The hand as shown: sorted, with the tile just drawn moved to the right end. */
function shownHand(game) {
  const hand = game.players[game.seat].hand.slice();
  if (game.drawn !== null) {
    hand.splice(hand.lastIndexOf(game.drawn), 1);
    hand.push(game.drawn);
  }
  return hand;
}

function seatName(view, seat, showHuman = false) {
  const s = view.seats[seat];
  const tag = s.kind === "ai" ? `<em class="tag">電腦</em>` : s.auto ? `<em class="tag lapsed">${L("超時 · 電腦代打", "Timed out · computer playing")}</em>` : s.away ? `<em class="tag away">離開中 · 電腦代打</em>` : showHuman && seat !== view.you ? `<em class="tag human">真人</em>` : "";
  const you = seat === view.you ? `<em class="tag you">你</em>` : "";
  return `<span class="who">${esc(s.name)}</span>${you}${tag}`;
}

function windBadge(game, seat) {
  const wind = game.players[seat].wind;
  return `<span class="wind${wind === 0 ? " dealer" : ""}" title="${wind === 0 ? "莊家" : ""}">${WIND[wind]}${wind === 0 ? "<small>莊</small>" : ""}</span>`;
}

function meldTiles(meld, rot = "") {
  if (meld.type === "chow") return [meld.kind, meld.kind + 1, meld.kind + 2].map((k) => tile(k, rot)).join("");
  if (meld.type === "pong") return tile(meld.kind, rot).repeat(3);
  if (meld.type === "ckong") return meld.kind === null ? tile(null, rot).repeat(4) : tile(null, rot) + tile(meld.kind, rot).repeat(2) + tile(null, rot);
  return tile(meld.kind, rot).repeat(4);
}

const melds = (player, rot = "") => player.melds.map((m) => `<span class="meld">${meldTiles(m, rot)}</span>`).join("");
const flowers = (player, rot = "") => (player.flowers.length ? `<span class="meld flowers">${player.flowers.map((f) => tile(f, rot)).join("")}</span>` : "");

// Tiles face the player they belong to: tops point at the middle of the table. The CSS turns
// them only where they stay readable (not on a phone).
const FACING = { me: "", right: "rot-ccw", top: "rot-flip", left: "rot-cw" };

function river(game, seat, rot) {
  const list = game.players[seat].discards;
  const newest = newestDiscardSeat(game) === seat ? list.length - 1 : -1;
  return riverTiles(list)
    .map(({ kind, index }) => tile(kind, `${rot}${index === newest ? " fresh" : ""}`))
    .join("");
}

function eventText(view, e) {
  const who = esc(view.seats[e.seat]?.name ?? "");
  const t = e.kind !== undefined ? tileName(e.kind) : "";
  switch (e.type) {
    case "discard": return `${who} 打出 ${t}`;
    case "chow": return `${who} 吃 ${t}`;
    case "pong": return `${who} 碰 ${t}`;
    case "kong": return `${who} 槓 ${t}`;
    case "akong": return `${who} 加槓 ${t}`;
    case "ckong": return `${who} 暗槓`;
    case "flower": return `${who} 補花 ${t}`;
    case "draw": return `${who} 摸牌`;
    default: return "";
  }
}

function statusLine(view) {
  const game = view.game;
  const waiting = game.waitingFor;
  const mine = waiting.includes(view.you);
  const last = game.recent.filter((e) => ["discard", "chow", "pong", "kong", "akong", "ckong"].includes(e.type)).at(-1);
  const lastText = last ? `<span class="last">${eventText(view, last)}</span>` : "";
  let now = "";
  if (mine && view.seats[view.you].auto) now = L("超時了，電腦正在幫你打", "You ran out of time; the computer is playing for you");
  else if (mine && game.phase === "act") now = "輪到你：點一張牌選起來，再點一次打出";
  else if (mine) now = `${esc(view.seats[game.discard?.seat ?? 0].name)} 打出 ${game.discard ? tileName(game.discard.kind) : "加槓的牌"}，你要不要？`;
  else if (waiting.length) now = `等 ${waiting.map((s) => esc(view.seats[s].name)).join("、")}${game.phase === "act" ? " 出牌" : " 回應"}`;
  return `<div class="status${mine ? " mine" : ""}"><strong>${now}</strong>${lastText}</div>`;
}

const OPTION_ZH = { win: "胡", pong: "碰", kong: "槓", ckong: "暗槓", akong: "加槓", pass: "過" };

function optionButtons(game) {
  const out = [];
  for (const [index, o] of game.options.entries()) {
    if (o.type === "discard") continue;
    const hinted = state.hint && sameAction(state.hint.action, o) ? " hinted" : "";
    let label = OPTION_ZH[o.type] ?? o.type;
    if (o.type === "win" && game.phase === "act") label = "自摸";
    let tiles = "";
    if (o.type === "chow") {
      label = "吃";
      tiles = [...o.tiles, o.kind].sort((a, b) => a - b).map((k) => tile(k, k === o.kind ? "called" : "")).join("");
    } else if (o.type === "ckong" || o.type === "akong") tiles = tile(o.kind);
    out.push(`<button class="opt opt-${o.type}${hinted}" data-act="option" data-index="${index}" data-type="${o.type}" type="button"><b>${label}</b>${tiles}</button>`);
  }
  return out.join("");
}

const sameAction = (a, b) => a.type === b.type && (a.kind ?? null) === (b.kind ?? null) && JSON.stringify(a.tiles ?? null) === JSON.stringify(b.tiles ?? null);

function opponent(view, seat, side) {
  const game = view.game;
  const p = game.players[seat];
  const rot = side === "top" ? "" : FACING[side];
  const turn = game.waitingFor.includes(seat) ? " turn" : "";
  const hand = (p.hand ?? Array(p.count).fill(null)).map((k) => tile(k, rot)).join("");
  return `<section class="seat opp ${side}${turn}" data-seat="${seat}">
    <header>${windBadge(game, seat)}${seatName(view, seat, true)}${clockRing(view, seat)}<span class="where">${SIDE_ZH[side]}</span></header>
    <div class="hold">
      <div class="backs"><span class="row">${hand}</span><span class="count">${tile(null)}<b>× ${p.count}</b></span></div>
      <div class="shown">${melds(p, FACING[side])}${flowers(p, FACING[side])}</div>
    </div>
  </section>`;
}

function myArea(view) {
  const game = view.game;
  const me = game.players[view.you];
  const hand = shownHand(game);
  const myTurn = game.phase === "act" && game.turn === view.you;
  const hintKind = state.hint?.action.type === "discard" ? state.hint.action.kind : null;
  let hinted = false;
  const tiles = hand
    .map((kind, index) => {
      const drawn = game.drawn !== null && index === hand.length - 1 ? " drawn" : "";
      const selected = state.selected === index ? " selected" : "";
      let hint = "";
      if (kind === hintKind && !hinted) {
        hinted = true;
        hint = " hinted";
      }
      return `<button class="tile hand-tile${drawn}${selected}${hint}" data-act="tile" data-index="${index}" data-kind="${kind}" type="button" aria-label="${tileName(kind)}"${myTurn ? "" : " disabled"}>${tileSvg(kind)}</button>`;
    })
    .join("");
  const lapsed = view.phase === "playing" && view.seats[view.you].auto;
  const throwButton = myTurn && state.selected !== null ? `<button class="opt opt-throw" data-act="throw" type="button"><b>打出 ${tileName(hand[state.selected])}</b></button>` : "";
  const canHint = game.options.length > 0;
  return `<section class="seat me${game.waitingFor.includes(view.you) ? " turn" : ""}" data-seat="${view.you}">
    <header>${windBadge(game, view.you)}${seatName(view, view.you)}${clockRing(view, view.you)}<span class="shown">${melds(me)}${flowers(me)}</span></header>
    ${statusLine(view)}
    <div class="actions">${lapsed ? `<button class="opt opt-back" data-act="back" type="button"><b>${L("我回來了", "I'm back")}</b></button>` : `${optionButtons(game)}${throwButton}${canHint ? `<button class="ghost" data-act="hint" type="button">提示</button>` : ""}`}</div>
    ${state.hint ? `<p class="hint" role="status">${esc(state.hint.text)}</p>` : ""}
    <div class="hand" id="hand">${tiles}</div>
  </section>`;
}

/** The middle of the table (海底): everyone's discards, and what round it is. */
function pond(view) {
  const game = view.game;
  const you = view.you;
  const rivers = SIDES.map((side) => {
    const seat = seatAt(side, you);
    return `<div class="river r-${side}" data-river="${seat}" aria-label="${esc(view.seats[seat].name)} 打出的牌">${river(game, seat, FACING[side])}</div>`;
  }).join("");
  const cells = SIDES.map((side) => {
    const seat = seatAt(side, you);
    const dealer = game.players[seat].wind === 0;
    const lit = game.waitingFor.includes(seat);
    return `<i class="c-${side}${dealer ? " dealer" : ""}${lit ? " lit" : ""}" title="${esc(view.seats[seat].name)}${dealer ? "（莊家）" : ""}">${WIND[game.players[seat].wind]}${dealer ? "<small>莊</small>" : ""}</i>`;
  }).join("");
  const waiting = game.waitingFor.map((s) => esc(view.seats[s].name)).join("、");
  const turnText = view.phase === "over" ? "這一局結束" : game.waitingFor.length ? `${game.phase === "act" ? "輪到" : "等"} ${waiting}` : "";
  return `<div class="pond" id="pond">
    ${rivers}
    <div class="info">
      <div class="compass" role="img" aria-label="${esc(turnText)}">${cells}<b class="round">${WIND[game.roundWind]}</b></div>
      <div class="round-line">${WIND[game.roundWind]}風圈 第 ${view.hand} 局${game.dealerStreak ? `<span> 連 ${game.dealerStreak}</span>` : ""}</div>
      <div class="wall">牌牆剩 <b>${game.wall}</b> 張</div>
      <div class="turn-line">${turnText}</div>
    </div>
  </div>`;
}

function table() {
  const view = state.view;
  if (!view) return `<section class="card"><p>連線中…</p></section>`;
  const game = view.game;
  const top = `<header class="bar">
    <span class="room">${SOLO ? "單機" : `房間 <b>${esc(view.code)}</b>`}</span>
    ${game ? "" : "<span>還沒開始</span>"}
    ${game && view.clock ? `<span>${L("出牌時限", "Time per move")} <b>${secondsText(view.clock.seconds)}</b></span>` : ""}
    <span class="grow"></span>
    ${SOLO ? "" : `<button data-act="invite" type="button">邀請</button>`}
    <button data-act="rules" type="button">規則</button>
    <button data-act="sound" type="button" aria-pressed="${sound.on}">${sound.on ? L("聲音：開", "Sound: on") : L("聲音：關", "Sound: off")}</button>
  </header>`;
  if (!game) return `${top}${errorLine()}${lobby(view)}${buildLabel}${overlay()}`;
  const you = view.you;
  return `${top}${errorLine()}
    <div class="felt">
      ${["top", "left", "right"].map((side) => opponent(view, seatAt(side, you), side)).join("")}
      ${pond(view)}
      ${myArea(view)}
    </div>
    ${view.phase === "over" ? result(view) : ""}
    ${overlay()}`;
}

function linkBox() {
  const note = localOnly()
    ? `<p class="fine warn">這個網址只有這台電腦打得開。要讓同一個 Wi-Fi 的手機或電腦加入，請用 <code>node lan.mjs --lan</code> 啟動，再用它印出的網址開房。</p>`
    : `<p class="fine">把連結傳給朋友。對方打開後按「入座」就坐下了，不用註冊、不用裝東西。</p>`;
  return `<div class="row link-row"><input id="link" readonly aria-label="邀請連結"><button data-act="copy" type="button">${state.copied ? "已複製" : "複製連結"}</button></div>${note}`;
}

function seatList(view) {
  return `<ol class="seats">${view.seats.map((s, i) => `<li>${WIND[(i - (view.game?.dealer ?? 0) + 4) % 4]}　${seatName(view, i)}</li>`).join("")}</ol>`;
}

function lobby(view) {
  return `<section class="card">
    <h1>房間 ${esc(view.code)}</h1>
    ${linkBox()}
    ${seatList(view)}
    ${view.clock ? limitPicker(view.clock.choices, view.clock.seconds, view.clock.host) : ""}
    <button class="primary" data-act="start" type="button">開始（空位由電腦代打）</button>
    <p class="fine">朋友晚點才到也沒關係：打開連結入座，就直接接手一個電腦的位子。</p>
    ${noStakes}
  </section>`;
}

function result(view) {
  const game = view.game;
  const r = game.result;
  const hands = game.players
    .map((p) => {
      const won = r.winner === p.seat;
      const kinds = won ? r.concealed : p.hand;
      const mark = won ? kinds.lastIndexOf(r.winTile) : -1;
      return `<div class="final${won ? " winner" : ""}"><header>${windBadge(game, p.seat)}${seatName(view, p.seat)}</header><div class="shown">${kinds.map((k, i) => tile(k, i === mark ? "called" : "")).join("")}${melds(p)}${flowers(p)}</div></div>`;
    })
    .join("");
  let head = `<h1>流局</h1><p>牌牆剩 16 張，沒有人胡。莊家連莊。</p>`;
  let tai = "";
  if (r.type === "win") {
    const winner = esc(view.seats[r.winner].name);
    const how = r.selfDraw ? "自摸" : r.robKong ? `搶 ${esc(view.seats[r.from].name)} 的槓` : `胡 ${esc(view.seats[r.from].name)} 打的 ${tileName(r.winTile)}`;
    head = `<h1>${winner} 胡了</h1><p>${WIND[game.players[r.winner].wind]}家 ${winner} ${how}。</p>`;
    const rows = r.score.items.map((it) => `<tr><td>${it.zh}${it.times ? ` × ${it.times}` : ""}</td><td>${it.tai}</td></tr>`).join("");
    tai = `<table class="tai"><tbody>${rows || `<tr><td>沒有台（零台也可以胡）</td><td>0</td></tr>`}</tbody><tfoot><tr><th>合計</th><th id="tai-total">${r.score.total} 台</th></tr></tfoot></table>
      ${r.score.vsDealer ? `<p class="fine">對莊家另加 ${r.score.vsDealer} 台（莊家、連莊），不算進合計。</p>` : ""}`;
  }
  const next = view.next;
  return `<div class="overlay"><section class="card wide" id="result">
    ${head}${tai}
    <div class="finals">${hands}</div>
    <p class="fine">下一局：${esc(view.seats[next.dealer].name)} 當莊${next.dealerStreak ? `（連 ${next.dealerStreak}）` : ""}，${WIND[next.roundWind]}風圈。沒有賭注，台數只是數字。</p>
    <div class="next-hand">${view.clock ? limitPicker(view.clock.choices, view.clock.seconds, view.clock.host) : ""}
    <button class="primary" data-act="start" type="button">下一局</button></div>
  </section></div>`;
}

function overlay() {
  if (state.overlay === "rules") {
    return `<div class="overlay"><section class="card wide rules"><button class="close" data-act="close" type="button" aria-label="關閉">關閉</button>${state.rules === null ? "<p>載入中…</p>" : markdown(state.rules)}</section></div>`;
  }
  if (state.overlay === "invite" && state.view) {
    return `<div class="overlay"><section class="card"><button class="close" data-act="close" type="button">關閉</button><h1>邀請朋友</h1>${linkBox()}<p>或是請朋友打開同一個網址，輸入代碼 <b>${esc(state.code)}</b>。</p>${seatList(state.view)}</section></div>`;
  }
  return "";
}

/** Enough markdown for docs/rules.md: headings, paragraphs, lists, tables and **bold**. */
function markdown(source) {
  const inline = (text) => esc(text).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`(.+?)`/g, "<code>$1</code>");
  const out = [];
  let list = null;
  let rows = null;
  const flush = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((it) => `<li>${it}</li>`).join("")}</${list.tag}>`);
    if (rows) out.push(`<table><thead><tr>${rows[0].map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
    list = null;
    rows = null;
  };
  for (const line of source.split("\n")) {
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    const item = /^(\s*)(\d+\.|-)\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
    } else if (line.startsWith("|")) {
      if (list) flush();
      const cells = line.split("|").slice(1, -1).map((c) => c.trim());
      if (cells.every((c) => /^-+$/.test(c))) continue;
      (rows ??= []).push(cells);
    } else if (item) {
      if (rows) flush();
      const tag = item[2] === "-" ? "ul" : "ol";
      if (item[1].length >= 2 && list) list.items[list.items.length - 1] += `<div class="sub">・${inline(item[3])}</div>`;
      else {
        if (list && list.tag !== tag) flush();
        (list ??= { tag, items: [] }).items.push(inline(item[3]));
      }
    } else if (line.trim() === "") {
      flush();
    } else {
      flush();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  flush();
  return out.join("");
}

// ── Start ────────────────────────────────────────────────────────────────────

async function boot() {
  if (state.code && !SOLO) {
    const saved = store.get(`mj:room:${state.code}`);
    if (saved) {
      state.token = saved;
      try {
        marks.rejoin = true;
        enter(await call("join", { name: state.name }));
        return;
      } catch {
        state.token = null;
      }
    }
    state.screen = "join";
    report("join_page_loaded");
  }
  render();
  if (SOLO) {
    const options = await call("options");
    rememberName();
    state.choices = options.choices;
    state.seconds = options.seconds;
    if (state.screen === "home") render();
  }
}
boot();
