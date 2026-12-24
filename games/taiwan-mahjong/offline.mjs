// Builds dist/mahjong-solo.html: the whole game in one file, for one person and three AI seats.
// The file needs no server and no network; the room that lan.mjs would host runs inside the page.
//
//   node offline.mjs
//
// No bundler: every module is wrapped in a function and its imports become lookups in a
// table, in dependency order. The build stops if a module uses a form it does not understand.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { posix } from "node:path";

const root = new URL("./", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

// Dependency order: a module only imports from the ones above it. The page comes last.
const MODULES = ["engine/tiles.js", "engine/rng.js", "engine/win.js", "engine/tai.js", "engine/game.js", "ai/shanten.js", "ai/defence.js", "ai/player.js", "room.mjs", "client/tiles.js", "client/build.js", "client/app.js"];

function wrap(path, done) {
  let code = read(path);
  code = code.replace(/^import\s*\{([^}]*)\}\s*from\s*"([^"]+)";?[ \t]*$/gm, (_, names, from) => {
    const target = posix.normalize(posix.join(posix.dirname(path), from));
    if (!done.has(target)) throw new Error(`${path} imports ${target} before it is built`);
    if (/\bas\b/.test(names)) throw new Error(`${path}: renamed imports are not handled`);
    return `const {${names}} = M[${JSON.stringify(target)}];`;
  });
  const names = [];
  code = code.replace(/^export\s+((?:async\s+)?function|const)\s+([A-Za-z_$][\w$]*)/gm, (_, kind, name) => {
    names.push(name);
    return `${kind} ${name}`;
  });
  if (/^\s*(import|export)\b/m.test(code)) throw new Error(`${path}: an import or export form the build does not handle`);
  return `M[${JSON.stringify(path)}] = (() => {\n${code}\nreturn { ${names.join(", ")} };\n})();\n`;
}

const done = new Set();
let script = "const M = {};\n";
for (const path of MODULES) {
  if (path === "client/app.js") {
    // The page asks for these two when it loads: a room inside the page, and the rules text.
    script += `
const solo = M["room.mjs"].createStore();
globalThis.MJ_TRANSPORT = async (body) => {
  const request = new Request("http://solo.invalid/room", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const answer = await M["room.mjs"].api(request, solo);
  return { ok: answer.ok, status: answer.status, data: await answer.json() };
};
globalThis.MJ_RULES = ${JSON.stringify(read("docs/rules.md"))};
`;
  }
  script += wrap(path, done);
  done.add(path);
}
// Inside an inline script these two sequences would end or confuse the script block.
script = script.replaceAll("</script", "<\\/script").replaceAll("<!--", "<\\!--");

const css = read("client/style.css");
if (css.includes("</style")) throw new Error("style.css cannot be inlined as it is");
const page = read("client/index.html");
const html = page
  .replace('<link rel="stylesheet" href="style.css">', () => `<style>\n${css}</style>`)
  .replace('<script type="module" src="app.js"></script>', () => `<script type="module">\n${script}</script>`)
  .replace("<title>麻將房間</title>", "<title>麻將房間 · 單機</title>");
if (html.includes('src="app.js"') || html.includes('href="style.css"')) throw new Error("index.html changed: the build no longer finds its script or style tag");

mkdirSync(new URL("dist/", root), { recursive: true });
writeFileSync(new URL("dist/mahjong-solo.html", root), html);
console.log(`dist/mahjong-solo.html  ${(html.length / 1024).toFixed(0)} KB  (open the file in a browser; no server, no network)`);
