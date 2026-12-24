# Mahjong rooms (Taiwanese 16-tile)

A standalone web game. One person opens a room, friends join from a browser with a link or a
six-letter room code, and empty seats are played by rule-based AI. No accounts, no stakes, no
install: it needs Node 22.13 or newer and nothing else to run.

Rules and house-rule choices: [docs/rules.md](docs/rules.md) (the same text the game shows).

## Run

```
node lan.mjs            # this computer only: http://localhost:8790
node lan.mjs --lan      # also other devices on the same network; prints the links
PORT=8791 node lan.mjs  # another port
node stamp.mjs          # before handing a build over: new datecode in client/build.js (commit it)
node offline.mjs        # builds dist/mahjong-solo.html: one file, you and three AI seats, no server
```

`--lan` listens on every network interface of the computer. It is plain HTTP with no
accounts: use it on a network you trust and never expose the port to the internet as it is.
It prints a warning and the links when it starts. `Ctrl+C` stops the server.

While it runs, the server keeps a seating log in `logs/` (not in git): one line for each
step of getting people seated, with the time, the room code, the seat, the step, "phone" or
"desktop" and the browser family. No names, no addresses. It prints a summary when it stops;
`node lan.mjs --summary logs/<file>.jsonl` prints it again.

## Check

```
node --test        # rules, tai table, state machine, the AI's defence, the claim window, the server
node verify.mjs    # the room API end to end with a fake clock: a whole hand, drop, rejoin
node sim.mjs 500   # 500 hands played by four AI seats, with statistics
node ai/calibrate.mjs 400   # measures the tables the AI seats use (who looks ready, chance to win)
```

These three need no packages. The browser tests use Playwright (Apache-2.0), a development
dependency only:

```
npm install
npx playwright install chromium-headless-shell
node e2e/play.mjs      # three headless browsers and one AI seat: invite, a whole hand, drop, rejoin
node e2e/android.mjs   # one more player from an Android emulator's Chrome (see the file's header)
node e2e/solo.mjs      # builds the single file and plays two hands from disk with the network off
node e2e/seating.mjs   # the seating log: link copied, phone joins, tab closed, back, Ctrl+C
node e2e/clock.mjs     # time limit and sounds: screenshots, the pre-1.1 page, a recording (needs ffmpeg)
node e2e/version.mjs   # the version label: shown before a hand in all three ways of serving, not during
node e2e/layout.mjs    # the most crowded tables at 960x600 and 1440x900: all on screen, nothing overlapping
```

They start their own server on 127.0.0.1 and stop it when they finish; `solo.mjs` uses no
server at all.

## Layout

```
engine/   tiles, the OS-random shuffle (rng.js also has the seeded numbers the AI uses), win check, tai count, the hand's state machine
ai/       shanten and useful tiles, reading the table for danger, the rule-based player, the hint's wording
room.mjs  rooms: one api(request, store) function on web-standard Request/Response
lan.mjs   the local server: the page, the rules and /room on one port
offline.mjs  builds the single-file solo game (the same room code, running inside the page)
client/   the page (plain JS modules, own SVG tiles)
verify.mjs, sim.mjs, test/, e2e/   checks
docs/     rules, hand-worked tai cases
```

How it fits together:

```
 browser (client/app.js)                    Node (lan.mjs)
 ┌───────────────────────┐   POST /room    ┌──────────────────────────────┐
 │ poll every ~0.7 s     │ ──────────────▶ │ room.mjs  api(request, store) │
 │ create/join/sync/act  │ ◀────────────── │  seats, tokens, presence      │
 │ token in localStorage │   your view     │  AI seats move when asked     │
 └───────────────────────┘   only          │            │                  │
                                           │      engine/game.js           │
                                           │      engine/tai.js  ai/       │
                                           └──────────────────────────────┘
```

- The server holds the whole hand; each browser gets only its own tiles and what is face up.
- There are no timers on the server. AI seats and takeovers advance when any player's poll
  arrives, so a room with nobody watching does nothing.
- A person always answers a discard before an AI seat does, within their time limit. An AI
  seat then waits a short, varied pause before a chow, pong, kong or win.
- Whoever opened the table sets the time per move (6, 10, 15 or 20 s, `CLOCK` in room.mjs). The room checks it
  when a request arrives: there is still no timer. Two run-outs in a row on one's own turn hand the seat to the
  computer until its player presses 我回來了.
- Sounds are synthesised in the page (`soundSamples` in client/tiles.js); there are no audio files.
- A seat belongs to a random token kept in that browser's storage. Closing the tab turns the
  seat over to the AI; opening the same link in the same browser takes it back.
- Every room has a seed, but the wall is not dealt from it: the shuffle takes every position from
  the operating system's random numbers (`__rand32` in the IrisGo app, `crypto` elsewhere). The seed
  drives the AI seats, their pauses and the hints only. Tests replay a known hand by injecting a
  shuffle (`createGame({ shuffle })`, `store.testShuffle`), which is how they pin whole hands that
  were worked out on paper (`docs/tai-cases.md`). No server sets either.

## No stakes

Tai counts are shown as plain numbers that describe a hand. There is no money, credit,
point total, ranking or anything else that carries value, and nothing is kept between hands.
