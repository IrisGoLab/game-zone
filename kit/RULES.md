# Multiplayer rules (what is true today)

One page. If a sentence here is not true when you test it, the sentence is the bug: tell the IrisGo team.

## What you can build
- **turns**: turn-based, or everybody chooses and then all are revealed together. Hidden information is fine (hands, secret choices).
- **realtime**: action games where everybody moves at the same time and nothing is hidden.
- **custom**: only when neither fits. You send your own messages; the lobby, rooms, pause, clock and rate limits are still the kit's.
- 2 to 8 players including the host. A game may also be playable alone (`players.min` 1) or not (`players.min` 2). A room always needs two taken seats (people or computer players) before Start works; `players.min` 1 only adds the "Play alone" button.

## How a room works
- The player who opens a room is the **host**. Their game window runs the game and sends every other player what they may see. Everybody else is a **guest**.
- The invite is a 10-character code (letters and digits). The kit's lobby shows it, copies it, and accepts it typed or pasted in any case, with spaces or dashes.
- Everybody needs IrisGo with **the same game and the same version** installed. Joining from a phone browser is not in this version.
- If the host leaves or closes the window, the room ends for everybody (a `custom` game can let the others play on: `onHostLeft`).
- A guest who drops does not end the match. The others see who left; the guest can come back to the same seat, with the same window or, entering the code with the same name (case ignored), from a new one (a private window forgets everything). A name never takes a seat that is still connected. The host can remove a person; that name cannot come back.
- Somebody who tries to join after the start: in `turns` they take over a computer seat if there is one; otherwise they see that the game has already started.

- When a match is over, the game-over card has "See the final screen" (zh 「看最後的畫面」): it hides the card, a small "Result" (zh 「結果」) button in the bar shows it again. It is only on that player's page.
- The game can set a player's language with `IrisGoRoom.setLang('zh' | 'en')`; the kit's screens follow at once.

## Time
- The kit's clock (20 to 60 ticks a second, default 30) moves the shared world. `requestAnimationFrame` is for drawing only. Never move the world from it: a hidden window stops it.
- `realtime`: when the host's window is hidden, the room pauses for everybody and says why. `turns` goes on.
- Losing focus pauses nothing. A guest whose window is hidden sends "no input" and is shown as away.
- Pause is the whole room's (key P): everybody sees who paused. A game must not have its own pause inside a room.
- **Not yet measured in the real app:** exactly when a hidden or covered IrisGo game window is slowed or frozen on Mac and on Windows. On a Mac a window covered for about four minutes is frozen by the system; the room then stands still and guests see "waiting for the host to come back". Do not design for more than that.

## Messages
- A guest may send 20 messages a second; the kit keeps each guest under 18. The host may send 200 a second. One message is at most 64 KiB; keep a snapshot or view under 8 KiB.
- The game never touches the network itself. All of it is `irisgo-room.js`, unchanged. The checker rejects an edited copy, `WebSocket`, `XMLHttpRequest` and the like. One exception: `fetch()` of the game's own files (a relative address, GET, no body; in a Web Worker too), for example to decode large pictures; a `fetch` to anything outside the game's folder is rejected, including an address built while the game runs.

## Randomness and secrets
- The kit gives `create()` a seed (never shown to anyone) and `rng(name)`: SHA-256 based, one independent stream per name. Use it for everything random in the rules and the world. `Math.random` and your own generators are rejected. Two exceptions: a line marked `cosmetic` (drawing only), and in a `realtime` game a line marked `solo-only`, a generator that is used only when there is a single seat. The checker plays one seed twice with the same inputs in a room and fails with `E_MP_NOT_DETERMINISTIC` if the snapshots differ; for `turns`, `solo-only` does not count (hidden cards depend on the kit's `rng`).
- Within one match `rng(name)` always returns the same running generator; `apply(state, seat, payload, rng)` and `bot(state, seat, rng)` receive it too, so dice are rolled with `rng("dice").int(6)` inside `apply`.
- The `turns` state is plain JSON (no Date, Map, function, undefined, NaN); the checker tests it. If `apply` throws, the kit puts the state back as it was.
- Dice everybody sees and cards nobody may see must use different names.
- A short key press is never lost in `realtime`: every `true` (or non-zero) value of a top-level field of `input()` reaches `world.update` once, even if it was over between two messages.
- `IrisGoRoom.start` has `version`, the same text as `version` in `listing.json`; a guest whose version differs is refused.
- `view(state, seat)` returns only what that seat may know. The checker proves it: `scramble(state, seat)` replaces everything the seat must not know, and the view must stay the same at every step of many random games.

## People
- No chat or free text. Four fixed emotes are built in.
- Names: a player who types none, and a computer seat, get a default name (Player 2 / 玩家 2, CPU / 電腦) that every page shows in its own language. Typed names: at most 12 characters, control characters and `<` `>` removed, shown only inside the room, never stored.
- No avatars, profiles, rankings or achievements across rooms. Nothing about a player is visible outside the room.

## Hard lines
- No games with chips, bets or casino tables.
- Nothing can be bought with money; scores, items and progress are never tied to credits or any prize.

## Kit versions (one line per change)
- **1.0.1**: a realtime room runs at the speed of the clock however slowly the host's computer draws (1.0.0 ran up to 1.6 times too fast at 24 to 30 pictures a second); the world and every player's own unit walk the same number of steps, at most 3 at once, and after a pause or a sleep nothing is caught up in a rush. At 60 steps a second a healthy room now runs at 60, not at 58.8.
- **1.0.1**: `own.update` can run 0 to 3 times between two calls of `input()` (1.0.0: always once), always with the same `dt`; move by `dt`, as before, and nothing changes for the game.
- **1.0.1**: a guest who comes back while the room is paused sees the pause; a key pressed during a pause is not played after it.
- **1.0.1**: after the host's connection dropped and came back, the host checks every seat that showed as online within 3 seconds; a guest who left meanwhile can come back with the same code and name and gets the same seat, a guest who stayed notices nothing.
- **1.0.1**: what the host did while its connection was down (a move, the end, a pause, a new match) reaches every guest when it is back. Your page is built once per connection: a guest who stayed connected gets no second `setup` in the same match, and exactly one for a new match. A custom game's own messages from that time are lost; `onPeer(seat, 'back')` is called for every guest who is still there, so send the state again there, as after any other return. A guest who comes back after the end sees the end.
- **1.0.1**: when the connections of the host and of a guest drop together and the guest is back first, the guest gets its seat as soon as the host is back (1.0.0: it stayed shut out without a word).
- **1.0.1**: when a player comes back and the new connection hangs (it neither opens nor fails), the kit gives it up after 8 seconds and tries again. 1.0.0 waited until the browser gave up, and the match stood still.
- **1.0.1**: a guest whose network died while the room still counts them as online can come back with the same code and name; it takes about five seconds, because the old connection is asked first. A person who is really online keeps the seat.
- **1.0.1**: while nothing is heard from the host, a guest's messages wait instead of piling up in the network (1.0.0: after about 20 silent seconds the pile could get the guest disconnected for sending too fast). Choices and taps arrive once, of `input()` and of custom messages with a key only the newest goes out; custom messages without a key all go out, in order, 17 a second, and beyond 400 waiting the oldest are dropped. Give every message that only reports a state a key.
- **1.0.1**: what a player did in one match (a choice, a tap, a custom message, a request to pause) and could not send never counts in the next one. In 1.0.0 it could land there when the line was silent while the host started a new match.
- **1.0.1**: a player whom the host removes while the host's own connection is down is told as soon as it is back.
- **1.0.1**: a short tap that was still waiting to be sent when the next input replaced it is no longer lost.
- **1.0.1**: `setup` was described as "once". It runs again on the same page after Leave, for a new match in the same room, and when a guest comes back after a lost connection; in the last case the host kept that player's state.
- **1.0.1**: once a room has closed (the host left, the room ended) the guest no longer calls the game's own `tick` and `draw`, so a game that cleared its state at that moment is never asked to draw it; late messages that reach a closed room do nothing.
- **1.0.1**: a guest who is already in a room is no longer sent back to the start screen with "no host" when the host disappears while the guest is still sending; it goes the normal way (the end card, `onHostLeft`, or the 70 second wait for the host). In 1.0.0 this happened mostly on slow connections: the host left, the guest sent one more message, and the room vanished without the end card and without `onHostLeft`.
- **1.0.1**: not changed on purpose: when the host's window is closed without its goodbye message, a guest still waits up to 70 seconds for the host to come back, because the room server answers the same way to a host who only lost the network. A host who presses Leave says goodbye first and the guest sees the end within a second.
- **1.0.1**: the lobby fits four seats in a 960x600 window (Copy code and Copy invite sit side by side); eight seats are reached by scrolling.
- **1.0.1, tools**: `tools/relay.mjs` turns a guest away while the room has no host, like the hosted room server (404, or with `explain=1` an error `no_such_room` and close 4004); a guest comes back when the host is back.
- **1.0.1, tools**: `tools/mpcheck.mjs` tests the guest's return in a room where the test players keep still, and plays the match to the end in a second room; a match that is already over by then is reported as `E_MP_RECONNECT_NOT_TESTED` ("the match ended too fast to test the return"), never as a pass and never as a connection problem. A game of one round now passes.
- **1.0.1, tools**: `tools/check.mjs` stops while `madeBy` in `listing.json` is still `YOUR NAME HERE`; the examples and the template say that now.
- **1.0.1, example**: `examples/turns/game/package.json` (`"type": "commonjs"`) lets a test `require("./rules.js")`; the public folder has a `.gitignore` (`node_modules/`, `out/`).
- **1.0.0**: the first released kit. A game on 1.0.0 stays on 1.0.0: its file and its sha256 are unchanged. To move a game to 1.0.1: copy the new `irisgo-room.js` over `game/irisgo-room.js`, write `"kit": "1.0.1"` in `listing.json`, raise the game's own `version` in both places (`listing.json` and `IrisGoRoom.start`), run the build-number tool and the checker. Raising `version` is a must whenever the kit file changes: it keeps an old and a new copy of the game out of the same room, where the match would break.

## Not in this version
Room handover when the host leaves, spectators, phone browsers, saved progress, rankings, voice or text chat, matchmaking with strangers.
