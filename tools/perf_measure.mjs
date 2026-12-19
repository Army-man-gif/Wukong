// Measures real load and render times of the app in headless Chromium (used by tools/perf_report.py).
// Usage: node tools/perf_measure.mjs [runs]   -> prints JSON to stdout.
// Needs Playwright (`npm i -D playwright` or a global install) and Python for the local server.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const runs = +(process.argv[2] || 5);
const port = 8790 + Math.floor(Math.random() * 100);
const py = process.platform === "win32" ? "python" : "python3";
const server = spawn(py, [path.join(root, "tools", "server.py"), String(port)], { stdio: "ignore" });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };

try {
  await sleep(800);
  const browser = await chromium.launch();
  const samples = [];
  for (let i = 0; i < runs; i++) {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await ctx.newPage();
    const t0 = Date.now();
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" });
    await page.waitForSelector("#main > *", { timeout: 15000 });
    const firstView = Date.now() - t0;
    const nav = await page.evaluate(() => {
      const n = performance.getEntriesByType("navigation")[0];
      const res = performance.getEntriesByType("resource");
      return { dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd, requests: res.length + 1,
        transfer: res.reduce((s, r) => s + (r.transferSize || 0), n.transferSize || 0) };
    });
    let t = Date.now();
    await page.click('[data-view="guides"]');
    await page.waitForSelector(".g-card, .g-intro", { timeout: 15000 });
    const guides = Date.now() - t;
    t = Date.now();
    await page.click('[data-g-tab="lore"]');
    await page.waitForSelector(".g-card, .empty", { timeout: 15000 });
    const tabSwitch = Date.now() - t;
    t = Date.now();
    await page.fill(".g-search", "wukong");
    await page.waitForTimeout(130);       // the search box waits 120 ms after typing
    await page.waitForFunction(() => document.querySelector(".g-search").value === "wukong");
    const search = Date.now() - t - 120;
    const heap = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : null));
    samples.push({ ...nav, firstView, guides, tabSwitch, search, heap });
    await ctx.close();
  }
  await browser.close();
  const keys = Object.keys(samples[0]);
  const out = { runs, median: Object.fromEntries(keys.map(k => [k, median(samples.map(s => s[k]).filter(v => v != null))])), samples };
  process.stdout.write(JSON.stringify(out));
} finally {
  server.kill();
}
