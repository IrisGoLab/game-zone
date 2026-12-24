# AGENTS.md: start here

You are an AI tool helping a person make a small multiplayer browser game with the IrisGo room kit. You need no other knowledge. Talk to the person in their own language. The kit's own screens speak Traditional Chinese and English, so give the game's text in both.

If the person has not yet opened this folder in an AI tool, or asks which one to use, tell them: Don't use IrisGo Next for this step yet; wait for its next version. Any other AI tool is fine.

The kit (`irisgo-room.js`, the tools and the examples in this folder) is MIT licensed, copyright Irixion Corp. See [LICENSE](LICENSE). A game the person makes is their own work; the licence of the kit does not change that.

For the design side (what players do to each other, what happens when somebody leaves) read [GUIDE.md](GUIDE.md) ([中文](GUIDE.zh-TW.md)) before you write code, and tell the person which of its questions have weak answers.

## 1. Decide what you are building (one question at a time)

```
Do players take turns, or all choose and then reveal together? ──yes──►  TURNS     (examples/turns/)
        │ no
        ▼
Is it an action game where everybody moves at the same time? ──yes──►  REALTIME  (examples/realtime/)
        │ no, and an existing game has its own messages
        ▼
CUSTOM  (only if the two above do not fit; read the end of the kit header, then ask the person first)
```

Ask the person which one only if their idea does not make it obvious. A room holds 2 to 8 people. If the person wants a game for one player, this kit is not needed: a plain web page is enough.

## 2. Read these files, and only these

| You are building | Read, in this order |
|---|---|
| TURNS | `irisgo-room.js` up to line 107 (see below), `examples/turns/game/rules.js`, `examples/turns/game/index.html`, `examples/turns/listing/listing.json`, `examples/turns/CREDITS.md`, `RULES.md` |
| REALTIME | `irisgo-room.js` up to line 107 (see below), `examples/realtime/game/index.html`, `examples/realtime/listing/listing.json`, `examples/realtime/CREDITS.md`, `RULES.md` |
| CUSTOM | `irisgo-room.js` up to line 107 (see below), `examples/custom/game/index.html` (a small game with its own messages, `onHostLeft` and `api.drawn`), `examples/custom/listing/listing.json`, `examples/custom/CREDITS.md`, `RULES.md` |

**The kit file: stop at the first `*/`, which is line 107.** The comment above it is the whole API. Everything after line 107 is the kit's own machinery: do not read it and do not search it (no grep for names; if something is missing from the comment, that is a gap to tell the person about, not something to dig out of the code).

Do NOT read or edit `tools/` and `node_modules/`. They are the checker's own machinery. Every option of the two commands you use is in section 4, and `npm run play -- --help` and `npm run check -- --help` print it again.

## 3. How to build it

Put the game in a folder of its own inside this one, for example `my-game/` (or a better short name), with `game/`, `listing/` and `CREDITS.md`. Every command below uses that folder.

1. Copy the closest example into it (TURNS shown):
   `mkdir my-game && cp -R examples/turns/game examples/turns/listing examples/turns/CREDITS.md my-game/ && rm -f my-game/game/build.js`
2. Copy `irisgo-room.js` to `my-game/game/irisgo-room.js` **unchanged**. It is the only file that touches the network. The checker compares its hash with `versions.json`; an edited copy is rejected.
3. Replace the example game with the person's game. Keep the example's structure.
4. Write `listing/listing.json` (the checker reads it). `id` is lowercase letters, digits and `-`, 3 to 32 characters; `version` is `1.0.0`. For multiplayer add `"network":"friends"`, `"players":{"min":1,"max":4}` and `"multiplayer":{"kind":"turns","kit":"1.0.1"}` (kind `turns`, `realtime` or `custom`). `IrisGoRoom.start` must say the same id, **version**, kind, minPlayers and maxPlayers. A guest whose game version differs from the host's is refused, so raise `version` in both places when the game changes. Max is 2 to 8. **Min is 1** when one person can play it alone (against computer seats in `turns`, alone in `realtime`); that is recommended, because then anybody can try the game without finding friends. Use **min 2** when a lone player has nothing to do. `name`, `tagline` (one line, 80 characters) and `description` need Chinese (`zh-TW`) and English (`en`).
5. Pictures: `icon.png` 512x512; `cover.png` and **1 to 3** `shot-N.png` at 1280x720 (16:9), each under 256 KB, real screenshots of different moments, each with its own `alt` text in zh-TW and en. Make them with the command in section 4 (`--shots out --size 1280x720 --at 5,40,over`): it writes the lobby and each moment in both languages while the players move by themselves; pick different ones, copy them to `listing/`, and write the alt text for what you see.
6. `CREDITS.md`: one line for every file or library, with who made it, where it is from and the licence. Example:
   ```
   - game/index.html, game/rules.js: own work (written with an AI tool)
   - game/irisgo-room.js: the IrisGo multiplayer kit 1.0.1, copied unchanged, Irixion Corp., MIT
   - listing/*.png: own work (screenshots and a drawn icon)
   ```
   Anything from somebody else (an image, a sound, a font, a library) gets its source and its licence, and only MIT, BSD, Apache-2.0, ISC, CC0 is allowed.

- The game folder holds only `game/`, `listing/`, `CREDITS.md` and, if you want, `test/`. Notes, pictures for yourself and `out/` go somewhere else: the checker stops on anything else (`E_LAYOUT_EXTRA`).
- `listing.json` needs `madeBy`: the name of the person who made the game, as they want it shown. The examples say `YOUR NAME HERE`; the checker stops while that text is still there. Do not use the name of the examples' authors.
- Do not copy the example's `game/build.js`: `node tools/build-number.mjs` writes your own (a copied one carries the example's day count, so your first number is 02, not 01).
- A turns game: the test players choose at once, so no picture shows the screen where somebody is still choosing. Add `--lag 1500` to the picture command (every message takes 1.5 s; the choosing screen stays long enough to photograph).
- Three window sizes: 924x695 (the App when it opens) and 960x600 show everything; at 812x495 (a 1080p laptop at 150%) every button of the title, lobby, pause and end screen can be reached without scrolling the whole page, and the game can be played. Look at all three (`--size 924x695`, `--size 960x600`, `--size 812x495`). The kit's own lobby and cards fit them.
- The kit's game-over card shows only the `summary` of your result (no names, no board) and lies over the last move. Leave the person time to see the last move before the game says it is over (for example a few seconds of your own "reveal" step), and put what matters in `summary`.
7. `node tools/build-number.mjs --dir my-game` writes `game/build.js` (the version from `listing.json`, then a build number: the date in Taipei plus two digits counting that day's builds from 01). The examples show it small in a corner of the opening screen; copy that bit of the example's page. Never edit `build.js` by hand and never write a date into the game yourself. Run it again after the last change to `game/`; the check only shows a reminder if it is missing.

- The game-over card has a button "See the final screen" (zh 「看最後的畫面」): it hides the card so the person can look at the board; the game stays over and `api.choose` does nothing. A small "Result" (zh 「結果」) button in the kit's bar brings the card back. Nothing about it is sent to the others, and a new match, leaving or any other card resets it. Do not build your own for this.
- `IrisGoRoom.setLang('zh' | 'en')` (before or after `start`; anything else is ignored) sets this player's language: the kit redraws its lobby, bar and cards at once and `IrisGoRoom.lang` / `IrisGoRoom.t` follow, so call it when your game has a language switch, and draw your own text from `IrisGoRoom.lang`. Only this player's page changes. The order is `setLang`, then `?lang=`, then the system language.

- Opening a room asks the room server at `/v1/rooms?game=<id>`, with the `id` from `IrisGoRoom.start`: that is the only thing added to the request (no version, name or person), and the room server counts rooms per game and day. The lobby's code field takes only a code: a pasted invitation ("Room code: …", 「房間代碼：…」) gives its code, other text shows a hint. The host's lobby has "Copy code" and "Copy invite" (the invite text names the game by its `title` and is written for IrisGo Next and names no platform, version, date or web address).

- Names: somebody who typed no name, and every computer seat, gets a default name that each page shows in its own language (`Player 2` on an English page, `玩家 2` on a Chinese one). Draw names from `api.seats[i].name` (the kit's seat list, in this page's language), not from your state: a name your `create` or `apply` copies into the state on the host stays in the host's language and cannot be translated afterwards. `seats[].name` that `create` receives is in the host's language.
- Text that ships inside the game cannot be changed afterwards, so do not write a platform, a version, a date or a web address into anything a player reads (the game's own screens, `listing.json` texts): say "IrisGo Next" and "Games" and nothing more. The kit's own strings follow the same rule.

Randomness (turns and realtime): never use `Math.random`, `crypto`, or a generator of your own in the rules or the world. Use `rng("name")` from `create()`. Dice everybody sees and cards nobody may see must use different names; that is enough to keep them apart. Within one match `rng("name")` is always the same running generator, and `apply(state, seat, payload, rng)` and `bot(state, seat, rng)` get it too, so a dice game rolls with `rng("dice").int(6)` inside `apply`. The `turns` state is plain JSON (no Date, Map, function, undefined); if `apply` throws, the kit puts the state back. A key tap is never lost in `realtime`: every `true` (or non-zero) value `input()` had, even for 10 ms, reaches `world.update` once.
Exceptions: a line with the comment `cosmetic` (drawing only) is not checked. In a `realtime` game a line with the comment `solo-only` is not checked either, if that generator is used only when the room has one seat; the dry run plays one seed twice in a room and fails with `E_MP_NOT_DETERMINISTIC` (naming the game time and snapshot field) if the results differ. In `turns` games `solo-only` does not help: hidden cards depend on the kit's `rng`. The one exception: a `turns` game with no hidden information at all may say so with `openInformation: true` in `IrisGoRoom.start`, and then a generator marked `solo-only` may stay. The declaration is proved, not believed: in the dry-run matches `view(state, seat)` must be identical for every seat once one top-level key `me` (the viewer's own seat number, nothing else) is removed, otherwise the check fails with `E_MP_OPEN_HIDDEN`; and two dry runs with the same seed and the same choices must give the same state after every step, so the marked generator never runs in a room. Without the declaration the rule above stays.

No network of your own, with one exception: `fetch()` of the game's own files (relative address, GET, no body, also inside a Web Worker). Large pictures should be decoded off the main thread this way:
```js
// worker file imgworker.js
onmessage = (e) => fetch(e.data).then((r) => r.blob()).then(createImageBitmap)
  .then((bmp) => postMessage({ bmp }, [bmp])).catch(() => postMessage({ fail: 1 }));
// main page: transfer the bitmap; fall back to <img> when the worker or fetch fails (a file:// page cannot start the worker, and must not call fetch)
function viaImg(src) { const im = new Image(); im.onload = () => { pic = im; }; im.src = src; }
try {
  const w = new Worker("imgworker.js");
  w.onmessage = (e) => (e.data.bmp ? (pic = e.data.bmp) : viaImg("img.png"));
  w.onerror = () => viaImg("img.png"); w.postMessage("img.png");
} catch { viaImg("img.png"); }   // draw `pic` with ctx.drawImage once it is set
```
A `fetch` to an address with a scheme (`https:`), starting with `/` or `//`, or built at run time outside the game's folder, any POST, and every other network function stay rejected (`E_MP_NET_OTHER`).

Custom games (`kind: "custom"`, only when neither `turns` nor `realtime` fits; the kit gives lobby, seats, pause and clock, you send your own small messages):
- `mount` (an element you create) needs a height, or the game area is 0 px high and you see only the bar. Example: `#game { position: fixed; inset: 0; }` (the kit's own bar is drawn over it).
- The kit's bar is 40 px high; its cards (waiting, reconnecting, room ended, game error) sit at `z-index: 50`: keep your own layers below that.
- The kit's pause key is `P`: do not use it for the game (in a room the kit pauses on it).
- `setup` runs again on the same page after Leave, for a new match in the same room, and when a guest comes back after a lost connection. In the last case the host kept that player's state, so ask the host for it instead of starting from zero. If the game cannot be rebuilt cheaply, reload the page on the second `setup`.
- When the host presses Leave or closes the page, guests see "The host left, so the room has ended." at once (a crash or a lost connection takes about 60 s). To let the guests play on instead, give `onHostLeft(reason, api)` to `IrisGoRoom.start` and return `true`: no card is shown, `tick` keeps running, `api.hostGone` is `true`, `api.send` does nothing and `api.finish(result)` ends the game for that guest. Do not hide the kit's card with CSS and do not poll `status().ended`.
- Send at most about 10 messages a second (use the `key` argument of `api.send` so newer messages replace queued ones); other players should be drawn about 150 to 300 ms behind what the host has, and your own player at once.
- For the stand-still counts of `play --measure` and `--holes`, call `api.drawn(seat, x, y)` each time you draw another player (x and y are the position you drew; the call does nothing otherwise). Without it the tools say that they cannot count.

Heavy 3D games: the check uses the graphics card when the computer has one (it prints which it used) and falls back to software drawing otherwise. If a computer has no card, the check takes longer (up to about 10 minutes) and a click that times out is reported as `E_MP_TOO_SLOW`, which is the computer, not the game.

## 4. Commands (run them yourself; do not ask the person to)

```
npm ci                                                                            once
npx playwright-core install chromium                                              once, after npm ci
        downloads the test browser (not part of npm ci), about 600 MB on disk
npm run play -- --dir my-game --players 3 --headless --shots out
        3 separate players in a local room, no window; pictures of the lobby and of the game in out/ (look at them)
npm run play -- --dir my-game --players 3 --lag 150 --jitter 40 --headless --shots out
        the same with a slow network
npm run play -- --dir my-game --players 2 --lag 150 --headless --measure
        realtime: presses a real key and prints the ms until the player's own object moves (see section 6)
npm run check -- --dir my-game     the automatic checks (about a minute plus the length of one match; it prints a progress line every 15 s)
```

Only for the person to try it by eye (it opens 3 windows on their computer and waits until they press Ctrl+C):
`npm run play -- --dir my-game --players 3 --lag 150 --jitter 40`

Every option of `npm run play`:

| Option | Meaning |
|---|---|
| `--dir <folder>` | the game's folder; required |
| `--players N` | 1 to 8 separate players in one local room (default 2) |
| `--headless` | no window. **Without `--shots` or `--measure` a headless run waits until it is stopped (Ctrl+C)**, so always add one of them |
| `--lag N`, `--jitter N` | milliseconds each way, and random extra milliseconds (default 0) |
| `--holes [guest\|host]` | a Wi-Fi that pauses 170 ms every 520 ms on player 2 (or the host), like a busy radio; with `--measure`, realtime games and custom games that call `api.drawn` print how often the other players stood still per 10 s |
| `--lang zh\|en` | the language the players see; `--shots` takes both unless you give one |
| `--size WxH` | window size of every player (default 960x600; look at 924x695, 960x600 and 812x495; use 1280x720 for listing pictures) |
| `--shots <dir>` | pictures, then stop: `<lang>-lobby.png`, then `<lang>-<moment>.png` for each moment in `--at`, player 1's view (`--each`: every player's view, `-p2`, `-p3`). The players move by themselves with the game's `testInput` (realtime) or `bot`/`legal` (turns) |
| `--at 5,40,90,over` | the moments for `--shots`: seconds after the start, or `over` = when the game has ended (default: `--wait`) |
| `--wait N` | seconds before the one picture when `--at` is not given (default 6) |
| `--measure` | with `--lag 150`: press a real key and print the ms until the player's own object moves on their own page |
| `--browser chromium\|webkit`, `--port N` | engine (default chromium); relay port (default: first free one from 8900 to 8939) |
| `--help` | this table |

`npm run check` has `--dir`, `--no-browser` (quick, not a full check), `--json` and `--help`. If a command fails, read the line starting with `[E_...]`: it says what is wrong and how to fix it. A game that throws in `draw`, `view` or `world.update` ends the room with "The game has an error" for everybody: `play` and `check` print the message and the file and line (`index.html:35`) of it. Fix, run again.

## 5. Hard lines

These are IrisGo's rules. A game that wants to be listed in IrisGo later must follow them, so build to them from the start:

- No chips, bets or casino tables. No poker, blackjack, roulette, slot machines or betting of any kind, with or without money.
- Nothing in the game can be bought with money. No payments, ads, tracking, accounts.
- Scores, items and progress are never tied to credits or any prize, and the text must not suggest it.
- No chat or free text between players. Names are at most 12 characters, shown only inside the room. No profiles, no avatars, nothing about a player visible outside the room, no rankings or achievements across rooms.
- No network code of your own (except `fetch()` of the game's own files, see section 3), no outside URLs, no secrets in any file.
- Do not copy an existing game's name, art, music or characters (the kind of game is free to copy).

## 6. What "done" means

All of these, and you can show the output:

- [ ] `npm run check -- --dir my-game` printed "通過" (passed), with no `✗` line.
- [ ] You played it with 3 separate players using `npm run play -- ... --headless --shots out` and looked at every picture (lobby, 5 s, over; both languages). Something sensible is on screen for each player (`--each` shows every player).
- [ ] Realtime: `npm run play -- --dir my-game --players 2 --lag 150 --headless --measure` prints a time under 100 ms and no WARNING (the player's own movement does not wait for the host). Turn-based: this does not apply, but a press must show on screen at once, whatever the lag.
- [ ] The game is fun for about two minutes, in both languages, and the person has tried it.
- [ ] The person has seen the pictures.

Then **stop** and tell the person what you made and where it is. Do not create a branch, do not push, do not publish or send the game anywhere. This folder has no way to hand a game in, and you must not promise one.

## 7. Things that are true today (tell the person if it matters to their game)

- `npm run play` starts a test room server on this computer, listening on `127.0.0.1` only, in the ports 8900 to 8939. Only this computer can reach it. It is for testing and is not made for the internet or for a home network, and there is no switch to open it. Players on other computers cannot join a room made this way.
- The room server that real players use only accepts games that run inside IrisGo. Everybody in a room needs the same game and the same version.
- Nobody can join from a phone browser in this version.
- The person who opens a room is the host and their game window runs the game. On a Mac, if their window is covered by other windows for a few minutes, the system freezes it and the room stands still until it is visible again. Everybody else sees "waiting for the host to come back".
- If the host leaves, the room ends for everybody (a custom game may let the others play on).
- Somebody who left (closed the window, lost the connection) gets their seat back by entering the code with the same name (trimmed, case ignored), also in a private window. A name is never enough while that seat is connected, and never for the host's seat. The host can remove a person with the x on their chip; that name cannot come back into the room.
- When the room server has no more rooms to give for the day, the lobby says when they open again, and a game with `min` 1 can still be played alone.

Do not guess about licences: the kit is MIT, and the person's own game is theirs.
