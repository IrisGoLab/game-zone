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

## Not in this version
Room handover when the host leaves, spectators, phone browsers, saved progress, rankings, voice or text chat, matchmaking with strangers.
