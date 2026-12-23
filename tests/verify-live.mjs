import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const LIVE_URL = process.env.LIVE_URL || 'https://farkashshaul-crypto.github.io/mini-minecraft-game/';
const ROOT = path.resolve(import.meta.dirname, '..');
const SHOTS_DIR = path.join(ROOT, 'qa-shots');
fs.mkdirSync(SHOTS_DIR, { recursive: true });

(async () => {
  const browser = await chromium.launch({
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--disable-dev-shm-usage',
    ],
  });
  let failed = 0;
  const check = (label, cond, extra) => {
    console.log(`${cond ? '✅' : '❌'} ${label}${extra !== undefined ? ' ' + JSON.stringify(extra) : ''}`);
    if (!cond) failed++;
  };

  try {
    const ctx = await browser.newContext({
      viewport: { width: 1133, height: 712 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 1,
      userAgent:
        'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
    });
    const page = await ctx.newPage();
    const consoleErrors = [];
    const pageErrors = [];
    const badResponses = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('response', (res) => {
      if (res.status() >= 400) badResponses.push(`${res.status()} ${res.url()}`);
    });

    const res = await page.goto(LIVE_URL, { waitUntil: 'networkidle', timeout: 30000 });
    check('Live URL HTTP 200', Boolean(res && res.status() === 200), res?.status());

    const pwa = await page.evaluate(async () => {
      const m = await fetch('./manifest.webmanifest');
      const ic = await fetch('./icon-192.png');
      return { manifest: m.status, icon: ic.status };
    });
    check('Live manifest & icon-192 HTTP 200', pwa.manifest === 200 && pwa.icon === 200, pwa);

    await page.waitForFunction(() => window.__game && window.__game.frames > 15, null, { timeout: 30000 });
    await page.waitForTimeout(400);

    const colors = await page.evaluate(() => {
      const c = document.querySelector('#scene canvas');
      if (!c) return 0;
      const t = document.createElement('canvas');
      t.width = 96;
      t.height = 96;
      const g = t.getContext('2d');
      g.drawImage(c, 0, 0, 96, 96);
      const d = g.getImageData(0, 0, 96, 96).data;
      const s = new Set();
      for (let i = 0; i < d.length; i += 4) s.add(`${d[i] >> 3},${d[i + 1] >> 3},${d[i + 2] >> 3}`);
      return s.size;
    });
    check('Real 3D pixels rendered (>80 colors)', colors > 80, colors);

    // Screenshot live site
    await page.screenshot({ path: path.join(SHOTS_DIR, 'live_github_pages.png') });

    // Interactive touch checks on live URL
    await page.locator('#btn-craft').tap();
    check('Craft modal opens on live site', await page.locator('#craft-modal').isVisible());
    await page.locator('#btn-craft-close').tap();
    check('Craft modal closes on live site', !(await page.locator('#craft-modal').isVisible()));

    const logFace = await page.evaluate(() => {
      const g = window.__game;
      const barTop = document.getElementById('bar').getBoundingClientRect().top;
      const dirs = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1]];
      for (const [k, cell] of g.world) {
        if (cell.type !== 'log') continue;
        const [x, y, z] = k.split(',').map(Number);
        for (const n of dirs) {
          const s = g.screenOf(x, y, z, n);
          if (s.x < 10 || s.x > window.innerWidth - 10 || s.y < 68 || s.y > barTop - 8) continue;
          const el = document.elementFromPoint(s.x, s.y);
          if (!el || el.tagName !== 'CANVAS') continue;
          const h = g.pickAt(s.x, s.y);
          if (h && h.key === k) return s;
        }
      }
      return null;
    });
    if (logFace) {
      await page.touchscreen.tap(logFace.x, logFace.y);
      await page.waitForTimeout(250);
    }
    const logCount = await page.evaluate(() => __game.inv.log || 0);
    check('Tap mines oak log into inventory on live site', logCount >= 1, logCount);

    check('0 console errors on live site', consoleErrors.length === 0, consoleErrors);
    check('0 page errors on live site', pageErrors.length === 0, pageErrors);
    check('0 HTTP >=400 requests on live site', badResponses.length === 0, badResponses);

    await ctx.close();
  } finally {
    await browser.close();
  }

  console.log(failed === 0 ? '\nLIVE VERIFICATION: ALL PASSED' : `\nLIVE VERIFICATION: FAILED (${failed})`);
  process.exit(failed === 0 ? 0 : 1);
})();
