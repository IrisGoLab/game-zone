# Make a game friends want to play together

[中文](GUIDE.zh-TW.md)

This page is about design: what people do to each other in your game, and what happens when somebody's connection drops. The code side is in [AGENTS.md](AGENTS.md), which your AI tool reads for you.

The advice here comes from making our own small games. Treat it as rules of thumb. It is not measured data.

## 1. Start with one sentence

Finish this before writing any code:

> Each round, players **do what**, and that changes **what for the others**.

- Good: "Everybody secretly picks a card, and the lowest card nobody else picked wins." Your pick can ruin mine.
- Weak: "Everybody collects gems, and we compare scores at the end." Take the others away and nothing changes.

If you can't finish the second half, make a single-player game. Nothing wrong with that.

## 2. Pick a kind

```
Do players need each other?
  no  ──────────────────────────────────────────►  single player, no kit needed
  yes
   │
   ├─ They take turns, or choose secretly and reveal together  ──►  turns
   │
   └─ They all move at the same time                           ──►  realtime
```

| | `turns` | `realtime` |
|---|---|---|
| Good for | cards, boards, guessing, bluffing | dodging, catching, driving, fighting side by side |
| Secrets | yes: each player is sent only what they may see | no: every player's computer has everything |
| Slow connection | hardly matters | matters: test it with delay (section 5) |
| You write | the rules as one plain file, and the drawing | the world, the controls and the drawing |
| Example | [examples/turns](examples/turns) | [examples/realtime](examples/realtime) |

A room holds 2 to 8 people, including the person who opened it. If you are unsure, choose `turns`. It is easier to get right.

There is a third kind, `custom`, for an existing game that already sends its own messages. Do not start there.

## 3. Make the friends matter

Go through these with your idea. Two weak answers mean the idea needs work. Say which ones and what you would change, even if you build it anyway.

1. **Would you notice if a friend were replaced by the computer?** If not, the friend is only watching.
2. **Is there a moment to shout about?** A steal, a rescue, a terrible guess. There is no chat in the kit, so assume people are in the same room or on a call. Give them something to talk about.
3. **Can somebody who falls behind still matter?** If a player is out early, keep the match short or give them something to do.
4. **Can a beginner play next to an expert?** Working together, hidden choices and a bit of luck all help.
5. **What do you do better in round five than in round one?** If the answer is "nothing", people stop after two rounds.
6. **How fast is "one more"?** Aim for a match of 3 to 10 minutes, and the next one a click away.
7. **Does it work with two people?** Often only one friend shows up. Try it with two, and with the maximum.

**Computer players.** They are good for filling empty seats, so nobody has to wait for a full table. Say clearly which seats are the computer. A computer player must see only what a person in that seat would see.

**AI in the game.** Take the AI out and ask if the game is still worth playing. If it isn't, fix the game first.

## 4. People leave. Plan for it

The kit handles the connection. You decide what it means in your game.

| What happens | What the kit does | What you decide |
|---|---|---|
| A guest loses the connection | The match goes on. Everybody sees who left. The guest can come back to the same seat with the same name and code, even after closing the window. | In `turns`, `whenAway`: the computer plays the seat, a default choice is made, or everybody waits |
| Somebody thinks for too long | Uses your time limit | `timeLimit` for how long, `defaultChoice` for what happens. Pick a safe choice, not a losing one |
| A friend arrives late | In `turns` they can take over a computer seat. In `realtime` they are told the match has started | Keep matches short, so the wait is short |
| The host's window is hidden | `realtime` pauses for everybody and says why. `turns` goes on | Nothing |
| The host leaves | The room ends for everybody | Nothing. It cannot be handed to somebody else |

The **host** is whoever opened the room. The game runs in their window. On a Mac, a window covered by other windows for several minutes is frozen by the system. The others see that they are waiting for the host.

Do not write your own pause, lobby, invite screen or reconnect. The kit has them.

## 5. Test it with several players on one computer

You do not need friends for this part. Your AI tool can run these commands.

```
npm ci
npx playwright-core install chromium
npm run play -- --dir <your game> --players 3
npm run play -- --dir <your game> --players 3 --lag 150 --jitter 40
npm run check -- --dir <your game>
```

`npx playwright-core install chromium` downloads the test browser, about 600 MB on disk. You run it once.

The first `play` opens three separate players in one local room. The second does the same over a slow connection. `check` tries what usually breaks: people leaving and coming back, a wrong code, a full room, and hidden information leaking to the wrong player.

Then try these by hand:

- Close one player's window in the middle of a match. Do the other two know what happened? Can they go on?
- With `--lag 150`, does your own character still move the moment you press the key?
- Do nothing for a whole turn. Is the result fair?
- Play with two, then with the maximum.

## 6. Test it with people

This is the part that tells you whether the game is any good. Neither the checks nor your AI tool can.

1. Find two or three friends who haven't seen it. Don't explain the rules.
2. Watch. Write down where they get stuck, what they say out loud, and when they look away.
3. When the match ends, say nothing. **Does somebody start another one?**
4. Afterwards ask what they were trying to do. Skip "was it fun?", because friends are polite.

If three groups in a row don't start a second match, change what players do. Better pictures won't save it.

## 7. What we do not make

These are our own rules for games in IrisGo:

- No chips, bets or casino tables, with or without money.
- Nothing in the game can be bought. Scores and items are never tied to credits or prizes.
- No free text between players. Names stay inside the room.
- No copied names, characters, art or music. The type of game is free to use.

The MIT License lets you use the kit for other things. A game for IrisGo has to follow this list.

## 8. Hand it to your AI tool

Download this repository, open the `kit` folder in your AI tool, and paste the text below. Don't use IrisGo Next for this step yet; wait for its next version. Any other AI tool is fine.

```
Read AGENTS.md in this folder and follow it. Help me make a multiplayer browser game.

My sentence: Each round, players ______, and that changes ______ for the others.
Number of players: ______

Before you write code, read GUIDE.md and tell me which answers in section 3 are weak.
Then build the smallest version that can be played to the end, with five short rounds, run it with 3 players, and show me the screenshots.
```

## What you can and cannot do today

- You can build, run and test a multiplayer game on your own computer with the room server in this folder. It is for testing, and only that same computer can reach it.
- Our own room server only accepts games that run inside IrisGo.
- Everybody in a room needs the same game and the same version.
- Games made with this kit cannot be joined from a phone browser yet. The mahjong game in this repository can, because it has its own server.
- We are not taking games from outside yet.

## What changed in kit 1.0.1

- A realtime room runs at the speed of the clock, however slowly the host's computer draws. In 1.0.0 it ran up to 1.6 times too fast at 24 to 30 pictures a second. The world and every player's own unit now walk the same number of steps (at most 3 at once), and after a pause or a sleep nothing is caught up in a rush. `own.update` can run 0 to 3 times between two calls of `input()`, always with the same `dt`.
- A guest who comes back while the room is paused sees the pause; a key pressed during a pause is not played after it.
- If the host's connection drops and comes back, the host now checks every seat within 3 seconds; a guest who left in the meantime can come back with the same code and name and gets the same seat.
- What the host did while its connection was down (a move, the end, a pause, a new match) reaches every guest when it is back. A guest who stayed connected gets no second `setup` in the same match. In a custom game `onPeer(seat, 'back')` is called for every guest who is still there: send the state again there.
- If the host and a guest lose their connections together, both get back in, whoever returns first. A guest whose own network died can come back with the same code and name even while the room still shows them as online; that takes about five seconds.
- What a player did in one match and could not send (a choice, a tap, a custom message) never counts in the next match.
- When a player comes back and the new connection hangs, the kit gives it up after 8 seconds and tries again.
- While nothing is heard from the host, a guest's messages wait and go out when the host is heard again. Choices and taps arrive once. Of `input()` and of custom messages with a key only the newest is sent. Custom messages without a key are all sent, in order, up to 400; beyond that the oldest are dropped. Give every message that only reports a state a key.
- `setup` can run more than once on the same page: after Leave, for a new match in the same room, and when a guest comes back after a lost connection. In the last case the host kept that player's state, so do not start that player from zero.
- The lobby fits four seats in a 960x600 window: Copy code and Copy invite sit side by side.
- Once a room has closed, the guest no longer calls your game's `tick` and `draw`; late messages that reach a closed room do nothing.
- A guest who is already in a room is no longer sent back to the start screen with "no host" when the host disappears while the guest is still sending.
- Unchanged on purpose: if the host's window is closed without the goodbye message, a guest waits up to 70 seconds for the host to return (the room server cannot tell it from a lost network). A host who presses Leave says goodbye first and the guest sees the end within a second.
- Tools: the test room server turns a guest away while there is no host (like the hosted one); `check` stops while `madeBy` still says `YOUR NAME HERE`; `mpcheck` can test a game of one round (the guest's return is tested in a room where nobody plays yet; if the match is already over, it says so with its own code `E_MP_RECONNECT_NOT_TESTED`).
- A game on kit 1.0.0 keeps working and stays on 1.0.0. To move: copy the new `irisgo-room.js` into your game's `game/` folder, write `"kit": "1.0.1"` in `listing.json`, raise your game's own `version` (in `listing.json` and in `IrisGoRoom.start`), then run the build-number tool and the checker. Always raise `version` when you change the kit file: otherwise players with the old and the new copy can enter the same room, and the match breaks.
