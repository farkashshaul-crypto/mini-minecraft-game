import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ARTIFACT_DIR =
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/c59b7eab-c42e-4440-960d-4daaa611117a';
const INLINE_URL = 'file://' + path.join(ARTIFACT_DIR, 'mini_minecraft_inline.html');
const STANDALONE_URL = 'file://' + path.join(ARTIFACT_DIR, 'mini_minecraft_hebrew.html');
const ROOT = path.resolve(import.meta.dirname, '..');
const SHOTS_DIR = path.join(ROOT, 'qa-shots');
fs.mkdirSync(SHOTS_DIR, { recursive: true });

async function countColors(page) {
  return page.evaluate(() => {
    const c = document.querySelector('#scene canvas');
    if (!c || c.width === 0 || c.height === 0) return { colors: 0, w: c?.width || 0, h: c?.height || 0 };
    const t = document.createElement('canvas');
    t.width = 96;
    t.height = 96;
    const ctx = t.getContext('2d');
    ctx.drawImage(c, 0, 0, 96, 96);
    const data = ctx.getImageData(0, 0, 96, 96).data;
    const s = new Set();
    for (let i = 0; i < data.length; i += 4) s.add(`${data[i] >> 3},${data[i + 1] >> 3},${data[i + 2] >> 3}`);
    return { colors: s.size, w: c.width, h: c.height };
  });
}

async function auditEnglish(page) {
  return page.evaluate(() => {
    const out = [];
    const walker = document.createTreeWalker(document.getElementById('ui'), NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const t = (node.nodeValue || '').trim();
      if (!t) continue;
      const el = node.parentElement;
      if (!el || el.closest('[hidden]')) continue;
      let p = el;
      let hidden = false;
      while (p && p !== document.body) {
        const ps = window.getComputedStyle(p);
        if (ps.display === 'none' || ps.visibility === 'hidden' || Number(ps.opacity) === 0) {
          hidden = true;
          break;
        }
        p = p.parentElement;
      }
      if (!hidden && /[A-Za-z]/.test(t)) out.push({ id: el.id || el.className, text: t });
    }
    return out;
  });
}

(async () => {
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  let failed = 0;
  const check = (label, cond, extra) => {
    console.log(`${cond ? '✅' : '❌'} ${label}${extra !== undefined ? ' ' + JSON.stringify(extra) : ''}`);
    if (!cond) failed++;
  };

  try {
    // 1. Inline embed artifact height check + visual + touch test at 1133px and 560px
    for (const [w, expectedH] of [[1133, 600], [560, 440]]) {
      const ctx = await browser.newContext({
        viewport: { width: w, height: 800 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      const consoleErrors = [];
      const pageErrors = [];
      const failedReqs = [];
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
      page.on('pageerror', (e) => pageErrors.push(String(e)));
      page.on('requestfailed', (r) => failedReqs.push(`${r.url()} ${r.failure()?.errorText}`));

      await page.goto(INLINE_URL, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__game && window.__game.frames > 10, null, { timeout: 30000 });
      await page.waitForTimeout(300);

      const heights = await page.evaluate(() => ({
        bodyH: Math.round(document.body.getBoundingClientRect().height),
        appH: Math.round(document.getElementById('app').getBoundingClientRect().height),
      }));
      check(`inline (${w}px) intrinsic height == ${expectedH}`, heights.bodyH === expectedH && heights.appH === expectedH, heights);

      const cInfo = await countColors(page);
      check(`inline (${w}px) real 3D pixels (>80)`, cInfo.colors > 80, cInfo);
      check(`inline (${w}px) zero English`, (await auditEnglish(page)).length === 0);

      const smallBtns = await page.evaluate(() =>
        [...document.querySelectorAll('#bar button, .top-left button')]
          .filter((b) => {
            const r = b.getBoundingClientRect();
            return r.width > 0 && (r.width < 47.5 || r.height < 47.5);
          })
          .map((b) => b.id || b.className),
      );
      check(`inline (${w}px) all buttons >= 48px`, smallBtns.length === 0, smallBtns);

      // Mine log & open craft modal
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
        await page.waitForTimeout(200);
      }
      check(`inline (${w}px) touch mines log`, (await page.evaluate(() => __game.inv.log || 0)) >= 1);

      if (w === 1133) {
        await page.screenshot({ path: path.join(SHOTS_DIR, 'artifact_inline.png'), clip: { x: 0, y: 0, width: 1133, height: 600 } });
      }
      await page.locator('#btn-craft').tap();
      check(`inline (${w}px) crafting modal opens`, await page.locator('#craft-modal').isVisible());
      await page.locator('#btn-craft-close').tap();

      check(`inline (${w}px) 0 console errors`, consoleErrors.length === 0, consoleErrors);
      check(`inline (${w}px) 0 page errors`, pageErrors.length === 0, pageErrors);
      check(`inline (${w}px) 0 failed requests`, failedReqs.length === 0, failedReqs);
      await ctx.close();
    }

    // 2. Standalone artifact check at 1133x712
    {
      const ctx = await browser.newContext({
        viewport: { width: 1133, height: 712 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      const consoleErrors = [];
      const pageErrors = [];
      const failedReqs = [];
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
      page.on('pageerror', (e) => pageErrors.push(String(e)));
      page.on('requestfailed', (r) => failedReqs.push(`${r.url()} ${r.failure()?.errorText}`));

      await page.goto(STANDALONE_URL, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__game && window.__game.frames > 10, null, { timeout: 30000 });
      await page.waitForTimeout(300);

      const cInfo = await countColors(page);
      check('standalone (1133×712) real 3D pixels (>80)', cInfo.colors > 80, cInfo);
      check('standalone (1133×712) zero English', (await auditEnglish(page)).length === 0);
      const smallBtns = await page.evaluate(() =>
        [...document.querySelectorAll('#bar button, .top-left button')]
          .filter((b) => {
            const r = b.getBoundingClientRect();
            return r.width > 0 && (r.width < 47.5 || r.height < 47.5);
          })
          .map((b) => b.id || b.className),
      );
      check('standalone (1133×712) all buttons >= 48px', smallBtns.length === 0, smallBtns);

      await page.locator('#btn-craft').tap();
      check('standalone crafting modal opens', await page.locator('#craft-modal').isVisible());
      await page.locator('#btn-craft-close').tap();
      await page.locator('#btn-fullscreen').tap();
      await page.waitForTimeout(150);

      check('standalone 0 console errors', consoleErrors.length === 0, consoleErrors);
      check('standalone 0 page errors', pageErrors.length === 0, pageErrors);
      check('standalone 0 failed requests', failedReqs.length === 0, failedReqs);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }

  console.log(failed === 0 ? '\nARTIFACT VERIFICATION: ALL PASSED' : `\nARTIFACT VERIFICATION: FAILED (${failed})`);
  process.exit(failed === 0 ? 0 : 1);
})();
