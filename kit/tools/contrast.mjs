// Contrast of the text that is really on screen: the page is photographed, and for every piece of text the most common colour in its box
// is taken as "what is behind it" and the colour farthest from that as "the text". Nothing is read from CSS, so a card, a sheet, an image
// or a theme the author wrote all count. Used by tests/mp-contrast.mjs and by the multiplayer checks (npm run check).
export const MIN_CONTRAST = 4.5;

export async function makeContrastReader(browser) {
  const ctx = await browser.newContext({ viewport: { width: 200, height: 200 } });
  const ap = await ctx.newPage();
  await ap.setContent("<canvas id=c></canvas>");
  return {
    // scope: a CSS selector; reads every b, p, h1, h2, label, span and button in it that has its own text.
    async measure(page, scope) {
      const boxes = await page.evaluate((sel) => {
        const root = document.querySelector(sel); if (!root) return null;
        const out = [];
        for (const e of root.querySelectorAll("b, p, h1, h2, label, span, button")) {
          const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
          if (!own || !/[\p{L}\p{N}]/u.test(e.textContent)) continue;      // (a picture such as an emoji has colours of its own, no text colour)
          const cs = getComputedStyle(e); if (cs.visibility === "hidden" || cs.display === "none") continue;
          const r = e.getBoundingClientRect();
          const x = Math.max(0, Math.floor(r.x)), y = Math.max(0, Math.floor(r.y)), w = Math.min(innerWidth, Math.ceil(r.right)) - x, h = Math.min(innerHeight, Math.ceil(r.bottom)) - y;
          if (w > 2 && h > 2) out.push({ text: (e.textContent || "").trim().slice(0, 90), x, y, w, h });
        }
        return out;
      }, scope);
      if (!boxes) return null;
      const b64 = (await page.screenshot()).toString("base64");
      return ap.evaluate(async ({ b64, boxes }) => {
        const img = new Image(); img.src = "data:image/png;base64," + b64; await img.decode();
        const c = document.getElementById("c"); c.width = img.width; c.height = img.height;
        const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0);
        const lum = ([r, gg, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(gg) + 0.0722 * f(b); };
        return boxes.map((b) => {
          const d = g.getImageData(b.x, b.y, b.w, b.h).data, seen = new Map();
          for (let i = 0; i < d.length; i += 4) { const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]; seen.set(k, (seen.get(k) || 0) + 1); }
          let bg = 0, n = 0; for (const [k, v] of seen) if (v > n) { n = v; bg = k; }
          const br = bg >> 16, bgc = (bg >> 8) & 255, bb = bg & 255; let far = bg, dist = -1;
          for (const k of seen.keys()) { const dr = (k >> 16) - br, dg = ((k >> 8) & 255) - bgc, db = (k & 255) - bb, dd = dr * dr + dg * dg + db * db; if (dd > dist) { dist = dd; far = k; } }
          const L1 = lum([br, bgc, bb]), L2 = lum([far >> 16, (far >> 8) & 255, far & 255]);
          const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
          return { text: b.text, ratio: Math.round(ratio * 100) / 100, bg: "#" + bg.toString(16).padStart(6, "0"), fg: "#" + far.toString(16).padStart(6, "0") };
        });
      }, { b64, boxes });
    },
    close: () => ctx.close().catch(() => {}),
  };
}
