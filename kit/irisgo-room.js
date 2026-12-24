/*! irisgo-room.js 1.0.1
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Irixion Corp.
 *
 * THE ONE NETWORK FILE FOR IRISGO MULTIPLAYER GAMES. Include it unchanged, before your own script:
 *     <script src="irisgo-room.js"></script>        (classic script; no module, no build step)
 * Opening a room asks the room server at /v1/rooms?game=<the id from start()>: the id is the only thing sent besides the request itself (no version, name or person);
 * the room server counts rooms per game and day. The room server host name (game-relay-staging.irisgo.xyz) stays alive for good, so a built game never has to be
 * rebuilt because the relay moved. Never edit this file. Never use fetch / XMLHttpRequest / WebSocket / EventSource / sendBeacon / WebRTC anywhere
 * else in your game: the checker compares this file's sha256 with the released versions.
 *
 * The kit draws the lobby (play alone, open a room, join with the 10-character code (a pasted invitation message gives its code), copy the code, copy the invite, seats, start,
 * computer seats), keeps the rooms, reconnects, shows who left and "waiting for the host to come back", pauses
 * the whole room, runs a fixed clock that keeps going when the page is hidden, keeps a guest under the message
 * limit, and has every message in zh-TW and English. Theme it with CSS variables: --ir-bg --ir-fg --ir-muted
 * --ir-card --ir-accent --ir-accent-fg --ir-danger --ir-font. Every message the kit puts over a running game (game over, paused,
 * waiting for the host, reconnecting, room ended, game error) sits on a card painted with --ir-card and --ir-fg, so any theme
 * reads; keep --ir-fg readable on --ir-card (and --ir-muted too: it colours the small lines).
 * The game-over card has a button "See the final screen" (data-ir=see-end): it hides the card, the game stays on screen and still over (api.choose does
 * nothing), and a small "Result" button (data-ir=show-result) in the bar brings the card back. A new match, leaving, or any other card resets it. Nothing is sent.
 * Without internet the game still opens and says it needs a connection. "Play alone" is offered only if
 * minPlayers is 1 (say 1 only if the game can really be played alone). A room needs two taken seats before Start works.
 *
 * IrisGoRoom.start(config)   once, after the page has loaded.  Three kinds; pick the first that fits:
 *   'turns'     turn-based, or everybody chooses and then all are revealed together (hidden information is fine)
 *   'realtime'  action game, no hidden information
 *   'custom'    only if neither fits (an existing game with its own messages)
 * Common: id (= listing id), version (= listing version, the same text: a guest whose version differs is refused),
 *   title {zh,en}, kind, minPlayers 1..8, maxPlayers 2..8 (host included), mount (element, default body). Texts for people are a string or {zh:'..',en:'..'}.
 *
 * ---------------------------------------------------------------------------------- kind 'turns'
 *   rules      pure object (no DOM, no Date, no Math.random, no network, no random generator of your own):
 *     create({match, seed, seats:[{seat,name,kind}], rng}) -> state     The state is plain JSON (no Date, Map, function, undefined).
 *                 rng(name) -> generator {next() 0..1, int(n), pick(list), shuffle(list)}, SHA-256 based and one-way. Within one match
 *                 rng(name) is always the SAME running generator, so rng('dice').int(6) in apply() goes on where it stopped; one independent
 *                 stream per name: rng('deck'), rng('cpu1'). Public dice and hidden cards MUST use different names. seed is a secret hex string: never keep it in state that view() shows.
 *     waiting(state) -> [seat..]     who must choose now (one seat = turn-based, several = simultaneous reveal)
 *     apply(state, seat, payload, rng)   change state; throw Error with .code if illegal. It is the judge. If it throws, the kit puts
 *                 the state back as it was.
 *     view(state, seat) -> JSON      ONLY what that seat may know (no hidden cards, no seed, no others' secret choices)
 *     legal(state, seat) -> [payload..]  the choices that seat may make now. A fair sample is enough if there are
 *                 too many to list: the checker and the kit's test player use it, apply() still decides. A move you send with
 *                 api.choose that apply() accepts is accepted even if legal()'s sample did not list it (the kit never checks against legal).
 *     defaultChoice(state, seat) -> payload     timeLimit(state) -> ms | null     isOver(state) -> bool
 *     result(state) -> {summary:{zh,en}, placements?:[seat..], coop?:bool}
 *     bot(state, seat, rng) -> payload    OPTIONAL. Without it there are no computer seats.
 *     scramble(state, seat) -> state  FOR THE CHECKER: a copy where everything seat must not know (the seed, the shuffle,
 *                 other seats' hidden cards and choices) is replaced by other values. view must not change.
 *   draw(root, view, api)    for every new view of your seat. Draw into root; api.choose(payload) to play.
 *             api.waiting is true only while THIS seat must choose now (it is in waiting()); api.legal is what legal() returned for this
 *             seat in this view ([] when api.waiting is false); api.choose does nothing while api.waiting is false.
 *   whenAway  'bot' | 'default' | 'wait'   what a seat does when its person left (default 'bot' if rules.bot, else
 *             'default'; 'wait' makes the match wait and the others see who). A guest who drops never ends the match.
 *   soloSeats number of seats when playing alone (you + computer seats; more than 1 needs rules.bot).
 *
 * --------------------------------------------------------------------------------- kind 'realtime'
 *   hz 20..60 (default 30): the kit's clock. The HOST runs the world; guests send input; nobody has hidden info.
 *   world  { create({seats:[{seat,name}], seed, rng}) -> world             host only
 *            update(world, dt, inputs, emit)  dt = 1/hz from the kit's clock, never rAF or Date. inputs[seat] is what
 *                 input() returned on that seat's page ({} if away); with `own` it is {input, me}. emit(name, data) makes a
 *                 one-time event (hit, explosion, sound); every page gets each event once through onEvent.
 *            snapshot(world) -> JSON   everything needed to draw, under 8 KiB. Sent about 15 times a second.
 *            isOver(world), result(world) -> {summary:{zh,en}} }
 *   input() -> small JSON of this player's keys/pointer (called every tick).  testInput(rand) -> input, for the checker.
 *          A tap is never lost: every true (or non-zero) value a top-level field of input() had at any moment, even for 10 ms between
 *          two messages, reaches the host and your world.update once. A held key keeps arriving every tick as before.
 *   own    OPTIONAL, makes your own unit feel immediate: { create(seat, seats) -> me, update(me, dt, input, snapshot) -> me }.
 *          create(seat, seats) is where to keep this player's seat number (it runs with setup: once per match, and again on a guest that comes back); update's `snapshot` is
 *          the newest snapshot received, or null before the first one. Runs on every page at hz; the page sends `me` to the host (15/s), the host judges hits, score and enemies
 *          from it. Use it when a player's own movement needs no one's permission (co-op, no hidden info). Draw your
 *          own unit from api.me, the others from the snapshots.
 *   setup(root, api) builds the page. It is called again (root is empty) after Leave, for a new match in the same room, and when a guest comes back after a
 *          lost connection (the host kept that player's state). draw(prev, next, alpha, api) every animation frame: the kit picks two snapshots and alpha
 *          (it draws a little in the past so there is always a pair). DRAW ONLY; the world moves in world.update. IrisGoRoom.lerp(a, b, t) and IrisGoRoom.lerpList(prevList, nextList, alpha, {id:'id', fields:['x','y']}).
 *   onEvent(name, data, api)  optional.
 *   The room is paused for everybody (key P or the Pause button, who paused is shown) and when the HOST's page is
 *   hidden. A guest whose page is hidden sends "no input" and is shown as away. Do not write a pause of your own.
 *
 * ------------------------------------------------------------------------------------ kind 'custom'
 *   Lobby, seats, leave and return, host gone, whole-room pause, clock and rate limits are the kit's; the messages are
 *   yours. hz 20..60. setup(root, api) as above; tick(dt, api) on EVERY page at hz; onMessage(type, data, fromSeat, api);
 *   draw(api) every frame; onPeer(seat, 'joined'|'left'|'back', api) on the host; api.send(type, data, toSeat?, key?)
 *   (a guest reaches only the host; the host sends to one seat or, with no toSeat, to every guest; messages with the
 *   same key replace each other in the queue; a guest gets 17 messages a second at most, and while its line is silent they wait: the newest per key, up to 400 without a key); api.finish(result) on the host.
 *   onHostLeft(reason, api) OPTIONAL, on a guest: 'host_left' (the host pressed Leave or closed its window) or 'room_closed'; return true to play on
 *   alone (no card, tick keeps running, api.hostGone is true, api.send does nothing, api.finish(result) ends it with Leave); anything else: the room ends.
 *   api.drawn(seat, x, y)  call it each time you draw another player: `npm run play -- --measure/--holes` use it to count stand-stills.
 * Names: a player who typed none, and a computer seat, get a default name that every page shows in its own language (Player 2 / 玩家 2, CPU / 電腦).
 *   Draw names from api.seats[i].name (or IrisGoRoom.status().seats), never from your state: a name your rules copy into the state on the host stays in the host's language.
 * api (setup/draw/choose...)  seat, seats [{seat,name,kind,present,away}], root, t(x), isHost, hz, paused, over, result,
 *   me (realtime own), legal/waiting/deadline/choose (turns), frame (snapshots received), send/finish (custom).
 * An exception in draw, view or world.update (any code of yours the kit calls) ends the room with "The game has an error" for
 * everybody. The full error is in the console and in IrisGoRoom.status().error (message), .errorAt ('path:line' in your file) and
 * .errorStack; `npm run play` and `npm run check` print it for you.
 * Test address (for your own pictures; npm run play adds these): ?lang=zh|en  &ir_name=Ana  &ir_auto=host|join|solo (opens or joins by
 * itself)  &ir_players=3 (the host starts at 3)  &ir_code=ABCDEFGHJK (with join)  &ir_play=1  &ir_pace=300 (a test player uses this seat: testInput / bot; pace in ms).
 * Other: IrisGoRoom.t(x) picks the language ({zh,en} or string); IrisGoRoom.lang; IrisGoRoom.rng(seed, name);
 *   IrisGoRoom.setLang('zh'|'en'), before or after start(), sets this player's language (anything else is ignored) and redraws the kit's screens at once;
 *   IrisGoRoom.lang and IrisGoRoom.t follow it, and only this page changes. Order: setLang, then ?lang=, then the system language.
 *   IrisGoRoom.setPageHidden(bool) is what the page's visibilitychange handler calls (the kit installs it; tests call it);
 *   IrisGoRoom.status() is a plain object for tests.
 * The host is the player who opened the room; if the host leaves, the room ends for everyone (a custom game may play on, see onHostLeft). Somebody joining
 * after the start: a person whose seat is OFFLINE gets it back by entering the code with the same name (trimmed, case ignored; a private window has no
 * stored token), never while it is online and never the host's seat; the host can remove a person (x on the chip). Otherwise turns takes over a computer
 * seat if there is one, otherwise the lobby says the game has already started. 2 to 8 players. Names are 12 characters, shown only inside the room. No chat;
 * four fixed emotes. The invite is the 10-character code; guests need IrisGo with the same game installed.
 */
(function (global) {
  'use strict';
  var VERSION = '1.0.1';
  var PROD_RELAY = 'wss://game-relay-staging.irisgo.xyz';
  var tickMs = 1000 / 30, HB_MS = 1000, SILENT_MS = 6000, AWAY_MS = 6000, BOT_MS = 700;
  var GUEST_PER_SEC = 17, MAX_JSON = 60000, REJOIN_MS = 70000, FREEZE_GAP = 3000, CONNECT_MS = 10000, GONE_MS = 60000, VERIFY_MS = 3000, HANG_MS = 8000;
  var CODE_RE = /^[2-9A-HJ-NP-Z]{10}$/;
  var EMOTES = ['👍', '👏', '😮', '🎉'];

  var lang = (function () {
    var q = /[?&]lang=(zh|en)/.exec(location.search);
    if (q) return q[1];
    return /^zh/i.test(navigator.language || '') ? 'zh' : 'en';
  })();
  function tr(x) { if (x == null) return ''; if (typeof x === 'string') return x; return x[lang] || x.en || x.zh || ''; }

  var S = {
    see_end: { zh: '看最後的畫面', en: 'See the final screen' },
    result_btn: { zh: '結果', en: 'Result' },
    def_player: { zh: '玩家', en: 'Player' },
    def_cpu: { zh: '電腦', en: 'CPU' },
    play_alone: { zh: '單人遊玩', en: 'Play alone' },
    open_room: { zh: '開房間', en: 'Open a room' },
    join: { zh: '加入', en: 'Join' },
    join_label: { zh: '輸入 10 碼的房間代碼', en: 'Enter the 10-character room code' },
    code_ph: { zh: '房間代碼', en: 'Room code' },
    name_label: { zh: '你的名字', en: 'Your name' },
    copy: { zh: '複製代碼', en: 'Copy code' },
    copied: { zh: '已複製', en: 'Copied' },
    selected_invite: { zh: '已選取邀請，請按 ⌘C 或 Ctrl+C 複製', en: 'Invite selected. Press ⌘C or Ctrl+C to copy' },
    selected: { zh: '已選取代碼，請按 ⌘C 或 Ctrl+C 複製', en: 'Code selected. Press ⌘C or Ctrl+C to copy' },
    start: { zh: '開始遊戲', en: 'Start' },
    leave: { zh: '離開', en: 'Leave' },
    add_bot: { zh: '加入電腦玩家', en: 'Add a computer player' },
    seats: { zh: '座位', en: 'Seats' },
    you: { zh: '你', en: 'you' },
    host: { zh: '房主', en: 'host' },
    computer: { zh: '電腦', en: 'computer' },
    away: { zh: '離開畫面', en: 'away' },
    gone: { zh: '已離線', en: 'offline' },
    need_one: { zh: '還差一位玩家', en: 'Waiting for one more player' },
    need_more: { zh: '還差 {n} 位玩家', en: 'Waiting for {n} more players' },
    wait_start: { zh: '等房主開始遊戲…', en: 'Waiting for the host to start…' },
    share: { zh: '把這組代碼給朋友，他們在同一款遊戲輸入即可加入。', en: 'Give this code to your friends. They enter it in the same game.' },
    needs_net: { zh: '這個遊戲需要網路連線。請連上網路後重新開啟。', en: 'This game needs an internet connection. Connect and open it again.' },
    needs_net_room: { zh: '開房間和加入房間需要網路連線。', en: 'Opening and joining rooms needs an internet connection.' },
    file_page: { zh: '這個頁面直接用檔案開啟，只能單人遊玩。要試多人，請在終端機執行 npm run play。', en: 'This page was opened as a plain file, so only solo play works. To try multiplayer, run npm run play in a terminal.' },
    file_page_nosolo: { zh: '這個遊戲需要多人連線，不能直接開啟檔案。請在終端機執行 npm run play。', en: 'This game needs a room, so it cannot run from a plain file. Run npm run play in a terminal.' },
    no_code: { zh: '找不到房間代碼，請只貼上 10 個字的代碼。', en: 'No room code found. Paste just the 10-character code.' },
    copy_invite: { zh: '複製邀請', en: 'Copy invite' },
    invite: { zh: '來跟我玩〈{title}〉，房間代碼 {code}。要用 IrisGo Next，打開 Games 選這款再輸入代碼。還沒有的話跟我說，我幫你問邀請。', en: 'Come play {title} with me. Room code: {code}. You need IrisGo Next: open Games, pick this game and enter the code. Don\'t have it yet? Tell me and I\'ll ask for an invite.' },
    bad_code: { zh: '代碼要 10 碼（字母或數字，可以有空格或橫線）。', en: 'The code is 10 characters (letters or digits; spaces and dashes are fine).' },
    connecting: { zh: '連線中…', en: 'Connecting…' },
    err_relay_down: { zh: '連不上房間伺服器。請檢查網路後再試。', en: 'Could not reach the room server. Check your connection and try again.' },
    err_no_such_room: { zh: '找不到這個房間。請確認代碼，或請房主確認房間還開著。', en: 'No such room. Check the code, or ask the host if the room is still open.' },
    err_room_full: { zh: '房間已滿。', en: 'The room is full.' },
    err_rate_limited: { zh: '試太多次了，請稍等一下再試。', en: 'Too many tries. Wait a moment and try again.' },
    err_too_many_rooms: { zh: '你已經開了太多房間，請先關掉一個。', en: 'You already have too many rooms open. Close one first.' },
    err_capacity: { zh: '伺服器現在很忙，請稍後再開房間。', en: 'The server is busy. Try opening a room again later.' },
    err_daily_limit: { zh: '今天的多人房間用完了，{time} 恢復。', en: 'Multiplayer rooms are used up for today. They open again at {time}.' },
    err_daily_tomorrow: { zh: '今天的多人房間用完了，請明天再試。', en: 'Multiplayer rooms are used up for today. Please try again tomorrow.' },
    err_daily_alone: { zh: '現在還是可以自己玩。', en: 'You can still play alone.' },
    err_retry: { zh: '伺服器暫時無法開房間，請再試一次。', en: 'The server could not open a room just now. Try again.' },
    err_started: { zh: '這場遊戲已經開始，無法加入。', en: 'That game has already started.' },
    err_version: { zh: '遊戲版本和房主不同，請更新後再加入。', en: 'Your game version differs from the host\'s. Update and join again.' },
    err_game: { zh: '這個房間在玩另一款遊戲。', en: 'This room is playing a different game.' },
    err_big: { zh: '遊戲傳出的資料太大（上限 60 KB），房間無法繼續。', en: 'The game sent too much data (limit 60 KB). The room cannot go on.' },
    wait_again: { zh: '等房主再開一局', en: 'Waiting for the host to start another match' },
    ended_host: { zh: '房主離開了，房間結束。', en: 'The host left, so the room has ended.' },
    ended_removed: { zh: '房主把你移出了房間。', en: 'The host removed you from the room.' },
    err_removed: { zh: '房主不讓你加入這個房間。', en: 'The host has removed you from this room.' },
    remove_btn: { zh: '移出', en: 'Remove' },
    left_tag: { zh: '已離開', en: 'left' },
    left_line: { zh: '比賽結束前離開：{names}', en: 'Left before the end: {names}' },
    alone: { zh: '房主離開了，你可以繼續自己玩。', en: 'The host left. You can play on alone.' },
    ended_closed: { zh: '房間已關閉。', en: 'The room has closed.' },
    ended_rate: { zh: '你送出訊息太快，連線被中斷。', en: 'You sent messages too fast and were disconnected.' },
    ended_gave_up: { zh: '一直連不上房間，已放棄。', en: 'Could not get back into the room, so we gave up.' },
    waiting_host: { zh: '等房主回來…', en: 'Waiting for the host to come back…' },
    waiting_host_sub: { zh: '房主的視窗暫時沒有回應，通常幾秒到幾分鐘就會回來。', en: 'The host\'s window is not answering right now. It usually comes back within seconds to minutes.' },
    reconnecting: { zh: '連線中斷，重新連線中…', en: 'Connection lost. Reconnecting…' },
    paused_by: { zh: '{name} 暫停了遊戲。按 P 繼續。', en: '{name} paused the game. Press P to go on.' },
    paused_hidden: { zh: '房主離開畫面，遊戲暫停。', en: 'The host left the screen, so the game is paused.' },
    pause_btn: { zh: '暫停 (P)', en: 'Pause (P)' },
    left: { zh: '{name} 離開了', en: '{name} left' },
    back: { zh: '{name} 回來了', en: '{name} is back' },
    joined: { zh: '{name} 加入了', en: '{name} joined' },
    over: { zh: '遊戲結束', en: 'Game over' },
    again: { zh: '再玩一次', en: 'Play again' },
    to_lobby: { zh: '回大廳', en: 'Back to lobby' },
    waiting_for: { zh: '等待 {names}', en: 'Waiting for {names}' },
    game_error: { zh: '遊戲發生錯誤', en: 'The game has an error' },
    game_error_sub: { zh: '這不是你的問題。請離開房間後再試一次。', en: 'This is not your fault. Leave the room and try again.' },
    stalled: { zh: '遊戲暫停中', en: 'Game paused' }
  };
  function s(key, vars) {
    var o = S[key] || { en: key }; var str = tr(o);
    if (vars) for (var k in vars) str = str.replace('{' + k + '}', vars[k]);
    return str;
  }

  // A default name (nobody typed one, or a computer seat) is stored as a marker that holds no word of any language: \u0001P (player), \u0001C (computer),
  // with the number when there is one (\u0001P2). A person cannot type a control character (cleanName removes them). Every page shows the marker in its own language.
  var MARK = /^\u0001([PC])(\d*)$/;
  function shown(n) { var m = MARK.exec(n == null ? '' : n); if (!m) return n; return s(m[1] === 'P' ? 'def_player' : 'def_cpu') + (m[2] ? ' ' + m[2] : ''); }
  function nameForms(n) { var m = MARK.exec(n); if (!m) return [String(n).toLowerCase()]; var d = m[2] ? ' ' + m[2] : ''; return m[1] === 'P' ? ['玩家' + d, 'player' + d] : ['電腦' + d, 'cpu' + d]; }
  function seatsShown(list) { return (list || []).map(function (x) { var c = {}; for (var k in x) c[k] = x[k]; c.name = shown(x.name); return c; }); }

  // ---------- small helpers ----------
  function h(tag, attrs) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      var v = attrs[k];
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
    }
    for (var i = 2; i < arguments.length; i++) { var c = arguments[i]; if (c != null) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }
    return e;
  }
  function cleanName(x) {
    x = String(x == null ? '' : x).replace(/[\u0000-\u001f\u007f-\u009f<>]/g, '').replace(/\s+/g, ' ').trim();
    return Array.from(x).slice(0, 12).join('').trim();
  }
  // What the code field takes from typed or pasted text. null = no room code in it (the field stays as it was and a hint shows).
  var CODE_CH = '[2-9A-HJ-NP-Z]';
  function pickCode(text) {
    var t = String(text == null ? '' : text).toUpperCase(), m, i, c, run;
    var after = /(房間代碼|ROOM CODE)[\s:：]*/.exec(t);          // 1. "Room code: ..." / 「房間代碼：…」: the 10 characters after it (spaces and dashes inside are fine)
    if (after) { var rest = t.slice(after.index + after[0].length), got = ''; for (i = 0; i < rest.length && got.length < 10; i++) { c = rest.charAt(i); if (c === ' ' || c === '-') continue; if (new RegExp('^' + CODE_CH + '$').test(c)) got += c; else break; } if (got.length === 10) return got; }
    var bare = t.replace(/[\s-]/g, '');                            // 2. only a code, or the start of one (spaces, dashes, lower case do not matter)
    if (new RegExp('^' + CODE_CH + '*$').test(bare)) return bare.slice(0, 10);
    var runs = t.match(/[A-Z0-9]+/g) || [], hits = runs.filter(function (r) { return r.length === 10 && new RegExp('^' + CODE_CH + '{10}$').test(r); });   // 3. exactly one 10-character word that can be a code
    if (hits.length === 1) return hits[0];
    return null;
  }
  function normCode(x) { return String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  function randSeed() { var a = new Uint32Array(4); crypto.getRandomValues(a); return Array.prototype.map.call(a, function (w) { return w.toString(16).padStart(8, '0'); }).join(''); }
  // ---- the random generator games must use: SHA-256 in counter mode, so it cannot be run backwards ----
  var K256 = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  function sha256(msg) {                      // msg: Uint8Array -> array of 8 unsigned 32-bit words
    var l = msg.length, n = ((l + 9 + 63) >> 6) << 6, buf = new Uint8Array(n), i, j;
    buf.set(msg); buf[l] = 0x80;
    var hi = Math.floor(l / 0x20000000), lo = (l << 3) >>> 0;
    buf[n - 8] = hi >>> 24; buf[n - 7] = hi >>> 16; buf[n - 6] = hi >>> 8; buf[n - 5] = hi; buf[n - 4] = lo >>> 24; buf[n - 3] = lo >>> 16; buf[n - 2] = lo >>> 8; buf[n - 1] = lo;
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19], w = new Int32Array(64);
    function rr(x, k) { return (x >>> k) | (x << (32 - k)); }
    for (var off = 0; off < n; off += 64) {
      for (i = 0; i < 16; i++) w[i] = (buf[off + 4 * i] << 24) | (buf[off + 4 * i + 1] << 16) | (buf[off + 4 * i + 2] << 8) | buf[off + 4 * i + 3];
      for (i = 16; i < 64; i++) { var s0 = rr(w[i - 15], 7) ^ rr(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = rr(w[i - 2], 17) ^ rr(w[i - 2], 19) ^ (w[i - 2] >>> 10); w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0; }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], hh = H[7];
      for (i = 0; i < 64; i++) {
        var t1 = (hh + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) | 0, t2 = ((rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0; H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + hh) | 0;
    }
    return H.map(function (x) { return x >>> 0; });
  }
  function utf8(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
    var e = unescape(encodeURIComponent(str)), o = new Uint8Array(e.length); for (var i = 0; i < e.length; i++) o[i] = e.charCodeAt(i); return o;
  }
  // block(i) = SHA-256(seed bytes || 0x00 || utf8(name) || 0x00 || i as 4 bytes big-endian); eight 32-bit numbers per block
  function makeRng(seed, name) {
    if (!/^[0-9a-f]{32}$/i.test(String(seed))) throw new Error('rng: seed must be the 32-hex-digit string the kit gives to create()');
    var sb = []; for (var i = 0; i < 16; i++) sb.push(parseInt(String(seed).slice(2 * i, 2 * i + 2), 16));
    var nb = utf8(String(name == null ? '' : name)), head = new Uint8Array(16 + 1 + nb.length + 1 + 4);
    head.set(sb, 0); head[16] = 0; head.set(nb, 17); head[17 + nb.length] = 0;
    var ctr = 0, words = [], pos = 8, tail = 17 + nb.length + 1;
    function u32() {
      if (pos >= 8) { head[tail] = ctr >>> 24; head[tail + 1] = ctr >>> 16; head[tail + 2] = ctr >>> 8; head[tail + 3] = ctr; ctr++; words = sha256(head); pos = 0; }
      return words[pos++];
    }
    var r = {
      u32: u32,
      next: function () { return u32() / 4294967296; },
      int: function (n) { n = Math.floor(n); if (!(n >= 1 && n <= 4294967296)) throw new Error('rng.int needs 1 <= n <= 2^32'); var lim = 4294967296 - (4294967296 % n), x; do x = u32(); while (x >= lim); return x % n; },
      pick: function (list) { return list[r.int(list.length)]; },
      shuffle: function (list) { for (var i = list.length - 1; i > 0; i--) { var j = r.int(i + 1), t = list[i]; list[i] = list[j]; list[j] = t; } return list; }
    };
    return r;
  }
  // within one match rng(name) always gives back the same running generator (so dice and shuffles go on where they stopped)
  function rngFactory(seed) { var made = {}; return function (name) { var n = String(name == null ? '' : name); return made[n] || (made[n] = makeRng(seed, n)); }; }
  // the limit is in BYTES: Chinese text is 3 bytes a character
  function tooBig(text) { if (text.length * 3 <= MAX_JSON) return false; var n = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text).length : unescape(encodeURIComponent(text)).length; return n > MAX_JSON; }
  // keep a value that was set at any moment (a tap), so it can be delivered once even when it is gone again
  function withTaps(inp, tap) { var any = false, k; for (k in tap) { any = true; break; } if (!any) return inp; var o = {}; for (k in inp) o[k] = inp[k]; for (k in tap) if (!o[k]) o[k] = tap[k]; return o; }
  // ---- helpers for drawing realtime snapshots ----
  function lerp(a, b, t) { return a + (b - a) * t; }
  function lerpList(prev, next, alpha, opt) {
    opt = opt || {}; var idKey = opt.id || 'id', fields = opt.fields, map = {};
    (prev || []).forEach(function (o) { map[o[idKey]] = o; });
    return (next || []).map(function (n) {
      var p = map[n[idKey]]; if (!p) return n;
      var o = {}; for (var k in n) o[k] = n[k];
      (fields || Object.keys(n)).forEach(function (f) { if (typeof n[f] === 'number' && typeof p[f] === 'number') o[f] = lerp(p[f], n[f], alpha); });
      return o;
    });
  }
  function token() { var a = new Uint8Array(12); crypto.getRandomValues(a); return Array.prototype.map.call(a, function (b) { return b.toString(16).padStart(2, '0'); }).join(''); }
  function param(name) { var m = new RegExp('[?&]' + name + '=([^&]*)').exec(location.search); return m ? decodeURIComponent(m[1]) : null; }
    function store(k, v) { try { if (v === undefined) return sessionStorage.getItem('ir.' + k); if (v === null) sessionStorage.removeItem('ir.' + k); else sessionStorage.setItem('ir.' + k, v); } catch (e) { return null; } }

  function relayUrl() {
    var p = location.protocol, hn = location.hostname;
    if (p === 'file:') return null;
    var o = param('ir_relay');
    if (o && /^ws:\/\/(127\.0\.0\.1|localhost):\d+$/.test(o)) return o;   // local tool only, never a remote relay
    if (p === 'http:' && (hn === '127.0.0.1' || hn === 'localhost')) return 'ws://' + location.host;
    return PROD_RELAY;
  }

  // ---------- state ----------
  var cfg = null, K = null, H = null, link = null, hostSecret = null, seq = 0, hz = 30, snapEvery = 2;
  var DRAW_MAX_MS = 300, EXTRAP = 0;
  var clock = { w: null, iv: null, last: 0, mode: '' }, theApi = null, lastRenderAt = 0;

  function resetK() {
    K = {
      role: 'none', phase: 'menu', code: null, seat: -1, seats: [], lobbyPhase: 'lobby', min: 1, max: 8,
      view: null, snap: null, result: null, over: false, paused: null, hostStill: false, reconnecting: false,
      ended: null, frame: 0, ticks: 0, unheard: 0, probeAt: 0, hidden: false, input: {}, lastInputSent: '', lastInputAt: 0,
      lastHost: Date.now(), frozenUntil: 0, buf: [], off: null, lastEv: 0, me: null, lastMeSent: 0, outQ: [], outTimes: [], error: null, busy: false, queue: [], sentTimes: [], gid: null, rejoinUntil: 0, emotes: {},
      pend: {}, pendOwn: {}, gameError: false, errSince: 0, errLast: 0, gameRoot: ui.gameRoot || null
    };
    K.hidden = typeof document !== 'undefined' && !!document.hidden;
  }

  // ---------- clock: a Worker timer keeps ticking when the page is hidden ----------
  function startClock() {
    if (clock.last) return;
    clock.last = Date.now();
    function pulse() { var now = Date.now(), gap = Math.max(0, now - clock.last); clock.last = now; try { onTick(now, gap); } catch (e) { fatal(e); } }
    function timer() { clock.mode = 'timer'; clock.iv = setInterval(pulse, tickMs); }
    try {
      var url = URL.createObjectURL(new Blob(['setInterval(function(){postMessage(0)},' + Math.round(tickMs) + ')'], { type: 'text/javascript' }));
      clock.w = new Worker(url); clock.mode = 'worker';
      clock.w.onmessage = pulse;
      clock.w.onerror = function () { try { clock.w.terminate(); } catch (e) { /* */ } clock.w = null; timer(); };
    } catch (e) { timer(); }
  }
  // the first line of the stack that is in the game's own file, as 'path:line' (Chrome 'at f (url:1:2)', Safari 'f@url:1:2')
  function errWhere(e) {
    var lines = String(e && e.stack || '').split('\n');
    for (var i = 0; i < lines.length; i++) {
      if (/irisgo-room\.js/.test(lines[i])) continue;
      var m = /((?:https?|file|blob):[^\s)]*?)(:\d+):\d+\)?\s*$/.exec(lines[i]);
      if (m) return m[1].replace(/^[a-z]+:\/\/[^\/]*/, '').replace(/[?#].*$/, '').replace(/\/$/, '/index.html').replace(/^\/[^\/]*\//, '') + m[2];
    }
    return '';
  }
  function fatal(e, shared, immediate) {
    try { console.error(e); } catch (x) { /* */ }
    K.error = String(e && e.message || e); K.errorAt = errWhere(e); K.errorStack = String(e && e.stack || '').slice(0, 1500);
    var now = Date.now();
    if (!K.errSince || now - K.errLast > 700) K.errSince = now;
    K.errLast = now;
    if (!K.gameError && (immediate || now - K.errSince >= 1000)) {          // errors that do not stop for a second: say so, to everybody if the world is broken
      K.gameError = true;
      if (shared && H) { toAll('gameerror', {}); }
      render();
    }
  }

  // ---------- low-level send ----------
  function rawSend(type, payload, to) {
    if (!link || link.ws.readyState !== 1 || link.greeted === false) return false;
    if (K.frozenUntil && Date.now() < K.frozenUntil && K.role === 'host') return false;
    var o = { v: 1, type: type, seq: ++seq, payload: payload };
    if (to) o.to = to;
    var text = JSON.stringify(o);
    if (tooBig(text)) { showFatalBig(); return false; }
    try { link.ws.send(text); return true; } catch (e) { return false; }
  }
  function showFatalBig() { K.error = 'too_big'; end('err_big'); }

  // ---------- guest send queue: never more than GUEST_PER_SEC a second ----------
  // What a player does belongs to one match: it carries that match's start time (`at`), the host ignores what belongs to another one, and what is still
  // waiting here when a new match begins is thrown away.
  var OF_MATCH = { choice: 1, input: 1, m: 1, pausereq: 1 };
  function dropOldMatch(at) { K.queue = K.queue.filter(function (q) { return !OF_MATCH[q.type] || q.payload.at === at; }); }
  function guestSend(type, payload, key) {
    if (OF_MATCH[type]) payload.at = K.startAt;
    if (key) for (var i = 0; i < K.queue.length; i++) if (K.queue[i].key === key) { if (type === 'input') keepTaps(K.queue[i].payload, payload); if (type === 'away' && !payload.f) payload.f = K.queue[i].payload.f; K.queue[i].payload = payload; return; }
    if (type === 'm' && K.queue.length >= 400) for (var j = 0; j < K.queue.length; j++) if (K.queue[j].type === 'm' && !K.queue[j].key) { K.queue.splice(j, 1); break; }
    K.queue.push({ type: type, payload: payload, key: key || null });
  }
  function keepTaps(old, now) {               // an input that was never sent is replaced by a newer one: what was pressed in it goes along as a tap
    var p = Object.assign({}, old.p), any = false, k; for (k in old.i) { var v = old.i[k]; if (v && typeof v !== 'object' && !now.i[k]) p[k] = v; }
    Object.assign(p, now.p); for (k in p) any = true; if (any) now.p = p;
  }
  // Nothing heard from the host (its heartbeat comes every second): the line may be dead, and what is sent into it arrives in one pile later, more than the
  // room server takes. So the queue waits (one input, the newest per key, every choice and tap) and goes on with the first message from the host.
  function flushQueue(now) {
    if (!link || !link.answered) return;                                    // the host does not know this connection yet: it would drop everything but the hello
    var quiet = now - K.lastHost;
    if (quiet > 2000 || (quiet > 1000 && K.unheard >= (cfg.kind === 'realtime' ? GUEST_PER_SEC : GUEST_PER_SEC + 2))) {
      if (now - K.probeAt > 10000) { K.probeAt = now; if (rawSend('away', { hidden: !!K.hidden })) K.unheard++; }      // one small message now and then: a connection the server has closed shows itself only when something is sent
      return;
    }
    K.sentTimes = K.sentTimes.filter(function (t) { return now - t < 1000; });
    while (K.queue.length && K.sentTimes.length < GUEST_PER_SEC) {
      var m = K.queue[0];
      if (!rawSend(m.type, m.payload)) break;
      K.queue.shift(); K.sentTimes.push(now); K.unheard++;
    }
  }
  function heardHost() {                      // what was sent into a silence arrives about now, all together: it counts for this second (two may follow at once). A realtime host is never silent for half a second, another one only sends its heartbeat
    var now = Date.now();
    if (now - K.lastHost > (cfg.kind === 'realtime' ? 500 : 1500) && K.unheard) { K.sentTimes = []; for (var i = Math.min(K.unheard, K.unheard > GUEST_PER_SEC ? GUEST_PER_SEC : GUEST_PER_SEC - 2); i > 0; i--) K.sentTimes.push(now); }
    K.unheard = 0; K.probeAt = 0; K.lastHost = now; K.hostStill = false;
  }
  // the client talks to the host through this one door
  function toHost(type, payload, key) {
    if (K.role === 'guest') guestSend(type, payload, key);
    else Promise.resolve().then(function () { hostRecv(0, type, payload); });
  }

  // ================= HOST ENGINE (runs on the page of whoever opened the room, or alone) =================
  function newHost() {
    H = { phase: 'lobby', seats: [], byGid: {}, rng: null, pulse: {}, match: 0, state: null, v: 0, deadline: 0, dueBy: {}, world: null, t: 0, userPause: null, hostHidden: false, lastHb: 0, acc: 0, inputs: {}, lastMe: {}, events: [], evId: 0, waitingBefore: [] };
  }
  function seatInfo() { return H.seats.map(function (x) { return { seat: x.seat, name: shown(x.name), kind: x.kind }; }); }
  function pubSeats() { return H.seats.map(function (x) { return { seat: x.seat, name: x.name, kind: x.kind, present: x.present, away: !!x.away, removed: !!x.removed }; }); }
  function uniqueName(name) {
    var base = MARK.test(name) ? name : (cleanName(name) || '\u0001P'), n = base, i = 1;
    function taken(q) { var f = nameForms(q); return H.seats.some(function (x) { var g = nameForms(x.name); return f.some(function (w) { return g.indexOf(w) >= 0; }); }); }   // equal in any written form ("Player 2" typed = the default P2; Lee = lee)
    while (taken(n)) { i++; n = MARK.test(base) ? base + i : Array.from(base).slice(0, 10).join('') + ' ' + i; }
    return n;
  }
  function addSeat(kind, name, gid) {
    var seat = { seat: H.seats.length, name: kind === 'bot' ? uniqueName('\u0001C') : uniqueName(name), kind: kind, gid: gid || null, token: kind === 'person' ? token() : null, present: true, away: false, leftAt: 0 };
    H.seats.push(seat); if (gid) H.byGid[gid] = seat; return seat;
  }
  function renumber() {                       // seats are always 0..n-1; everybody whose number changed is told
    H.seats.forEach(function (x, i) {
      if (x.seat !== i) { x.seat = i; if (x.kind === 'person' && x.gid && i !== 0) rawSend('seat', { seat: i, token: x.token, name: x.name }, x.gid); }
    });
  }
  function seatByName(name, online) {         // a seat that is offline and belongs to a person (never the host's) whose name equals this one (trimmed, case ignored)
    var n = cleanName(name).toLowerCase(); if (!n) return null;
    return H.seats.filter(function (x) { return x.kind === 'person' && x.seat !== 0 && x.present === !!online && !x.removed && nameForms(x.name).indexOf(n) >= 0 && !(online && x.kit === '1.0.0'); })[0] || null;   // a default name also matches what it is called in either language
  }
  function hostKick(n) {                      // the host removes a person: the seat is closed, the name cannot come back into this room
    var x = H && H.seats[n]; if (!x || x.kind !== 'person' || n === 0) return;
    nameForms(x.name).forEach(function (f) { (H.banned || (H.banned = {}))[f] = true; });
    if (x.gid && x.present) rawSend('removed', {}, x.gid);
    if (x.gid) (H.lost || (H.lost = {}))[x.gid] = x;      // our own connection may be down and that message lost: the next one from this guest is answered with 'removed'
    x.removed = true; x.token = null;
    guestGone(x);
    if (H.phase === 'lobby') { removeSeat(x); sendLobby(); }
  }
  function removeSeat(x) { var i = H.seats.indexOf(x); if (i < 0) return; if (x.gid && H.byGid[x.gid] === x) delete H.byGid[x.gid]; H.seats.splice(i, 1); renumber(); }
  function pruneGone(now) {                   // in the lobby a person whose connection dropped keeps the seat for 60 s
    if (H.phase !== 'lobby') return;
    for (var i = H.seats.length - 1; i > 0; i--) { var x = H.seats[i]; if (x.kind === 'person' && !x.present && x.leftAt && now - x.leftAt > GONE_MS) { removeSeat(x); sendLobby(); } }
  }
  function toSeat(seat, type, payload) {
    var x = H.seats[seat]; if (!x || x.kind !== 'person') return;
    if (seat === 0) { Promise.resolve().then(function () { clientRecv(type, JSON.parse(JSON.stringify(payload))); }); return; }
    if (x.gid && x.present) rawSend(type, payload, x.gid);
  }
  function toAll(type, payload) {
    Promise.resolve().then(function () { clientRecv(type, JSON.parse(JSON.stringify(payload))); });
    if (link) rawSend(type, payload, '*');
  }
  function lobbyMsg() { return { phase: H.phase, seats: pubSeats(), min: cfg.minPlayers, max: cfg.maxPlayers, game: cfg.id, kit: VERSION }; }
  function sendLobby() { if (!H) return; toAll('lobby', lobbyMsg()); }          // H is null once the room is closed: a late call must do nothing

  function hostRecv(from, type, p) {          // from: seat number (local) or relay guest id
    if (!H) return;                           // the room is closed (a message that was already on its way)
    var seat = typeof from === 'number' ? H.seats[from] : H.byGid[from];
    if (type === 'hello' && typeof from !== 'number') return onHello(from, p || {});
    if (!seat && typeof from !== 'number' && H.lost && H.lost[from]) {       // we gave this seat up too early (it was quiet): a message from it proves it is there
      var lo = H.lost[from]; delete H.lost[from];
      if (H.seats.indexOf(lo) >= 0 && !lo.present && !lo.removed && !(lo.gid && H.byGid[lo.gid])) {
        lo.present = true; lo.leftAt = 0; lo.gid = from; H.byGid[from] = lo; seat = lo;
        toAll('note', { kind: 'back', name: lo.name }); if (cfg.onPeer) safe(function () { cfg.onPeer(lo.seat, 'back', api()); });
        rawSend('seat', { seat: lo.seat, token: lo.token, name: lo.name }, from); sendLobby();
        if (H.phase !== 'lobby') catchUp(lo, true);                          // it never lost its connection; if it missed the start, its answer says so (below)
      } else rawSend('refused', { reason: lo.removed ? 'removed' : H.phase === 'lobby' ? 'room_full' : 'started' }, from);      // its seat is gone or taken meanwhile: say so
    }
    if (!seat) return;
    if (seat.verifyBy) {                       // after a drop of our own connection: this one is still there
      seat.verifyBy = 0;
      if (seat.missed && cfg.onPeer && type !== 'leave') safe(function () { cfg.onPeer(seat.seat, 'back', api()); });      // what a custom game sent meanwhile is lost: the same call as after any other return
      seat.missed = false;
    }
    if (OF_MATCH[type] && p && p.at != null && p.at !== H.startAt) {      // from another match (a 1.0.0 page does not say from which)
      if (type === 'choice' && H.phase === 'playing') toSeat(seat.seat, 'rejected', { code: 'stale' });
      return;
    }
    if (type === 'choice') return onChoice(seat, p || {});
    if (type === 'input') { if (H.phase === 'playing' && cfg.kind === 'realtime') { setInput(seat.seat, p); noteGuestTaps(seat.seat, p); } return; }
    if (type === 'm') { if (H.phase === 'playing' && cfg.kind === 'custom' && p && typeof p.t === 'string') customDeliver(seat.seat, p.t, p.d); return; }
    if (type === 'away') {
      seat.away = !!(p && p.hidden); if (seat.away) setInput(seat.seat, null); sendLobby();
      if (p && p.f === 'lobby' && H.phase !== 'lobby' && seat.told !== link) catchUp(seat);      // the match began while our connection was down
      return;
    }
    if (type === 'pausereq') return onPauseReq(seat);
    if (type === 'emote') { var i = p && p.i | 0; if (i >= 0 && i < EMOTES.length) toAll('emote', { seat: seat.seat, i: i }); return; }
    if (type === 'start' && seat.seat === 0) return hostStart();
    if (type === 'addbot' && seat.seat === 0) { if (H.phase === 'lobby' && cfg.rules && cfg.rules.bot && H.seats.length < cfg.maxPlayers) { addSeat('bot'); sendLobby(); } return; }
    if (type === 'again' && seat.seat === 0) { H.phase = 'lobby'; H.state = null; H.world = null; sendLobby(); return; }
    if (type === 'leave') {
      if (H.phase !== 'lobby') return guestGone(seat);
      var nm = seat.name, sn = seat.seat;           // pressed Leave in the lobby: the seat is gone at once
      if (sn === 0) return;
      setInput(sn, null); removeSeat(seat);
      toAll('note', { kind: 'left', name: nm });
      if (cfg.onPeer) safe(function () { cfg.onPeer(sn, 'left', api()); });
      sendLobby(); return;
    }
  }
  function onHello(gid, p) {
    var known = H.byGid[gid];
    if (known) {                                // a guest says hello until it is answered, so a slow answer brings a second one: the same answer again, and nothing else happens
      rawSend('seat', { seat: known.seat, token: known.token, name: known.name }, gid); rawSend('lobby', lobbyMsg(), gid);
      if (H.phase !== 'lobby') catchUp(known, known.told === link);
      return;
    }
    if (p.game !== cfg.id) return rawSend('refused', { reason: 'game' }, gid);
    if (String(p.version) !== String(cfg.version)) return rawSend('refused', { reason: 'version' }, gid);
    if (String(p.kit || '').split('.')[0] !== VERSION.split('.')[0]) return rawSend('refused', { reason: 'version' }, gid);
    if (H.banned && H.banned[cleanName(p.name).toLowerCase()]) return rawSend('refused', { reason: 'removed' }, gid);
    var seat = null;
    if (p.token) seat = H.seats.filter(function (x) { return x.token && x.token === p.token; })[0] || null;
    // no token (a private window forgets it): the same name as a seat that is offline gets that seat back with a new token. A name is never
    // enough while that seat is connected, and never for the host's own seat.
    if (!seat) { seat = seatByName(p.name); if (seat) seat.token = token(); }
    if (!seat && (H.phase !== 'lobby' || H.seats.length >= cfg.maxPlayers)) {      // a seat with this name counts as online, but its connection may be dead without the room server knowing: ask it, and
      var on = seatByName(p.name, true), asked = H.asked || (H.asked = {});         // answer nobody until it has had its 3 s. The newcomer says hello again: then the seat is free, or this is somebody else
      if (on && !on.verifyBy && !asked[gid]) { on.verifyBy = Date.now() + VERIFY_MS; askWho(on.gid); }
      asked[gid] = true; if (on && on.verifyBy) return;
    }
    if (seat) {                                 // coming back
      if (seat.gid && H.byGid[seat.gid] === seat) delete H.byGid[seat.gid];
      seat.gid = gid; seat.present = true; seat.away = false; seat.leftAt = 0; seat.verifyBy = 0; H.byGid[gid] = seat;
      toAll('note', { kind: 'back', name: seat.name });
      if (cfg.onPeer) safe(function () { cfg.onPeer(seat.seat, 'back', api()); });
    } else {
      if (H.phase !== 'lobby') {                // joining after the start: turns takes over a computer seat if there is one
        var bot = cfg.kind === 'turns' ? H.seats.filter(function (x) { return x.kind === 'bot'; })[0] : null;
        if (!bot) return rawSend('refused', { reason: 'started' }, gid);
        bot.kind = 'person'; bot.name = uniqueName(p.name); bot.gid = gid; bot.token = token(); bot.present = true; H.byGid[gid] = bot; seat = bot;
      } else {
        if (H.seats.length >= cfg.maxPlayers) return rawSend('refused', { reason: 'room_full' }, gid);
        seat = addSeat('person', p.name, gid);
      }
      toAll('note', { kind: 'joined', name: seat.name });
      if (cfg.onPeer) safe(function () { cfg.onPeer(seat.seat, 'joined', api()); });
    }
    seat.kit = p.kit; seat.missed = false;      // (a 1.0.0 page does not answer the question, so it is never asked for its seat)
    rawSend('seat', { seat: seat.seat, token: seat.token, name: seat.name }, gid);
    sendLobby();
    if (H.phase !== 'lobby') catchUp(seat);
  }
  // somebody comes (back) in while a match is on: the start, what the table looks like now, and that it is paused, if it is. `start` builds the game's page
  // anew, so it goes out once per connection (seat.told: our connection it went out on)
  function catchUp(seat, noStart) {
    if (!noStart) { seat.told = link; rawSend('start', startMsg(), seat.gid); }
    resendFor(seat); sendPauseOver(seat.gid);
  }
  function sendPauseOver(gid, resume) {
    if (H.phase === 'over') { if (cfg.kind === 'custom') rawSend('over', { result: H.result || { summary: '' } }, gid); return; }
    var pz = pauseInfo(); if (pz) rawSend('pause', pz, gid); else if (resume && cfg.kind !== 'turns') rawSend('resume', {}, gid);
  }
  // The host's connection dropped and came back: a guest may have left in those seconds and the relay could not tell us. Every seat that
  // shows as online must prove it within VERIFY_MS (any message from it, or its hello); the others are gone, so they can come back by name.
  // A guest that stayed connected got nothing of what we sent meanwhile: it gets all of it again, as it is now.
  function askWho(gid) { rawSend('hb', { t: Date.now(), q: 1, s: H.phase === 'lobby' ? null : H.startAt }, gid); }
  function verifySeats() {
    if (!H) return; var due = Date.now() + VERIFY_MS, here = H.seats.filter(function (x) { return x.kind === 'person' && x.seat !== 0 && x.present; });
    here.forEach(function (x) { x.verifyBy = due; x.missed = true; });
    H.lastHb = Date.now(); askWho('*');       // a 1.0.1 guest answers it; a guest whose connection was closed shows up again with a new hello
    here.forEach(function (x) { rawSend('seat', { seat: x.seat, token: x.token, name: x.name }, x.gid); });
    sendLobby();
    if (H.phase === 'lobby') return;
    if (cfg.kind === 'turns') here.forEach(sendViewTo); else if (cfg.kind === 'realtime') sendSnap();
    sendPauseOver('*', true);
  }
  function checkSeats(now) {
    H.seats.slice().forEach(function (x) {
      if (x.verifyBy && now >= x.verifyBy) { x.verifyBy = 0; if (x.gid) (H.lost || (H.lost = {}))[x.gid] = x; guestGone(x); }
    });
  }
  function guestGone(seat) {
    if (!seat.present) return;
    seat.present = false; seat.leftAt = Date.now(); seat.away = false;
    if (seat.gid && H.byGid[seat.gid] === seat) delete H.byGid[seat.gid];
    setInput(seat.seat, null);
    toAll('note', { kind: 'left', name: seat.name });
    if (cfg.onPeer) safe(function () { cfg.onPeer(seat.seat, 'left', api()); });
    sendLobby();
  }
  function startMsg() { return { kind: cfg.kind, seat: null, game: cfg.id, at: H.startAt }; }          // at: which match this is (when it began, the host's clock)

  function hostStart() {
    if (H.phase !== 'lobby') return;
    var present = H.seats.filter(function (x) { return x.present; });
    if (present.length < (K.role === 'solo' ? cfg.minPlayers : Math.max(cfg.minPlayers, 2))) return;       // a room needs two taken seats; one person plays alone
    if (cfg.kind === 'turns' && present.length < 2 && cfg.minPlayers > 1) return;
    H.seats.filter(function (x) { return !x.present; }).forEach(function (x) { if (x.gid && H.byGid[x.gid] === x) delete H.byGid[x.gid]; });
    H.seats = present;
    H.broken = false; H.phase = 'playing'; H.inputs = {}; H.inQ = {}; H.pulse = {}; K.pend = {}; K.outQ = []; H.t = 0; H.userPause = null; H.dueBy = {};
    renumber();                                  // nobody keeps a seat number that no longer exists
    if (cfg.kind === 'turns') {
      var seed = randSeed(); H.rng = rngFactory(seed);
      try { H.state = cfg.rules.create({ match: { id: ++H.match }, seed: seed, seats: seatInfo(), rng: H.rng }); } catch (e) { H.phase = 'lobby'; broke(e); return; }
      H.v = 1; H.waitingBefore = []; H.deadline = 0; planTurn(null);
    } else if (cfg.kind === 'realtime') {
      var seed2 = randSeed(); H.rng = rngFactory(seed2);
      try { H.world = cfg.world.create({ seats: H.seats.map(function (x) { return { seat: x.seat, name: shown(x.name) }; }), seed: seed2, rng: H.rng }); } catch (e) { H.phase = 'lobby'; broke(e); return; }
      H.events = []; H.evId = 0; H.lastMe = {};
    }
    sendLobby();
    H.startAt = Date.now(); H.seats.forEach(function (x) { x.told = link; });
    toAll('start', startMsg());
    if (cfg.kind === 'turns') sendViews(); else if (cfg.kind === 'realtime') sendSnap();
  }

  // ---- turns ----
  function safe(fn, dflt) { try { return fn(); } catch (e) { return dflt; } }
  // an error in the game's own rules or world (view, legal, waiting, isOver, result, create, bot...) is never "nobody has to choose":
  // everybody is told, with a Leave button
  function broke(e) {
    try { console.error(e); } catch (x) { /* */ }
    K.error = String(e && e.message || e); K.errorAt = errWhere(e); K.errorStack = String(e && e.stack || '').slice(0, 1500);
    if (H) H.broken = true;
    if (!K.gameError) { K.gameError = true; if (H) toAll('gameerror', {}); render(); }
  }
  function must(fn, dflt) { try { return fn(); } catch (e) { broke(e); return dflt; } }
  function waitingNow() { return must(function () { return cfg.rules.waiting(H.state) || []; }, []); }
  function sendViewTo(seat) {
    var w = waitingNow();
    var legal = w.indexOf(seat.seat) >= 0 ? must(function () { return cfg.rules.legal(H.state, seat.seat) || []; }, []) : [];
    var vw = must(function () { return cfg.rules.view(H.state, seat.seat); }, null), rs = H.phase === 'over' ? must(function () { return cfg.rules.result(H.state); }, null) : null;
    if (H.broken) return;
    var msg = { v: H.v, view: vw, legal: legal, waiting: w.indexOf(seat.seat) >= 0, waitNames: w.map(function (q) { return H.seats[q] ? H.seats[q].name : ''; }), msLeft: H.deadline ? Math.max(0, H.deadline - Date.now()) : null, over: H.phase === 'over', result: rs };
    var text = JSON.stringify(msg);
    if (tooBig(text)) return showFatalBig();
    toSeat(seat.seat, 'view', msg);
  }
  function sendViews() { H.seats.forEach(function (x) { if (x.kind === 'person') sendViewTo(x); }); }
  function resendFor(seat) { if (cfg.kind === 'turns') sendViewTo(seat); else if (cfg.kind === 'realtime') sendSnap(); }
  function planTurn(actor) {
    var w = waitingNow(), old = H.waitingBefore;
    var fresh = w.some(function (q) { return old.indexOf(q) < 0 || q === actor; });
    if (fresh) { H.v++; H.dueBy = {}; var lim = must(function () { return cfg.rules.timeLimit(H.state); }, null); H.deadline = lim ? Date.now() + lim : 0; }
    H.waitingBefore = w;
    if (must(function () { return cfg.rules.isOver(H.state); }, false)) { H.phase = 'over'; H.deadline = 0; }
  }
  function onChoice(seat, p) {
    if (H.phase !== 'playing' || cfg.kind !== 'turns') return;
    if (p.v !== H.v) return toSeat(seat.seat, 'rejected', { code: 'stale' });
    if (waitingNow().indexOf(seat.seat) < 0) return toSeat(seat.seat, 'rejected', { code: 'not_your_turn' });
    doApply(seat.seat, p.payload, true);
  }
  function doApply(seatNo, payload, report) {
    if (H.broken) return false;
    var backup = JSON.stringify(H.state);        // the state is plain JSON: if apply throws half-way, put it back as it was
    try { cfg.rules.apply(H.state, seatNo, payload, H.rng); }
    catch (e) { H.state = JSON.parse(backup); if (report) toSeat(seatNo, 'rejected', { code: (e && e.code) || 'illegal' }); return false; }
    planTurn(seatNo);
    if (H.phase === 'over') { sendViews(); sendLobby(); } else sendViews();
    return true;
  }
  function turnsTick(now) {
    if (H.phase !== 'playing' || H.broken) return;
    var w = waitingNow(); if (!w.length) return;
    var away = cfg.whenAway || (cfg.rules.bot ? 'bot' : 'default');
    if (H.deadline && now >= H.deadline) {
      w.forEach(function (q) { var p = must(function () { return cfg.rules.defaultChoice(H.state, q); }, undefined); if (p !== undefined && H.phase === 'playing' && !H.broken) doApply(q, p, false); });
      return;
    }
    for (var i = 0; i < w.length && H.phase === 'playing'; i++) {
      var q = w[i], x = H.seats[q];
      if (waitingNow().indexOf(q) < 0) continue;
      var due = H.dueBy[q];
      if (x.kind === 'bot') {
        if (!due) H.dueBy[q] = now + BOT_MS; else if (now >= due) { delete H.dueBy[q]; botMove(q, 'bot'); }
      } else if (!x.present && away !== 'wait') {
        if (!due) H.dueBy[q] = x.leftAt + AWAY_MS; else if (now >= due) { delete H.dueBy[q]; botMove(q, away); }
      }
    }
    if (H.phase === 'playing' && H.deadline) { /* msLeft is refreshed on every view; clients count down locally */ }
  }
  function botMove(q, how) {
    var p;
    if (how === 'bot' && cfg.rules.bot) p = must(function () { return cfg.rules.bot(H.state, q, H.rng); }, undefined);
    if (p === undefined && !H.broken) p = must(function () { return cfg.rules.defaultChoice(H.state, q); }, undefined);
    if (p !== undefined) doApply(q, p, false);
  }

  // ---- realtime ----
  function setInput(seatNo, p) {
    var x = H.seats[seatNo]; if (!x) return;
    var away = !p || x.away || !x.present;
    var inp = away ? {} : ((p && typeof p.i === 'object' && p.i) || {});
    if (cfg.own) {
      if (!away && p && p.me !== undefined) H.lastMe[seatNo] = p.me;
      queueInput(seatNo, { input: inp, me: H.lastMe[seatNo] }, away);
    } else queueInput(seatNo, inp, away);
  }
  // When the HOST's connection pauses, a guest's messages arrive in a bunch. Taps are kept apart (H.pulse, none is lost); the guest's input and
  // `me` are played one message per tick, so the others see it move through the bunch instead of jumping to the end of it.
  function queueInput(seatNo, v, now) {
    var iq = H.inQ || (H.inQ = {}), q = iq[seatNo] || (iq[seatNo] = []);
    if (now) { q.length = 0; H.inputs[seatNo] = v; return; }
    q.push(v); if (q.length > 12) q.shift();
  }
  function noteGuestTaps(seatNo, p) {         // taps a guest saw between two of its messages: each is delivered to one world step
    if (!p || !p.p || typeof p.p !== 'object') return;
    var pu = H.pulse[seatNo] || (H.pulse[seatNo] = {}), n = 0;
    for (var k in p.p) { if (++n > 32) break; var v = p.p[k]; if (v && typeof v !== 'object') pu[k] = v; }
  }
  function sendSnap() {
    if (!H.world) return;
    var over = must(function () { return cfg.world.isOver(H.world); }, false);
    var msg;
    try { msg = { t: H.t, snap: cfg.world.snapshot(H.world), over: over, result: over ? cfg.world.result(H.world) : null, ev: H.events, pz: pauseInfo() }; } catch (e) { return fatal(e, true); }
    H.events = [];
    var text = JSON.stringify(msg);
    if (tooBig(text)) return showFatalBig();
    toAll('snap', msg);
  }
  function pauseInfo() {
    if (H.userPause) return { by: H.userPause, reason: 'user' };
    if (H.hostHidden && cfg.kind !== 'turns') return { by: H.seats[0] ? H.seats[0].name : '', reason: 'hidden' };
    return null;
  }
  function sendPause() { var p = pauseInfo(); toAll(p ? 'pause' : 'resume', p || {}); }
  function onPauseReq(seat) {
    if (cfg.kind === 'turns' || H.phase !== 'playing') return;
    H.userPause = H.userPause ? null : seat.name; sendPause();
  }
  function emit(name, data) { H.events.push({ id: ++H.evId, name: String(name), data: data === undefined ? null : data }); }
  function realtimeTick(now, gap, steps) {
    if (H.phase !== 'playing') return;
    if (K.gameError || H.broken) return;
    function inputsFor(first) {                   // the first step of a tick also gets the taps that came and went since the last one
      var inputs = {};
      H.seats.forEach(function (x) {
        var base = H.inputs[x.seat] !== undefined ? H.inputs[x.seat] : (cfg.own ? { input: {}, me: undefined } : {});
        var pu = first ? H.pulse[x.seat] : null;
        inputs[x.seat] = pu ? (cfg.own ? { input: withTaps(base.input || {}, pu), me: base.me } : withTaps(base, pu)) : base;
      });
      var mine = K.hidden ? {} : (K.input || {});
      if (first && !K.hidden) mine = withTaps(mine, K.pend);
      inputs[0] = cfg.own ? { input: mine, me: K.me } : mine;
      return inputs;
    }
    if (!steps) return;                         // this pulse walks no step: taps, queued inputs and events wait for the next one
    function takeInputs() { H.seats.forEach(function (x) {      // once per step. A bunch is played a little faster than it was sent (1.2x), so the others see a quick move, not a jump
      var q = H.inQ && H.inQ[x.seat]; if (!q || !q.length) { H.inCr && (H.inCr[x.seat] = 0); return; }
      var cr = H.inCr || (H.inCr = {});
      if (q.length === 1) { cr[x.seat] = 0; H.inputs[x.seat] = q.shift(); return; }
      cr[x.seat] = (cr[x.seat] || 0) + 1.2 * Math.min(1, tickMs / 66);
      if (cr[x.seat] >= 1) { cr[x.seat] -= 1; H.inputs[x.seat] = q.shift(); }
    }); }
    if (!pauseInfo()) {
      for (var i = 0; i < steps; i++) {
        takeInputs();
        try { cfg.world.update(H.world, 1 / hz, inputsFor(i === 0), emit); } catch (e) { fatal(e, true); break; }
        if (i === 0) { H.pulse = {}; K.pend = {}; }
        H.t++;
      }
      if (must(function () { return cfg.world.isOver(H.world); }, false)) { H.phase = 'over'; sendSnap(); sendLobby(); return; }
    } else { for (var j = 0; j < steps; j++) takeInputs(); H.pulse = {}; K.pend = {}; }      // paused: what is pressed now is not played later
    H.acc = (H.acc || 0) + steps;
    if (H.acc >= snapEvery) { H.acc %= snapEvery; sendSnap(); }      // the rest counts for the next one: a slow host still sends 15 a second
  }
  // ---- custom: the game brings its own messages ----
  function customDeliver(fromSeat, type, data) { if (cfg.onMessage) safe(function () { cfg.onMessage(type, data, fromSeat, api()); }); }
  function customSend(type, data, toSeat, key) {
    if (typeof type !== 'string' || !type || type.length > 24) throw new Error('api.send: type must be a short string');
    var msg = { t: type, d: data };
    if (K.hostGone) return;
    if (K.role === 'guest') return guestSend('m', msg, key ? 'k:' + key : null);
    if (K.role === 'solo') { if (toSeat === 0 || toSeat === undefined) {} return; }
    if (!H) return;                            // after the room is closed a game's own timer may still call api.send
    if (toSeat === 0) { Promise.resolve().then(function () { customDeliver(0, type, JSON.parse(JSON.stringify(data === undefined ? null : data))); }); return; }
    var to = toSeat === undefined ? '*' : (H.seats[toSeat] && H.seats[toSeat].gid);
    if (!to) return;
    var q = K.outQ;
    if (key) for (var i = 0; i < q.length; i++) if (q[i].key === key) { q[i].msg = msg; q[i].to = to; return; }
    if (q.length > 400) q.shift();
    q.push({ msg: msg, to: to, key: key || null });
  }
  function flushHostQueue(now) {
    if (!H) return;
    K.outTimes = K.outTimes.filter(function (t) { return now - t < 1000; });
    while (K.outQ.length && K.outTimes.length < 180) { var m = K.outQ.shift(); if (rawSend('m', m.msg, m.to)) K.outTimes.push(now); }
  }
  function hostTick(now, gap, n) {
    if (!H) return;
    if (now - H.lastHb >= HB_MS) { H.lastHb = now; if (link) rawSend('hb', { t: now }, '*'); }
    pruneGone(now); checkSeats(now);
    if (cfg.kind === 'turns') turnsTick(now);
    else if (cfg.kind === 'realtime') realtimeTick(now, gap, n);
    else flushHostQueue(now);
  }

  // ================= CLIENT (draws what the host sends; the host itself is client of seat 0) =================
  function api() {
    return theApi || (theApi = {
      get seat() { return K.seat; }, get seats() { return seatsShown(K.seats); }, root: null, t: tr, hz: hz,
      get isHost() { return K.role === 'host' || K.role === 'solo'; },
      get paused() { return !!K.paused; }, get over() { return K.over; }, get result() { return K.result; },
      get me() { return K.me; },
      get legal() { return K.view ? K.view.legal : []; }, get waiting() { return !!(K.view && K.view.waiting); },
      get deadline() { return K.view && K.view.msLeft != null ? Math.max(0, K.view.msLeft - (Date.now() - K.viewAt)) : null; },
      get frame() { return K.frame; },
      choose: function (payload) { if (K.view && K.view.waiting) toHost('choice', { v: K.view.v, payload: payload }); },
      send: function (type, data, toSeat, key) { customSend(type, data, toSeat, key); },
      drawn: function (seat, x, y) { if (K && K.rec && K.rec.length < 20000) K.rec.push([performance.now(), seat, +x, +y]); },     // a custom game says where it just drew another player: only `npm run play --measure/--holes` listen
      get hostGone() { return !!K.hostGone; },
      finish: function (result) { if (K.hostGone) { K.over = true; K.result = result || { summary: '' }; render(); return; } if (cfg.kind === 'custom' && H && H.phase === 'playing') { H.phase = 'over'; H.result = result || { summary: '' }; toAll('over', { result: H.result }); sendLobby(); } }
    });
  }
  function clientRecv(type, p) {
    if (K) { (K.msgLog || (K.msgLog = [])).push(type + (type === 'lobby' || type === 'start' ? ':' + (p && p.phase || '') : '')); if (K.msgLog.length > 30) K.msgLog.shift(); }
    switch (type) {
      case 'lobby':
        K.seats = p.seats; K.min = p.min; K.max = p.max; K.lobbyPhase = p.phase;
        if (p.phase === 'lobby' && K.phase !== 'lobby' && K.phase !== 'menu') { K.phase = 'lobby'; K.over = false; K.result = null; K.view = null; K.snap = null; K.paused = null; K.gameError = false; }
        if (K.phase === 'joining') K.phase = 'lobby';
        break;
      case 'seat': K.seat = p.seat; if (K.code && p.token) store('tok.' + K.code, p.token); break;
      case 'start':
        K.phase = 'playing'; K.startAt = p && p.at; dropOldMatch(K.startAt); K.over = false; K.result = null; K.view = null; K.snap = null; K.frame = 0; K.paused = null; K.buf = []; K.off = null; K.lm = 0; K.lmAt = 0; K.rc = null; K.dry = null; K.lastEv = 0; K.me = null; K.gameError = false; K.errSince = 0; K.pend = {}; K.pendOwn = {};
        if (cfg.own) { try { K.me = cfg.own.create(K.seat, K.seats.map(function (x) { return { seat: x.seat, name: shown(x.name) }; })); } catch (e) { fatal(e); } }
        mountGame(); break;
      case 'view': K.view = p; K.viewAt = Date.now(); K.over = !!p.over; K.result = p.result; if (K.phase === 'lobby') { K.phase = 'playing'; mountGame(); } if (cfg.kind === 'turns') requestDraw(); break;
      case 'snap': onSnap(p); break;
      case 'over': K.over = true; K.result = p.result; K.paused = null; break;      // (the resume may have been lost: a finished match is not paused)
      case 'm': if (cfg.kind === 'custom' && cfg.onMessage && p && typeof p.t === 'string') safe(function () { cfg.onMessage(p.t, p.d, 0, api()); }); break;
      case 'gameerror': K.gameError = true; break;
      case 'pause': K.paused = p; break;
      case 'resume': K.paused = null; K.carry = 0; K.pend = {}; K.pendOwn = {}; K.off = null; K.rc = null; break;
      case 'note': toast(s(p.kind, { name: shown(p.name) })); break;
      case 'emote': K.emotes[p.seat] = { i: p.i, at: Date.now() }; break;
      case 'rejected': K.rejected = p.code; break;
      case 'removed': if (K.code) store('tok.' + K.code, null); end('ended_removed'); return;
      case 'refused': refusedByHost(p.reason); return;
      case 'end': end('ended_host'); return;
    }
    render();
  }
  function onSnap(p) {
    var now = Date.now();
    if (K.phase === 'lobby') { K.phase = 'playing'; mountGame(); }
    if (p.pz !== undefined && !p.pz !== !K.paused) clientRecv(p.pz ? 'pause' : 'resume', p.pz || {});      // a pause or its end that got lost (a 1.0.0 host does not say)
    K.snap = p; K.frame++; K.over = !!p.over; K.result = p.result;
    var o = now - p.t * tickMs; K.off = K.off == null || Math.abs(o - K.off) > 1000 ? o : (o < K.off ? o : K.off + (o - K.off) * 0.02);
    // how much later than the fastest this connection has been did this snapshot arrive? (a Wi-Fi radio that leaves the channel for 170 ms
    // shows up here as one late snapshot and a bunch behind it). The worst recent lateness sets how far in the past we draw; it fades at 12 ms a second.
    var late = Math.max(0, o - K.off);
    K.lm = Math.max(late, K.lm - (K.lmAt ? (now - K.lmAt) * 0.012 : 0)); K.lmAt = now;
    var b = K.buf; if (b.length && b[b.length - 1].t === p.t) b[b.length - 1] = { t: p.t, at: now, snap: p.snap }; else b.push({ t: p.t, at: now, snap: p.snap });
    while (b.length > 2 && now - b[0].at > 1500) b.shift();
    (p.ev || []).forEach(function (e) { if (e.id > K.lastEv) { K.lastEv = e.id; if (cfg.onEvent) safe(function () { cfg.onEvent(e.name, e.data, api()); }); } });
  }
  function refusedByHost(reason) {
    closeLink(); K.phase = 'menu'; K.role = 'none'; K.busy = false; K.code = null; K.error = reason === 'started' ? s('err_started') : reason === 'version' ? s('err_version') : reason === 'game' ? s('err_game') : reason === 'removed' ? s('err_removed') : s('err_room_full'); render();
  }
  function drawTurns() {
    if (!K.view || !K.gameRoot) return;
    if (!K.ended && (K.phase === 'over' || K.phase === 'playing')) { try { cfg.draw(K.gameRoot, K.view.view, api()); } catch (e) { fatal(e, false, true); } }   // a turn-based game draws once per view: one error is enough
  }
  // A new view must not replace the picture while a person is pressing something in it (the mouse-up would land on a new element and the
  // click would be lost): hold it until the press is over (pointerup / pointercancel / key up), at most about a second.
  function holdActive() { var n = Date.now(); return !!((K.holdP && n - K.holdP < 1000) || (K.holdK && n - K.holdK < 1000)); }
  function requestDraw() {
    if (holdActive()) {
      K.drawPending = true; clearTimeout(K.holdTimer);                        // at most about a second: a mouse held for ever must not freeze the picture
      var start = Math.min(K.holdP || Infinity, K.holdK || Infinity);
      K.holdTimer = setTimeout(function () { if (K) { K.holdTimer = 0; K.holdP = 0; K.holdK = 0; flushDraw(true); } }, Math.max(0, 1000 - (Date.now() - start)) + 5);
      return;
    }
    K.drawPending = false; drawTurns();
  }
  function flushDraw(force) {
    if (!K || !K.drawPending) return;
    if (!force && holdActive()) return;
    clearTimeout(K.holdTimer); K.holdTimer = 0;
    K.drawPending = false; K.holdP = 0; K.holdK = 0; drawTurns();
  }
  function inGameEl(t) { return !!(ui.game && t && t.nodeType === 1 && ui.game.contains(t)); }

  // ---------- relay link ----------
  function closeLink() { if (link) { link.dead = true; try { link.ws.close(1000); } catch (e) { /* */ } link = null; } }
  function wsOpen(url, protos) { return protos ? new WebSocket(url, protos) : new WebSocket(url); }

  // A new connection can hang: it neither opens nor fails, and the browser may take a minute or more to say so. No welcome from the room server in time counts as
  // a connection that closed, so the next try follows.
  function giveUpIfHanging(me, welcomed) {
    setTimeout(function () {
      if (me.dead || link !== me || welcomed() || me.ws.readyState > 1) return;
      var ws = me.ws, closed = ws.onclose; ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      try { ws.close(); } catch (e) { /* */ }
      closed({ code: 1006 });
    }, HANG_MS);
  }

  function createRoom(relay) {
    return new Promise(function (resolve, reject) {
      var done = false, ws, tm;
      function finish(fn, v) { if (done) return; done = true; clearTimeout(tm); fn(v); }
      try { ws = wsOpen(relay + '/v1/rooms?game=' + encodeURIComponent(cfg.id)); } catch (e) { return reject({ reason: 'relay_down' }); }
      tm = setTimeout(function () { finish(reject, { reason: 'relay_down' }); try { ws.close(); } catch (e) { /* */ } }, CONNECT_MS);   // nothing for 10 s: give up
      ws.onmessage = function (ev) {
        var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (m.type === 'room_created') finish(resolve, { code: m.room, secret: m.payload.hostSecret });
        else if (m.type === 'error') finish(reject, { reason: (m.payload && m.payload.reason) || 'retry', retryAfter: m.payload && m.payload.retryAfter });
      };
      ws.onerror = function () { finish(reject, { reason: 'relay_down' }); };
      ws.onclose = function () { finish(reject, { reason: 'relay_down' }); };
    });
  }

  function connectHost(first) {
    var ws, dead = false;
    link = { ws: null, dead: false, role: 'host', greeted: false };      // nothing goes out before the room server's welcome: after a drop the question (verifySeats) must come first
    try { ws = wsOpen(K.relay + '/room/' + K.code + '?role=host&explain=1', ['host.' + hostSecret]); } catch (e) { return end('err_relay_down'); }
    var me = link; me.ws = ws;
    ws.onmessage = function (ev) {
      if (me.dead) return;
      var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.from === 'relay') {
        if (m.type === 'welcome') { me.greeted = true; K.rejoinUntil = 0; if (first) { K.phase = 'lobby'; render(); } else verifySeats(); }
        else if (m.type === 'peer_left') { var x = H && H.byGid[m.payload.id]; if (x) guestGone(x); }
        else if (m.type === 'error' && m.payload && (m.payload.reason === 'no_such_room' || m.payload.reason === 'bad_host_secret')) end('ended_closed');
        return;
      }
      hostRecv(m.from, m.type, m.payload);
    };
    ws.onclose = function (ev) {
      if (me.dead) return;
      if (ev.code === 4002 || ev.code === 4004) return end('ended_closed');
      if (ev.code === 4029) return end('ended_rate');
      if (!K.rejoinUntil) K.rejoinUntil = Date.now() + REJOIN_MS;
      K.reconnecting = true; render();
      setTimeout(function () { if (!me.dead && link === me) { if (Date.now() > K.rejoinUntil) end('ended_gave_up'); else connectHost(false); } }, 1500);
    };
    ws.onopen = function () { K.reconnecting = false; render(); };
    giveUpIfHanging(me, function () { return me.greeted; });
  }

  function connectGuest(first, onFail) {
    var ws;
    link = { ws: null, dead: false, role: 'guest' };
    var me = link;
    try { ws = wsOpen(K.relay + '/room/' + K.code + '?role=guest&explain=1'); } catch (e) { return onFail && onFail('relay_down'); }
    me.ws = ws;
    var opened = false, welcomed = false, helloAt = 0, beats = 0;
    // The hello can go to a connection of the host that is dead without the room server knowing. It is repeated until the host has answered (`seat` or `refused`)
    function sayHello() { helloAt = Date.now(); beats = 0; rawSend('hello', { game: cfg.id, version: cfg.version, kit: VERSION, name: K.name, token: store('tok.' + K.code) || undefined }); }
    if (first) setTimeout(function () {         // no seat after 10 s (never opened, or nobody answers): say so, free the buttons
      if (me.dead || link !== me || K.phase !== 'joining') return;
      closeLink(); K.phase = 'menu'; K.role = 'none'; K.busy = false; K.code = null; K.error = s('err_relay_down'); render();
    }, CONNECT_MS);
    ws.onopen = function () { opened = true; };
    if (!first) giveUpIfHanging(me, function () { return welcomed; });          // (the first time the 10 s above say it)
    ws.onmessage = function (ev) {
      if (me.dead) return;
      var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.from === 'relay') {
        if (m.type === 'welcome') {
          welcomed = true; K.gid = m.payload.id; K.reconnecting = false; K.rejoinUntil = 0; K.lastHost = Date.now(); K.unheard = 0; K.probeAt = 0;
          sayHello();
          render();
        } else if (m.type === 'error' && m.payload) {
          var r = m.payload.reason;
          if (first && K.phase === 'joining') { closeLink(); K.phase = 'menu'; K.role = 'none'; K.busy = false; K.error = s('err_' + r); render(); }      // only while joining: once we are in, a 'no_host' just means the host is gone, and its goodbye or the close is on its way
        } else if (m.type === 'host_left') { /* the relay closes us next; we try to come back below */ }
        return;
      }
      heardHost();
      if (m.type === 'hb') {
        if (!me.answered) { if (++beats >= 2 && K.lastHost - helloAt > 2000) sayHello(); }
        else if (m.payload && m.payload.q) {                      // the host's connection was down; it asks who is still here
          var at = m.payload.s;                                   // the match the host is in, null: none
          if (at != null && K.startAt !== at) { K.phase = 'lobby'; me.noStart = true; dropOldMatch(at); }      // we missed its start: our answer says so, and it comes
          guestSend('away', { hidden: !!K.hidden, f: K.phase }, 'away');
        }
        render(); return;
      }
      if (m.type === 'seat' || m.type === 'refused' || m.type === 'removed') me.answered = true;
      if (!me.answered && /^(lobby|start|view|snap|over|m|pause|resume)$/.test(m.type)) return;      // sent to everybody: not for us before we have a seat
      if (m.type === 'start' || (m.type === 'lobby' && m.payload && m.payload.phase === 'lobby')) me.noStart = false;
      if (me.noStart && /^(view|snap|over|m|pause|resume)$/.test(m.type)) return;                     // the start is on its way and builds the page
      clientRecv(m.type, m.payload);
    };
    ws.onclose = function (ev) {
      if (me.dead) return;
      if (ev.code === 4004 && first && !welcomed) return;   // explained above
      if (!welcomed && first) { closeLink(); K.phase = 'menu'; K.role = 'none'; K.busy = false; K.error = s('err_relay_down'); render(); return; }
      if (ev.code === 4002) return end('ended_closed');
      if (ev.code === 4029) return end('ended_rate');
      if (K.ended) return;
      if (!K.rejoinUntil) K.rejoinUntil = Date.now() + REJOIN_MS;
      K.reconnecting = true; render();
      setTimeout(function () {
        if (me.dead || link !== me) return;
        if (Date.now() > K.rejoinUntil) return end(ev.code === 4000 ? 'ended_host' : 'ended_gave_up');
        connectGuest(false);
      }, 1500);
    };
  }

  // A custom game that gave cfg.onHostLeft can go on alone when the host is gone: the callback gets 'host_left' (the host pressed Leave or closed
  // its window) or 'room_closed' (the server closed the room) and returns true to play on. No card, the tick keeps running, sends do nothing.
  function end(msgKey) {
    if (K.ended || K.hostGone) return;
    if (K.role === 'guest' && cfg.kind === 'custom' && cfg.onHostLeft && (msgKey === 'ended_host' || msgKey === 'ended_closed') && safe(function () { return cfg.onHostLeft(msgKey === 'ended_host' ? 'host_left' : 'room_closed', api()) === true; }, false)) {
      K.hostGone = true; K.reconnecting = false; K.hostStill = false; K.paused = null; K.queue = [];
      K.seats = (K.seats || []).map(function (x) { return x.seat === 0 ? { seat: x.seat, name: x.name, kind: x.kind, present: false, away: false } : x; });
      closeLink(); toast(s('alone')); render(); return;
    }
    endNow(msgKey);
  }
  function endNow(msgKey) { if (K.ended) return; K.ended = s(msgKey); K.endedKey = msgKey; K.reconnecting = false; K.hostStill = false; closeLink(); render(); }

  // ---------- actions from the lobby ----------
  // The room server opens no new rooms for the rest of the day: say when they open again (the player's own clock), and that playing alone still works
  function dailyLimitText(retryAfter) {
    var sec = Number(retryAfter), t = '', two = function (n) { return (n < 10 ? '0' : '') + n; };
    if (isFinite(sec) && sec > 0) { var d = new Date(Date.now() + sec * 1000); t = two(d.getHours()) + ':' + two(d.getMinutes()); }
    var msg = t ? s('err_daily_limit', { time: t }) : s('err_daily_tomorrow');
    if (cfg.minPlayers <= 1) msg += (lang === 'zh' ? '' : ' ') + s('err_daily_alone');
    return msg;
  }
  function wantName() { var n = cleanName(K.name); return n; }
  function goSolo() {
    K.role = 'solo'; newHost();
    var me = addSeat('person', wantName());
    K.seat = 0;
    var n = cfg.soloSeats || 1;
    if (cfg.kind === 'turns') for (var i = 1; i < n && cfg.rules.bot; i++) addSeat('bot');
    K.phase = 'lobby'; hostStart();
  }
  function goHost() {
    var relay = relayUrl();
    if (!relay) { K.error = s('file_page_nosolo'); return render(); }
    K.busy = true; K.error = null; K.relay = relay; render();
    createRoom(relay).then(function (r) {
      K.busy = false; K.role = 'host'; K.code = r.code; hostSecret = r.secret; newHost(); addSeat('person', wantName()); K.seat = 0;
      K.phase = 'lobby'; connectHost(true); sendLobby(); render();
    }, function (e) { K.busy = false; K.error = e && e.reason === 'daily_limit' ? dailyLimitText(e.retryAfter) : s('err_' + (e && e.reason || 'relay_down')); render(); });
  }
  function goJoin(raw) {
    var code = normCode(raw), relay = relayUrl();
    if (!relay) { K.error = s('file_page_nosolo'); return render(); }
    if (!CODE_RE.test(code)) { K.error = s('bad_code'); return render(); }
    K.error = null; K.busy = true; K.code = code; K.relay = relay; K.role = 'guest'; K.phase = 'joining'; render();
    connectGuest(true);
  }
  function leave() {
    if (K.role === 'host') { rawSend('end', {}, '*'); }
    if (K.role === 'guest') rawSend('leave', {});
    var keep = K.name;
    closeLink(); H = null; hostSecret = null; var inRoom = K.code; if (inRoom) store('tok.' + inRoom, null);
    resetK(); K.name = keep; K.relay = null; render();
  }
  function setPageHidden(b) {
    if (!K) return; b = !!b; if (K.hidden === b) return; K.hidden = b;
    if (K.role === 'guest') { guestSend('away', { hidden: b }, 'away'); if (b) K.input = {}; }
    if ((K.role === 'host' || K.role === 'solo') && H) {
      if (cfg.kind !== 'turns') { H.hostHidden = b; sendPause(); }
    }
    render();
  }
  function togglePause() { if (cfg.kind !== 'turns' && K.phase === 'playing') toHost('pausereq', {}); }

  // ---------- per-tick work ----------
  var lastTickAt = 0;
  // Time is carried over: every pulse adds the time since the last one to an account and walks as many whole steps as it holds (at most 3), the rest stays
  // (at most 3 steps' worth), so pulses that come late and bunched do not run the world fast, and a pause or a sleeping computer does not lead to a rush.
  function stepsFor(owner, gap) {
    var c = (owner.carry || 0) + gap, n = Math.min(3, Math.floor(c / tickMs + 1e-9));
    owner.carry = Math.min(c - n * tickMs, 3 * tickMs); return n;
  }
  function onTick(now, gap) {
    if (K.frozenUntil && now < K.frozenUntil) return;
    var woke = gap > FREEZE_GAP;
    if (woke) K.lastHost = now;                                 // we were frozen ourselves: that is not a dead host
    K.ticks++;
    var playing = K.phase === 'playing' && !K.paused && !K.over && !K.ended;     // a closed room runs none of the game's code any more
    var n = 0;
    if (cfg.kind === 'realtime' && K.phase === 'playing' && !K.over && !K.ended) {      // in a pause the account goes on (snapshots are sent, inputs are used up), but nothing walks
      if (woke) { K.carry = 0; n = 1; } else n = stepsFor(K, gap);
      if (playing) { pollInput(now); for (var si = 0; si < n; si++) ownStep(); }      // the same account sets the pace of the world (host, solo) and of the player's own unit
    } else K.carry = 0;
    if (playing && cfg.kind === 'custom' && cfg.tick) safe(function () { cfg.tick(1 / hz, api()); });
    if (K.role === 'host' || K.role === 'solo') hostTick(now, woke ? tickMs : gap, n);
    if (K.role === 'guest' && K.phase !== 'menu' && !K.ended) {
      if (!K.reconnecting && !K.hostGone && now - K.lastHost > SILENT_MS) { if (!K.hostStill) { K.hostStill = true; render(); } }
    }
    if (K.role === 'guest') { if (playing && cfg.kind === 'realtime') sendInputIfDue(now); flushQueue(now); }
    if (now - lastRenderAt > 500) { lastRenderAt = now; render(); }
    autoStep(now);
  }
  function ownStep() {
    if (!cfg.own || K.me === null || K.me === undefined) return;
    var r; var inp = withTaps(K.input || {}, K.pendOwn); K.pendOwn = {}; try { r = cfg.own.update(K.me, 1 / hz, inp, K.snap ? K.snap.snap : null); } catch (e) { return fatal(e); }
    if (r !== undefined) K.me = r;
  }
  function noteTaps(inp) { for (var k in inp) { var v = inp[k]; if (v && typeof v !== 'object') { K.pend[k] = v; K.pendOwn[k] = v; } } }
  function pollInput(now) {
    var inp;
    if (K.hidden) inp = {};
    else if (K.auto && K.auto.play && cfg.testInput) inp = cfg.testInput(K.rand || (K.rand = makeRng(randSeed(), 'auto').next));
    else { try { inp = cfg.input() || {}; } catch (e) { inp = {}; } }
    K.input = inp; noteTaps(inp);
  }
  // a guest tells the host its input (and its own unit) at most 15 times a second
  function sendInputIfDue(now) {
    var inp = K.input || {}, msg = cfg.own ? { i: inp, me: K.me } : { i: inp }, tap = {}, any = false;
    for (var k in K.pend) if (!inp[k]) { tap[k] = K.pend[k]; any = true; }     // a tap is never lost: it is sent once, even if it is over already
    if (any) msg.p = tap;
    var j = JSON.stringify(msg);
    if (now - K.lastInputAt >= 66 && (any || j !== K.lastInputSent || now - K.lastInputAt >= 500)) { K.lastInputSent = j; K.lastInputAt = now; K.pend = {}; guestSend('input', msg, 'input'); }
  }

  // ================= UI =================
  var ui = {};
  var CSS = ':where(html){--ir-bg:#14161c;--ir-fg:#eef0f5;--ir-muted:#9aa3b5;--ir-card:#1f2330;--ir-accent:#ffc857;--ir-accent-fg:#1b1b1b;--ir-danger:#ff7a7a;--ir-font:system-ui,-apple-system,"Segoe UI","Noto Sans TC","PingFang TC",sans-serif}' +
    '.ir-root{position:relative;display:flex;flex-direction:column;overflow:auto;background:var(--ir-bg);color:var(--ir-fg);font:16px/1.5 var(--ir-font);box-sizing:border-box}' +
    '.ir-root *{box-sizing:border-box}.ir-screen{margin:auto;width:min(520px,94%);max-height:100%;padding:12px 0;display:flex;flex-direction:column;gap:10px}.ir-screen>.ir-card{flex:0 0 auto}.ir-screen>.ir-card.ir-seats{flex:1 1 auto;min-height:0;overflow-y:auto}' +
    '.ir-root h1{margin:0;font-size:28px;text-align:center}.ir-root h2{margin:0;font-size:15px;color:var(--ir-muted);font-weight:600}' +
    '.ir-btn{border:0;border-radius:10px;padding:12px 16px;font:inherit;font-weight:700;background:var(--ir-card);color:var(--ir-fg);cursor:pointer;white-space:nowrap}' +
    '.ir-card .ir-btn:not(.main),.ir-ov .ir-btn:not(.main){background:var(--ir-bg);box-shadow:inset 0 0 0 1px rgba(128,128,128,.45)}' +
    '.ir-btn.main{background:var(--ir-accent);color:var(--ir-accent-fg)}.ir-btn[disabled]{opacity:.45;cursor:default}' +
    '.ir-row{display:flex;gap:8px}.ir-row>*{flex:1}' +
    '.ir-in{width:100%;padding:12px;border-radius:10px;border:2px solid var(--ir-card);background:var(--ir-bg);color:var(--ir-fg);font:inherit;letter-spacing:.08em}' +
    '.ir-card{background:var(--ir-card);border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:8px}' +
    '.ir-actions{position:sticky;bottom:0;background:var(--ir-bg);padding:8px 0 4px;display:flex;flex-direction:column;gap:8px}' +
    '.ir-code{font:700 30px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.14em;text-align:center;user-select:all;padding:2px 10px;color:var(--ir-accent)}.ir-row .ir-btn{flex:1;min-width:0;padding:10px 8px;white-space:normal}' +
    '.ir-seat{display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid rgba(128,128,128,.25)}.ir-seat:last-child{border:0}.ir-tag{color:var(--ir-muted);font-size:13px}' +
    '.ir-err{color:var(--ir-danger);text-align:center}.ir-note{color:var(--ir-muted);font-size:14px;text-align:center}' +
    '.ir-bar{display:flex;gap:8px;align-items:center;padding:6px 10px;background:var(--ir-card);font-size:14px;flex-wrap:wrap}.ir-bar .sp{flex:1}' +
    '.ir-bar .chip{padding:2px 8px;border-radius:99px;background:rgba(128,128,128,.2);background:color-mix(in srgb,var(--ir-fg) 12%,transparent)}.ir-bar .chip.away{opacity:.55}.ir-bar button[data-ir=remove]{margin:-2px 0 -2px -4px;padding:0 6px;font-size:12px;min-width:26px;min-height:26px;line-height:26px}' +
    '.ir-bar button{border:0;border-radius:8px;background:rgba(128,128,128,.25);background:color-mix(in srgb,var(--ir-fg) 14%,transparent);color:var(--ir-fg);padding:3px 8px;font:inherit;cursor:pointer}' +
    '.ir-game{flex:1;position:relative;min-height:0;overflow:hidden}' +
    '.ir-ov{position:absolute;inset:0;background:rgba(10,12,18,.82);display:flex;align-items:center;justify-content:center;z-index:50;text-align:center;padding:24px}' +
    '.ir-ov>div{width:fit-content;max-width:min(480px,100%);display:flex;flex-direction:column;align-items:center;gap:12px;background:var(--ir-card);color:var(--ir-fg);border-radius:14px;padding:20px 24px;box-shadow:0 6px 24px rgba(0,0,0,.45)}.ir-ov b{font-size:22px}.ir-ov p{margin:0}.ir-ov .ir-row{flex-wrap:wrap;justify-content:center}.ir-ov .ir-row>*{flex:1 0 auto}' +
    '.ir-toasts{position:absolute;top:44px;right:10px;display:flex;flex-direction:column;gap:6px;z-index:60;pointer-events:none}.ir-toast{background:var(--ir-card);padding:6px 12px;border-radius:8px;font-size:14px;box-shadow:0 2px 8px rgba(0,0,0,.4)}' +
    '@media (max-height:520px){.ir-actions{flex-direction:row;flex-wrap:wrap}.ir-actions .ir-btn{flex:1 1 0}.ir-actions .ir-note{flex:1 0 100%;margin:0}.ir-screen{padding:8px 0;gap:8px}.ir-root h1{font-size:20px}.ir-code{font-size:22px;padding:4px}.ir-btn{padding:8px 12px}.ir-card{padding:10px;gap:4px}.ir-seat{padding:3px 0}}';

  function ensureUi() {
    if (ui.root) return;
    var st = h('style', { text: CSS }); document.head.appendChild(st);
    ui.root = h('div', { class: 'ir-root' });
    ui.root.style.height = (cfg.mount && cfg.mount !== document.body) ? '100%' : '100vh';
    (cfg.mount || document.body).appendChild(ui.root);
    ui.screen = h('div', { class: 'ir-screen' });
    ui.bar = h('div', { class: 'ir-bar' });
    ui.chips = h('span', { style: 'display:contents' }); ui.btns = h('span', { style: 'display:contents' });
    ui.bar.appendChild(ui.chips); ui.bar.appendChild(h('span', { class: 'sp' })); ui.bar.appendChild(ui.btns);
    ui.game = h('div', { class: 'ir-game' });
    ui.ov = h('div', { class: 'ir-ov' }); ui.ov.style.display = 'none';
    ui.toasts = h('div', { class: 'ir-toasts' });
    ui.root.appendChild(ui.screen); ui.root.appendChild(ui.bar); ui.root.appendChild(ui.game); ui.root.appendChild(ui.toasts);
    ui.game.appendChild(ui.ov);
    ui.gameRoot = K.gameRoot = h('div', { style: 'width:100%;height:100%' }); ui.game.insertBefore(K.gameRoot, ui.ov);
    document.title = tr(cfg.title) || document.title;
  }
  function toast(text) {
    if (!ui.toasts) return;
    var t = h('div', { class: 'ir-toast', text: text, 'data-ir': 'toast' }); ui.toasts.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 4500);
  }
  function mountGame() {
    ensureUi();
    K.gameRoot.innerHTML = '';
    api().root = K.gameRoot;
    if (cfg.kind !== 'turns' && cfg.setup) { try { cfg.setup(K.gameRoot, api()); } catch (e) { fatal(e); } }
  }
  function tickBar() { /* countdown shown by the game via api.deadline */ }

  function copyCode(btn) { copyText(btn, K.code, ui.screen.querySelector('.ir-code')); }
  // copy the invitation: the page's language, the game's title and the code; if the clipboard is refused the text is shown selected
  function copyInvite(btn) {
    var text = s('invite', { title: tr(cfg.title), code: K.code }), node = ui.screen.querySelector('[data-ir=invite-text]');
    node.textContent = text; node.style.display = '';
    copyText(btn, text, node, function () { node.style.display = 'none'; }, 'selected_invite');
  }
  function copyText(btn, text, node, done, selKey) {
    function select() {
      var r = document.createRange(); r.selectNodeContents(node); var sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
      btn.textContent = s(selKey || 'selected');
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { btn.textContent = s('copied'); if (done) done(); }, select);
      else select();
    } catch (e) { select(); }
  }
  function groupCode(c) { return c ? c.slice(0, 5) + ' ' + c.slice(5) : ''; }
  function nameInput() {
    var inp = h('input', { class: 'ir-in', maxlength: '24', placeholder: s('name_label'), value: K.name || '', 'aria-label': s('name_label'), 'data-ir': 'name' });
    inp.addEventListener('input', function () { K.name = cleanName(inp.value); store('name', K.name); });
    return inp;
  }

  // Nothing on screen is rebuilt unless something it shows has changed: a snapshot or a heartbeat must never replace a button
  // while a person is pressing it (a press is about 90 ms; a rebuilt button loses the mouse-up).
  var last = { screen: null, chips: null, btns: null, ov: null };
  var CARD_KINDS = { ended: 1, reconnecting: 1, 'waiting-host': 1, 'game-error': 1 };
  function overlayDesc() {
    var kind = null, sig = '';
    var inRoomScreen = K.phase === 'playing' || K.phase === 'lobby' || K.phase === 'over';
    if (K.ended) { kind = 'ended'; sig = K.ended; }
    else if (K.gameError) { kind = 'game-error'; }
    else if (K.reconnecting && K.role === 'guest') kind = 'reconnecting';
    else if (K.hostStill && K.role === 'guest' && inRoomScreen) kind = 'waiting-host';
    else if (K.paused && K.phase === 'playing') { kind = 'pause'; sig = K.paused.reason === 'hidden' ? 'hidden' : 'by ' + K.paused.by; }
    else if (K.phase === 'over' || (K.over && K.phase === 'playing')) { K.phase = 'over'; kind = 'over'; sig = (K.result ? tr(K.result.summary) : '') + '|' + K.role + '|' + goneNames().join(','); }
    if (kind && K.phase === 'lobby' && !CARD_KINDS[kind]) kind = null;
    // "See the final screen": only the game-over card can be hidden; any other card, a new match, leaving, a reconnect always wins and resets it
    if (kind !== 'over') K.hideEnd = false;
    if (kind === 'over' && K.hideEnd) kind = null;
    return { kind: kind, sig: sig };
  }
  // seats of people who were not there at the end (a computer or the default choice may have played on for them): named on the game-over card
  function goneNames() { return (K.seats || []).filter(function (x) { return x.kind === 'person' && !x.present; }).map(function (x) { return shown(x.name); }); }
  function endNote() {
    var gone = goneNames(); if (!gone.length) return null;
    var pl = K.result && K.result.placements, bySeat = {}, tag = ' (' + s('left_tag') + ')';
    (K.seats || []).forEach(function (x) { bySeat[x.seat] = x; });
    var line = pl && pl.length > 1 && pl.every(function (q) { return bySeat[q]; })
      ? pl.map(function (q, i) { var x = bySeat[q]; return (i + 1) + ' ' + shown(x.name) + (x.kind === 'person' && !x.present ? tag : ''); }).join('  ')
      : s('left_line', { names: gone.join(lang === 'zh' ? '、' : ', ') });
    return h('p', { class: 'ir-note', 'data-ir': 'left-note', text: line });
  }
  function overlayContent(kind) {
    var leaveBtn = function (main) { return h('button', { class: 'ir-btn' + (main ? ' main' : ''), 'data-ir': 'leave', onclick: leave, text: s('leave') }); };
    if (kind === 'ended') return h('div', null, h('b', { text: K.ended }), h('button', { class: 'ir-btn main', onclick: leave, text: s('to_lobby') }));
    if (kind === 'game-error') return h('div', null, h('b', { text: s('game_error') }), h('p', { class: 'ir-note', text: s('game_error_sub') }), leaveBtn(true));
    if (kind === 'reconnecting') return h('div', null, h('b', { text: s('reconnecting') }), leaveBtn(false));
    if (kind === 'waiting-host') return h('div', null, h('b', { text: s('waiting_host') }), h('p', { class: 'ir-note', text: s('waiting_host_sub') }), leaveBtn(false));
    if (kind === 'pause') return h('div', null, h('b', { text: K.paused.reason === 'hidden' ? s('paused_hidden') : s('paused_by', { name: shown(K.paused.by) }) }));
    var sum = K.result ? tr(K.result.summary) : '', btns = h('div', { class: 'ir-row' });
    if (K.role === 'host' || K.role === 'solo') btns.appendChild(h('button', { class: 'ir-btn main', 'data-ir': 'again', onclick: function () { if (K.role === 'solo') { H = null; goSolo(); } else toHost('again', {}); }, text: s('again') }));
    btns.appendChild(h('button', { class: 'ir-btn', 'data-ir': 'see-end', onclick: function () { K.hideEnd = true; render(); var b = ui.btns.querySelector('[data-ir=show-result]'); if (b) b.focus(); }, text: s('see_end') }));
    btns.appendChild(leaveBtn(false));
    return h('div', null, h('b', { text: s('over') }), h('p', { text: sum }), endNote(), btns, K.role === 'guest' && !K.hostGone ? h('p', { class: 'ir-note', 'data-ir': 'wait-again', text: s('wait_again') }) : null);
  }
  function render() {
    if (!ui.root) return;
    var ovd = overlayDesc(), kind = ovd.kind;          // (this may move the phase to 'over')
    var inGame = K.phase === 'playing' || K.phase === 'over', card = !inGame && kind && CARD_KINDS[kind];
    ui.screen.style.display = inGame ? 'none' : 'flex';
    ui.game.style.display = inGame ? 'block' : 'none';
    ui.bar.style.display = inGame ? 'flex' : 'none';
    ui.root.setAttribute('data-ir-phase', K.phase);
    if (inGame) {
      last.screen = null; renderBar();
      if (!kind) { if (last.ov !== null) { last.ov = null; ui.ov.style.display = 'none'; ui.ov.innerHTML = ''; } K.overlay = null; }
      else { var osig = kind + '|' + ovd.sig; if (osig !== last.ov) { last.ov = osig; ui.ov.style.display = 'flex'; ui.ov.innerHTML = ''; ui.ov.setAttribute('data-ir', kind); ui.ov.appendChild(overlayContent(kind)); } K.overlay = kind; }
      return;
    }
    last.chips = last.btns = null;
    if (last.ov !== null) { last.ov = null; ui.ov.style.display = 'none'; ui.ov.innerHTML = ''; }
    var sig = card ? 'card|' + kind + '|' + ovd.sig : JSON.stringify([K.phase, K.role, K.code, K.busy, K.error, K.seat, K.seats, K.lobbyPhase, K.min, K.max, lang, navigator.onLine === false]);
    K.overlay = card ? kind : null;
    if (sig === last.screen) return;
    last.screen = sig;
    var keep = [], ae = document.activeElement;      // typing is never lost to a redraw
    ['name', 'code'].forEach(function (n) { var e = ui.screen.querySelector('[data-ir=' + n + ']'); if (e) keep.push({ n: n, v: e.value, focus: e === ae }); });
    ui.screen.innerHTML = '';
    if (card) ui.screen.appendChild(h('div', { class: 'ir-card', 'data-ir': kind }, overlayContent(kind)));
    else renderScreen(ui.screen);
    keep.forEach(function (x) { var e = ui.screen.querySelector('[data-ir=' + x.n + ']'); if (e) { e.value = x.v; if (x.focus) { e.focus(); try { e.setSelectionRange(x.v.length, x.v.length); } catch (z) { /* */ } } } });
  }
  function renderScreen(screen) {
    screen.appendChild(h('h1', { text: tr(cfg.title) }));
    if (K.phase === 'menu' || K.phase === 'joining' && !K.code) {
      var net = navigator.onLine === false, file = location.protocol === 'file:';
      var canSolo = cfg.minPlayers <= 1;
      if (net || file) screen.appendChild(h('p', { class: 'ir-err', 'data-ir': 'needs-net', text: file ? (canSolo ? s('file_page') : s('file_page_nosolo')) : (canSolo ? s('needs_net_room') : s('needs_net')) }));
      screen.appendChild(nameInput());
      if (canSolo) screen.appendChild(h('button', { class: 'ir-btn main', 'data-ir': 'solo', onclick: goSolo, text: s('play_alone') }));
      var open = h('button', { class: 'ir-btn' + (canSolo ? '' : ' main'), 'data-ir': 'open', onclick: goHost, text: s('open_room') });
      if (net || file || K.busy) open.disabled = true;
      screen.appendChild(open);
      var inp = h('input', { class: 'ir-in', 'data-ir': 'code', placeholder: s('code_ph'), 'aria-label': s('join_label'), autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' });
      var codeHint = h('p', { class: 'ir-err', 'data-ir': 'code-hint', role: 'alert', text: s('no_code') }); codeHint.style.display = 'none';
      var prevCode = '';
      function takeCode(text) { var c = pickCode(text); if (c === null) { inp.value = prevCode; codeHint.style.display = ''; } else { inp.value = prevCode = c; codeHint.style.display = 'none'; } }
      inp.addEventListener('input', function () { takeCode(inp.value); });
      inp.addEventListener('paste', function (ev) { var t = (ev.clipboardData || global.clipboardData).getData('text'); ev.preventDefault(); takeCode(t); });
      inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') goJoin(inp.value); });
      var jb = h('button', { class: 'ir-btn', 'data-ir': 'join', onclick: function () { goJoin(inp.value); }, text: s('join') });
      if (net || file || K.busy) { jb.disabled = true; }
      screen.appendChild(h('h2', { text: s('join_label') }));
      screen.appendChild(h('div', { class: 'ir-row' }, inp, jb));
      screen.appendChild(codeHint);
      if (K.busy) screen.appendChild(h('p', { class: 'ir-note', text: s('connecting') }));
      if (K.error) screen.appendChild(h('p', { class: 'ir-err', 'data-ir': 'error', role: 'alert', text: K.error }));
      return;
    }
    if (K.phase === 'joining') { screen.appendChild(h('p', { class: 'ir-note', text: s('connecting') })); return; }
    // in a room, before the start
    var isHost = K.role === 'host';
    if (K.code) {
      var cc = h('div', { class: 'ir-card' }, h('h2', { text: s('share') }), h('div', { class: 'ir-code', 'data-ir': 'room-code', text: groupCode(K.code) }));
      if (isHost) {
        var cb = h('button', { class: 'ir-btn', 'data-ir': 'copy', text: s('copy') }); cb.addEventListener('click', function () { copyCode(cb); });
        var ib = h('button', { class: 'ir-btn', 'data-ir': 'copy-invite', text: s('copy_invite') }); ib.addEventListener('click', function () { copyInvite(ib); });
        var it = h('p', { class: 'ir-note', 'data-ir': 'invite-text' }); it.style.display = 'none';
        cc.appendChild(h('div', { class: 'ir-row' }, cb, ib)); cc.appendChild(it);
      }
      screen.appendChild(cc);
    }
    var card = h('div', { class: 'ir-card ir-seats' }, h('h2', { text: s('seats') + ' ' + K.seats.length + '/' + cfg.maxPlayers }));
    K.seats.forEach(function (x) {
      var tags = []; if (x.seat === 0 && x.kind === 'person' && K.role !== 'solo') tags.push(s('host')); if (x.seat === K.seat) tags.push(s('you')); if (x.kind === 'bot') tags.push(s('computer')); if (!x.present) tags.push(s('gone')); else if (x.away) tags.push(s('away'));
      card.appendChild(h('div', { class: 'ir-seat', 'data-ir': 'seat' }, h('span', { text: shown(x.name) }), h('span', { class: 'ir-tag', text: tags.join(' · ') })));
    });
    screen.appendChild(card);
    var acts = h('div', { class: 'ir-actions' });          // the buttons stay at the bottom of the window, however small it is
    if (isHost) {
      var present = K.seats.filter(function (x) { return x.present; }).length;
      if (cfg.rules && cfg.rules.bot && K.seats.length < cfg.maxPlayers) acts.appendChild(h('button', { class: 'ir-btn', 'data-ir': 'add-bot', onclick: function () { toHost('addbot', {}); }, text: s('add_bot') }));
      var go = h('button', { class: 'ir-btn main', 'data-ir': 'start', onclick: function () { toHost('start', {}); }, text: s('start') });
      var need = Math.max(cfg.minPlayers, 2); if (present < need) go.disabled = true;
      acts.appendChild(go);
      if (present < need) acts.appendChild(h('p', { class: 'ir-note', 'data-ir': 'need-more', text: need - present === 1 ? s('need_one') : s('need_more', { n: need - present }) }));
    } else acts.appendChild(h('p', { class: 'ir-note', text: s('wait_start') }));
    acts.appendChild(h('button', { class: 'ir-btn', 'data-ir': 'leave', onclick: leave, text: s('leave') }));
    if (K.error) screen.appendChild(h('p', { class: 'ir-err', 'data-ir': 'error', text: K.error }));
    screen.appendChild(acts);
  }
  function renderBar() {
    var now = Date.now(), em = {};
    Object.keys(K.emotes).forEach(function (q) { if (now - K.emotes[q].at < 3000) em[q] = K.emotes[q].i; });
    var csig = JSON.stringify([K.seats, K.seat, em, lang, K.role]);
    if (csig !== last.chips) {
      last.chips = csig; ui.chips.innerHTML = '';
      K.seats.forEach(function (x) {
        var showEm = em[x.seat] !== undefined ? ' ' + EMOTES[em[x.seat]] : '';
        ui.chips.appendChild(h('span', { class: 'chip' + ((!x.present || x.away) ? ' away' : ''), 'data-ir': 'chip', text: shown(x.name) + (x.seat === K.seat ? ' (' + s('you') + ')' : '') + ((!x.present) ? ' · ' + s('gone') : x.away ? ' · ' + s('away') : '') + showEm }));
        if (K.role === 'host' && x.seat !== 0 && x.kind === 'person' && !x.removed) ui.chips.appendChild(h('button', { 'data-ir': 'remove', 'data-seat': String(x.seat), 'aria-label': s('remove_btn') + ' ' + shown(x.name), title: s('remove_btn'), onclick: function () { hostKick(x.seat); }, text: '\u2715' }));
      });
    }
    var showRes = !!(K.hideEnd && K.phase === 'over');
    var bsig = K.role + '|' + cfg.kind + '|' + lang + '|' + showRes;
    if (bsig !== last.btns) {
      last.btns = bsig; ui.btns.innerHTML = '';
      if (K.role !== 'solo') EMOTES.forEach(function (e, i) { ui.btns.appendChild(h('button', { 'aria-label': 'emote', onclick: function () { toHost('emote', { i: i }, 'emote'); }, text: e })); });
      if (cfg.kind !== 'turns') ui.btns.appendChild(h('button', { 'data-ir': 'pause', onclick: togglePause, text: s('pause_btn') }));
      if (showRes) ui.btns.appendChild(h('button', { 'data-ir': 'show-result', onclick: function () { K.hideEnd = false; render(); var b = ui.ov.querySelector('button'); if (b) b.focus(); }, text: s('result_btn') }));
      ui.btns.appendChild(h('button', { 'data-ir': 'leave', onclick: leave, text: s('leave') }));
    }
  }
  // ---------- test and auto hooks (used by npm run play and the checker; harmless in the game window) ----------
  function autoStep(now) {
    if (!K.auto) return;
    var a = K.auto;
    if (a.mode === 'host' && K.role === 'none' && !K.busy && !a.did) { a.did = true; goHost(); }
    if (a.mode === 'join' && K.role === 'none' && !K.busy && !a.did) { a.did = true; goJoin(a.code); }
    if (a.mode === 'solo' && K.role === 'none' && !a.did) { a.did = true; goSolo(); }
    if (a.mode === 'host' && K.role === 'host' && K.phase === 'lobby' && !a.started) {
      var present = K.seats.filter(function (x) { return x.present; }).length;
      if (present >= Math.max(2, a.players || cfg.minPlayers)) { a.started = true; toHost('start', {}); }
    }
    if (a.play && cfg.kind === 'turns' && K.phase === 'playing' && K.view && K.view.waiting && K.view.legal && K.view.legal.length && now - (a.lastPlay || 0) > a.pace) {
      a.lastPlay = now; var rr = K.rand || (K.rand = makeRng(randSeed(), 'auto').next);
      toHost('choice', { v: K.view.v, payload: K.view.legal[Math.floor(rr() * K.view.legal.length)] });
    }
  }
  function status() {
    return {
      kit: VERSION, phase: K.phase, role: K.role, code: K.code, seat: K.seat, seats: seatsShown(K.seats), overlay: K.overlay || null,
      over: K.over, resultHidden: !!K.hideEnd, result: K.result, paused: K.paused, frame: K.frame, ticks: K.ticks, clock: clock.mode, error: K.error, errorAt: K.errorAt || '', errorStack: K.errorStack || '', notice: K.error,
      hostT: H ? H.t : null, snapT: K.snap ? K.snap.t : null, v: K.view ? K.view.v : null, hidden: K.hidden, sentLastSecond: K.sentTimes.length,
      relay: K.relay || null, ended: K.ended, hostStill: K.hostStill, reconnecting: K.reconnecting, gameError: K.gameError, rejected: K.rejected || null, hostGone: !!K.hostGone
    };
  }
  var testApi = {
    status: status,
    drop: function () { if (link && link.ws) try { link.ws.close(); } catch (e) { /* */ } },
    freeze: function (ms) { K.frozenUntil = Date.now() + ms; },
    view: function () { return K.view; },
    snap: function () { return K.snap; },
    host: function () { return H ? { phase: H.phase, v: H.v, state: H.state, world: H.world, t: H.t, seats: H.seats.map(function (x) { return { seat: x.seat, name: x.name, kind: x.kind, present: x.present }; }) } : null; },
    me: function () { return K.me; },
    stepsFor: function (gaps, hzv) { var old = tickMs, o = {}; try { if (hzv) tickMs = 1000 / hzv; return gaps.map(function (g) { return stepsFor(o, g); }); } finally { tickMs = old; } },      // the account on made-up pulses
    msgs: function () { return K.msgLog || []; },
    taps: function () { return { pend: K.pend, input: K.input, hidden: K.hidden, phase: K.phase, role: K.role }; },
    record: function (on) { K.rec = on ? [] : null; },
    drawn: function () { return K && K.rec ? K.rec.slice() : null; },
    drawStats: function () { return K && K.dry ? { frames: K.dry.frames, dry: K.dry.dry, runs: K.dry.runs.slice(), lateMs: Math.round(K.lm) } : null; },
    timing: function () { return K && K.snap ? { off: K.off, expected: Date.now() - K.snap.t * tickMs } : null; },
    rules: function () { return cfg && cfg.rules || null; },
    sha256: function (bytes) { return sha256(bytes); },
    config: function () { return cfg ? { kind: cfg.kind, id: cfg.id, minPlayers: cfg.minPlayers, maxPlayers: cfg.maxPlayers, hz: hz } : null; }
  };

  // ---------- public API ----------
  function start(config) {
    if (cfg) throw new Error('IrisGoRoom.start was already called');
    cfg = config || {};
    if (['turns', 'realtime', 'custom'].indexOf(cfg.kind) < 0) throw new Error("IrisGoRoom.start: kind must be 'turns', 'realtime' or 'custom'");
    hz = cfg.kind === 'turns' ? 30 : Math.max(20, Math.min(60, cfg.hz | 0 || 30)); tickMs = 1000 / hz; snapEvery = Math.max(1, Math.round(hz / 15));
    if (typeof cfg.version !== 'string' || !cfg.version) throw new Error('IrisGoRoom.start: version is required: the same text as "version" in your listing, e.g. "1.0.0"');
    if (cfg.kind === 'custom' && !(cfg.onMessage || cfg.tick)) throw new Error('IrisGoRoom.start: custom needs onMessage and/or tick');
    cfg.minPlayers = Math.max(1, Math.min(8, cfg.minPlayers | 0 || 1)); cfg.maxPlayers = Math.max(cfg.minPlayers, Math.min(8, cfg.maxPlayers | 0 || 2));
    if (cfg.kind === 'turns' && !(cfg.rules && cfg.draw)) throw new Error('IrisGoRoom.start: turns needs rules and draw');
    if (cfg.kind === 'realtime' && !(cfg.world && cfg.draw && cfg.input)) throw new Error('IrisGoRoom.start: realtime needs world, input and draw');
    resetK(); K.name = cleanName(param('ir_name') || store('name') || '');
    var a = param('ir_auto');
    if (a || param('ir_play')) K.auto = { mode: a || '', code: param('ir_code'), players: parseInt(param('ir_players') || '0', 10), play: param('ir_play') === '1', pace: parseInt(param('ir_pace') || '250', 10) };
    startClock();
    var go = function () {
      ensureUi(); render();
      document.addEventListener('visibilitychange', function () { setPageHidden(document.hidden); });
      window.addEventListener('pagehide', function (ev) { if (!ev.persisted && K && K.role === 'host' && !K.ended) rawSend('end', {}, '*'); });      // the host's room lives in this page: closing it ends the room now, not after the guests' 60 s
      document.addEventListener('keydown', function (ev) {
        if ((ev.key === 'p' || ev.key === 'P') && !/^(INPUT|TEXTAREA)$/.test((ev.target && ev.target.tagName) || '') && !ev.ctrlKey && !ev.metaKey) togglePause();
      });
      window.addEventListener('online', render); window.addEventListener('offline', render);
      window.addEventListener('pointerdown', function (ev) { if (K && !K.holdP && inGameEl(ev.target)) K.holdP = Date.now(); }, true);
      ['pointerup', 'pointercancel'].forEach(function (n) { window.addEventListener(n, function () { if (K && K.holdP) { K.holdP = 0; setTimeout(function () { flushDraw(false); }, 0); } }, true); });
      window.addEventListener('keydown', function (ev) { if (K && !K.holdK && inGameEl(ev.target)) K.holdK = Date.now(); }, true);
      window.addEventListener('keyup', function () { if (K && K.holdK) { K.holdK = 0; setTimeout(function () { flushDraw(false); }, 0); } }, true);
      // a tap shorter than a tick: look at the input right after every key/pointer event too, so it is seen
      ['keydown', 'keyup', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend'].forEach(function (n) {
        function look() { if (K.phase === 'playing' && !K.hidden && !(K.auto && K.auto.play)) { try { noteTaps(cfg.input() || {}); } catch (e) { /* */ } } }
        window.addEventListener(n, function () {       // bubbling phase on window: the game's own handlers have run; and once more right after, in case they are late
          if (cfg.kind !== 'realtime') return;
          look(); setTimeout(look, 0);
        });
      });
      (function loop() { requestAnimationFrame(loop); frameDraw(); })();
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
  }
  function frameDraw() {
    if (!K || K.ended || !(K.phase === 'playing' || K.phase === 'over')) return;       // after the room has closed the picture stays as it was
    if (cfg.kind === 'custom') { if (cfg.draw) try { cfg.draw(api()); } catch (e) { fatal(e); } return; }
    if (cfg.kind !== 'realtime' || !K.buf.length) return;
    var b = K.buf, last = b[b.length - 1], prev, next, alpha = 0, now = Date.now();
    // The drawing clock `rc` (in game ticks) runs a little slower or faster than real time, never jumps, so that we draw `want` ms in the
    // past: at least two snapshot intervals (133 ms at the defaults, what a good connection needs), more when snapshots really arrive late
    // (interval + the worst recent lateness + 25 ms), at most DRAW_MAX_MS. A pause is met by slowing the clock (down to half), never by a jump.
    var iv = snapEvery * tickMs, want = Math.min(DRAW_MAX_MS, Math.max(2 * iv, iv + K.lm + 25)) / tickMs;
    var cur = K.rc == null ? null : (now - K.off) / tickMs - K.rc;
    if (cur === null || cur - want > 15) { K.rc = (now - K.off) / tickMs - want; K.rcAt = now; }       // first frame, after a pause or a hidden page
    else {
      var dtw = Math.min(100, now - K.rcAt), diff = cur - want;
      K.rcAt = now; K.rc += dtw / tickMs * (diff < 0 ? Math.max(0.5, 1 + diff / 8) : Math.min(1.1, 1 + diff / 40));
    }
    var rt = K.rc;
    var st = K.dry || (K.dry = { frames: 0, dry: 0, runs: [], run: 0, runAt: 0 });
    st.frames++;
    if (rt >= last.t) {
      if (!st.run) st.runAt = now; st.run = now - st.runAt; st.dry++;
      if (b.length >= 2 && EXTRAP > 0) { prev = b[b.length - 2]; next = last; alpha = Math.min(1 + EXTRAP, 1 + (rt - last.t) / Math.max(1, last.t - prev.t)); }    // carry on for a moment instead of standing still
      else prev = next = last;
    } else {
      if (st.run > 25) st.runs.push(Math.round(st.run)); st.run = 0;
      if (rt <= b[0].t) prev = next = b[0];
      else { for (var i = 0; i < b.length - 1; i++) if (b[i].t <= rt && rt < b[i + 1].t) { prev = b[i]; next = b[i + 1]; alpha = (rt - prev.t) / (next.t - prev.t); break; } }
    }
    if (!prev) prev = next = last;
    try { cfg.draw(prev.snap, next.snap, alpha, api()); } catch (e) { fatal(e); }
  }

  // The game sets this player's language (before or after start); the kit's own screens are drawn again at once
  function setLang(l) {
    if (l !== 'zh' && l !== 'en') return;
    if (l === lang) return;
    lang = l;
    if (!K) return;
    if (K.endedKey) K.ended = s(K.endedKey);
    if (ui.root) { last.screen = last.chips = last.btns = last.ov = null; render(); }
    if (cfg && cfg.kind === 'turns' && K.phase === 'playing') requestDraw();
  }

  global.IrisGoRoom = { VERSION: VERSION, start: start, t: tr, setLang: setLang, rng: makeRng, lerp: lerp, lerpList: lerpList, setPageHidden: setPageHidden, status: function () { return K ? status() : null; }, test: testApi };
  Object.defineProperty(global.IrisGoRoom, 'lang', { get: function () { return lang; } });
  window.addEventListener('error', function (e) { if (K) K.pageErrors = (K.pageErrors || 0) + 1; });
})(window);
