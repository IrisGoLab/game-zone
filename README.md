# Game Zone

![A hand of Taiwanese mahjong in progress: four players around a green table, with your own tiles at the bottom](games/taiwan-mahjong/screenshot.png)

Small games to play with friends, and a kit for making your own. Made by the team behind [IrisGo](https://www.irisgo.ai).

[中文說明](README.zh-TW.md)

## Play one now

You need [Node](https://nodejs.org) 22.13 or newer. Nothing else to install.

```
git clone https://github.com/IrisGoLab/game-zone
cd game-zone/games/taiwan-mahjong
node lan.mjs --lan
```

Open the link it prints. Friends on the same Wi-Fi open the same link on a phone or a computer, and the computer plays the empty seats. Use this only on a network you trust.

**Don't read Chinese?** The mahjong table is in Chinese only. This one is in English: a card game where everybody picks in secret and the lowest card nobody else picked wins. Open a new terminal in the folder where you ran `git clone`:

```
cd game-zone/kit
npm ci
npx playwright-core install chromium
npm run play -- --dir examples/turns --players 3 --lang en
```

The third line downloads a browser for testing, about 600 MB on disk. You only need it once. The last line opens three players on your own computer, so you can see how a room works.

| Game | Players | Folder |
|---|---|---|
| Taiwanese 16-tile mahjong (in Chinese) | 1 to 4 | [games/taiwan-mahjong](games/taiwan-mahjong) |

No game here uses money. Scores and items cannot be bought and are not worth anything.

## Make one

[kit/](kit) has a guide to designing a game for friends, a file that handles rooms and connections for you, and small examples that already run. You do not need to know how to code: give the folder to your AI tool and describe your game. Don't use IrisGo Next for this step yet; wait for its next version. Any other AI tool is fine.

Start with the [design guide](kit/GUIDE.md).

## Tell us something

Found a problem, or have an idea? [Send feedback](https://github.com/IrisGoLab/game-zone/issues/new?template=feedback.yml). Feedback is public.

We are not taking games from outside yet. Please do not open a pull request with a game in it.

If this is useful to you, a star helps other people find it.

## Licenses

| Folder | What you can do |
|---|---|
| `kit/` (multiplayer guide and template) | [MIT License](kit/LICENSE). Use it in your own games, including commercial ones. Keep the license notice. |
| `games/` | All rights reserved. You can read the code here, but please don't reuse the code, art, sound or text without our permission. |

Everything else in this repository is all rights reserved unless the file says otherwise.

The IrisGo name and logo are not covered by the MIT License. You can say your game "uses the IrisGo multiplayer template". Please don't use our name or logo as your game's name or icon, or suggest that we made or approved your game.
