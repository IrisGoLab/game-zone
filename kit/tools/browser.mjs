// The test browser is not part of `npm ci` (only playwright-core is): a computer that never had one gets "Executable doesn't exist" from Playwright.
// Every tool that starts a browser goes through launchBrowser() here, so that case always ends in the same plain message, with the one command that fixes it.
export const NO_BROWSER = "E_NO_BROWSER";

export function noBrowserMessage(engine = "chromium") {
  const cmd = `npx playwright-core install ${engine}`;
  return [
    `[${NO_BROWSER}] 這台電腦還沒有測試用的瀏覽器，所以這一步沒辦法跑，遊戲也還沒有被檢查（這不是遊戲的問題）。`,
    `請在 kit 資料夾（有 package.json、已經執行過 npm ci 的那個資料夾）裡執行下面這一行，它會下載測試用的瀏覽器（約 600 MB 硬碟空間），完成後再執行剛才的指令：`,
    `    ${cmd}`,
    `如果你不在 kit 資料夾裡，先 cd 進去再執行；在別的資料夾執行，npx 可能會抓到版本不合的新版瀏覽器。`,
    ``,
    `[${NO_BROWSER}] This computer has no test browser yet, so this step could not run, and the game has not been checked yet (nothing is wrong with the game).`,
    `Run this one line in the kit folder (the folder with package.json, after npm ci). It downloads the test browser, about 600 MB on disk. Then run your command again:`,
    `    ${cmd}`,
    `If you are not in the kit folder, cd into it first; run anywhere else, npx may fetch a newer browser that does not match.`,
  ].join("\n");
}

// what Playwright says when the browser it wants is not there (also with PLAYWRIGHT_BROWSERS_PATH pointing at an empty folder)
export const isNoBrowserError = (e) => !!e && (e.code === NO_BROWSER || /Executable doesn't exist|npx playwright install|playwright install/i.test(String(e.message ?? e)));

// pw = the imported playwright-core; engine = "chromium" | "webkit" | "firefox"
export async function launchBrowser(pw, engine, options) {
  try { return await pw[engine].launch(options); }
  catch (e) {
    if (!isNoBrowserError(e)) throw e;
    const err = new Error(noBrowserMessage(engine)); err.code = NO_BROWSER; err.engine = engine;
    throw err;
  }
}

// a cheap look before real work starts (for a tool that must not touch any game when there is no browser)
export async function ensureBrowser(engine = "chromium") {
  const pw = await import("playwright-core");
  const b = await launchBrowser(pw, engine, { headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
  await b.close();
}
