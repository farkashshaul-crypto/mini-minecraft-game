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
      deviceScaleFactor: 2,
      userAgent:
        'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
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

    const status = await page.evaluate(() => ({
      backend: window.__game.backend,
      gpu: window.__game.gpuConfig,
      allGreen: window.__mmDiag?.allGreen(),
      greenCount: window.__mmDiag?.greenCount(),
      sample: window.__game.sampleColors(),
      questStep: document.getElementById('quest-step')?.textContent,
    }));
    check(
      'Live site pure WebGL + DPR 2 + 2048 shadows + 4 green lamps + rich colors',
      status.backend === 'webgl' &&
        status.gpu.pixelRatio === 2 &&
        status.gpu.shadows === true &&
        status.gpu.shadowMapSize[0] === 2048 &&
        status.allGreen === true &&
        status.sample.colors > 80,
      status,
    );

    await page.screenshot({ path: path.join(SHOTS_DIR, 'live_github_pages.png') });

    // Empty inventory craft tap must keep modal closed and show guidance
    await page.locator('#btn-craft').tap();
    await page.waitForTimeout(150);
    check('Empty-inventory craft tap stays closed with guidance', await page.evaluate(() => document.getElementById('craft-modal').hidden));

    const logFace = await page.evaluate(() => {
      const g = window.__game;
      const barTop = document.getElementById('bar').getBoundingClientRect().top;
      const topBottom = document.querySelector('.top-hud').getBoundingClientRect().bottom;
      const dirs = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1]];
      for (const [k, cell] of g.world) {
        if (cell.type !== 'log') continue;
        const [x, y, z] = k.split(',').map(Number);
        for (const n of dirs) {
          const s = g.screenOf(x, y, z, n);
          const ix = Math.round(s.x);
          const iy = Math.round(s.y);
          if (ix < 18 || ix > window.innerWidth - 18 || iy < topBottom + 14 || iy > barTop - 16) continue;
          const el = document.elementFromPoint(ix, iy);
          if (!el || el.tagName !== 'CANVAS') continue;
          const h = g.pickAt(ix, iy);
          if (h && h.key === k) return { x: ix, y: iy };
        }
      }
      return null;
    });
    if (logFace) {
      await page.touchscreen.tap(logFace.x, logFace.y);
      await page.waitForTimeout(260);
    }
    const logCount = await page.evaluate(() => window.__game.inv.log || 0);
    check('Tap mines oak log into inventory on live site', logCount >= 1, logCount);

    await page.locator('#btn-craft').tap();
    await page.waitForTimeout(160);
    const cells2 = await page.evaluate(() => document.querySelectorAll('#grid .cell').length);
    check('Live site opens 2×2 crafting modal (4 cells) after mining log', cells2 === 4, cells2);
    await page.locator('#btn-craft-close').tap();

    // Check portrait 2-row keyboard layout on live URL
    await page.setViewportSize({ width: 744, height: 1133 });
    await page.waitForTimeout(300);
    const portRows = await page.evaluate(() => {
      const tops = new Set(
        Array.from(document.querySelectorAll('.keys .key')).map((b) => Math.round(b.getBoundingClientRect().top)),
      );
      return tops.size;
    });
    check('Live site portrait 744×1133 displays 2 rows of action keys', portRows === 2, portRows);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'live_github_pages_portrait.png') });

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
