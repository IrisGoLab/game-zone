# Game Zone

![台灣麻將進行中的畫面：四個人圍著綠色牌桌，自己的手牌在下方](games/taiwan-mahjong/screenshot.png)

可以跟朋友一起玩的小遊戲，還有一套讓你自己做遊戲的範本。由 [IrisGo](https://www.irisgo.ai) 團隊製作。

[English](README.md)

## 現在就玩

需要 [Node](https://nodejs.org) 22.13 以上，其他都不用裝。

```
git clone https://github.com/IrisGoLab/game-zone
cd game-zone/games/taiwan-mahjong
node lan.mjs --lan
```

打開它印出來的網址。同一個 Wi-Fi 的朋友用手機或電腦開同一個網址就能入座，空位由電腦打。請只在你信任的網路上用。

**想先看看範本做得出什麼？** 這是一款暗中選牌的小遊戲：沒有人跟你選一樣時，最小的牌贏。在你剛才執行 `git clone` 的資料夾開一個新的終端機：

```
cd game-zone/kit
npm ci
npx playwright-core install chromium
npm run play -- --dir examples/turns --players 3
```

第三行會下載測試用的瀏覽器，磁碟上約 600 MB，只要跑一次。最後一行會在你的電腦上開三個玩家，讓你看房間怎麼運作。

| 遊戲 | 人數 | 資料夾 |
|---|---|---|
| 台灣十六張麻將 | 1 到 4 人 | [games/taiwan-mahjong](games/taiwan-mahjong) |

這裡的遊戲都不用錢。分數和道具不能買，也不能換成任何東西。

## 自己做一款

[kit/](kit) 裡有三樣東西：怎麼設計一款跟朋友玩的遊戲、一個幫你處理房間和連線的檔案，還有幾個已經能玩的小範例。不會寫程式也可以，把資料夾交給你的 AI 工具，告訴它你想做什麼。這一步先不要用 IrisGo Next 開，下一版再用；其他 AI 工具都可以。

從[設計指南](kit/GUIDE.zh-TW.md)開始看。

## 告訴我們

遇到問題或有想法，請[填意見表單](https://github.com/IrisGoLab/game-zone/issues/new?template=feedback.yml)。填的內容是公開的。

我們還沒開放外部投稿，請不要用 pull request 把遊戲放進來。

覺得有用的話，按一顆星，別人會比較容易找到這裡。

## 授權

| 資料夾 | 你可以怎麼用 |
|---|---|
| `kit/`（多人遊戲指南和範本） | [MIT 授權](kit/LICENSE)。可以用在你自己的遊戲，包括拿來賣的遊戲，請保留授權聲明。 |
| `games/` | 保留所有權利。可以看程式碼，沒有我們同意，請不要拿程式、美術、聲音或文字去用。 |

除非檔案裡另外寫明，這個 repo 的其他內容都保留所有權利。

IrisGo 的名字和標誌不在 MIT 授權裡。你可以說你的遊戲「使用 IrisGo 多人遊戲範本」，但請不要把我們的名字或標誌當成你的遊戲名稱或圖示，也不要讓人以為遊戲是我們做的或我們認可的。
