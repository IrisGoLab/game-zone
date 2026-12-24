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

Go through these with your idea. Two weak answers mean the idea needs work.

1. **Would you notice if a friend were replaced by the computer?** If not, the friend is only watching.
2. **Is there a moment to shout about?** A steal, a rescue, a terrible guess. There is no chat in the kit, so assume people are in the same room or on a call. Give them something to talk about.
3. **Can somebody who falls behind still matter?** If a player is out early, keep the round short or give them something to do.
4. **Can a beginner play next to an expert?** Working together, hidden choices and a bit of luck all help.
5. **What do you do better in round five than in round one?** If the answer is "nothing", people stop after two rounds.
6. **How fast is "one more"?** Aim for a round of 3 to 10 minutes, and the next one a click away.
7. **Does it work with two people?** Often only one friend shows up. Try it with two, and with the maximum.

**Computer players.** They are good for filling empty seats, so nobody has to wait for a full table. Say clearly which seats are the computer. A computer player must see only what a person in that seat would see.

**AI in the game.** Take the AI out and ask if the game is still worth playing. If it isn't, fix the game first.

## 4. People leave. Plan for it

The kit handles the connection. You decide what it means in your game.

| What happens | What the kit does | What you decide |
|---|---|---|
| A guest loses the connection | The match goes on. Everybody sees who left. The guest can come back to the same seat with the same name and code, even after closing the window. | In `turns`, `whenAway`: the computer plays the seat, a default choice is made, or everybody waits |
| Somebody thinks for too long | Uses your time limit | `timeLimit` for how long, `defaultChoice` for what happens. Pick a safe choice, not a losing one |
| A friend arrives late | In `turns` they can take over a computer seat. In `realtime` they are told the match has started | Keep rounds short, so the wait is short |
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

- Close one player's window in the middle of a round. Do the other two know what happened? Can they go on?
- With `--lag 150`, does your own character still move the moment you press the key?
- Do nothing for a whole turn. Is the result fair?
- Play with two, then with the maximum.

## 6. Test it with people

This is the part that tells you whether the game is any good. Neither the checks nor your AI tool can.

1. Find two or three friends who haven't seen it. Don't explain the rules.
2. Watch. Write down where they get stuck, what they say out loud, and when they look away.
3. When the round ends, say nothing. **Does somebody start another one?**
4. Afterwards ask what they were trying to do. Skip "was it fun?", because friends are polite.

If three groups in a row don't start a second round, change what players do. Better pictures won't save it.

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
Then build the smallest version with one round, run it with 3 players, and show me the screenshots.
```

## What you can and cannot do today

- You can build, run and test a multiplayer game on your own computer with the room server in this folder. It is for testing, and only that same computer can reach it.
- Our own room server only accepts games that run inside IrisGo.
- Everybody in a room needs the same game and the same version.
- Games made with this kit cannot be joined from a phone browser yet. The mahjong game in this repository can, because it has its own server.
- We are not taking games from outside yet.
