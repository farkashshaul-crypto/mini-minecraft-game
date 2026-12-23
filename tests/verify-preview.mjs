import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const PREVIEW_URL = process.env.PREVIEW_URL || 'http://localhost:4173';
const ROOT = path.resolve(import.meta.dirname, '..');
const SHOTS_DIR = path.join(ROOT, 'qa-shots');
fs.mkdirSync(SHOTS_DIR, { recursive: true });

async function countCanvasColors(frameOrPage) {
  return frameOrPage.evaluate(() => {
    const c = document.querySelector('#scene canvas');
    if (!c || c.width === 0 || c.height === 0) return { colors: 0, w: c?.width || 0, h: c?.height || 0 };
    const t = document.createElement('canvas');
    t.width = 96;
    t.height = 96;
    const ctx = t.getContext('2d');
    ctx.drawImage(c, 0, 0, 96, 96);
    const data = ctx.getImageData(0, 0, 96, 96).data;
    const buckets = new Set();
    for (let i = 0; i < data.length; i += 4) {
      buckets.add(`${data[i] >> 3},${data[i + 1] >> 3},${data[i + 2] >> 3}`);
    }
    return { colors: buckets.size, w: c.width, h: c.height };
  });
}

async function auditNoEnglish(page) {
  return page.evaluate(() => {
    const issues = [];
    const walker = document.createTreeWalker(document.getElementById('ui'), NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const text = (node.nodeValue || '').trim();
      if (!text) continue;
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
      if (!hidden && /[A-Za-z]/.test(text)) {
        issues.push({ id: el.id || el.className, text });
      }
    }
    return issues;
  });
}

(async () => {
  let failed = 0;
  const check = (label, cond, extra) => {
    console.log(`${cond ? '✅' : '❌'} ${label}${extra !== undefined ? ' ' + JSON.stringify(extra) : ''}`);
    if (!cond) failed++;
  };

  // 1. Check HTTP headers for iframe/WebView compatibility
  const headRes = await fetch(PREVIEW_URL, { method: 'GET' });
  const xfo = headRes.headers.get('x-frame-options');
  const csp = headRes.headers.get('content-security-policy');
  const acao = headRes.headers.get('access-control-allow-origin');
  check('Preview HTTP 200', headRes.status === 200, headRes.status);
  check('CORS enabled (*)', acao === '*', acao);
  check('No X-Frame-Options header', !xfo, xfo);
  check('No restrictive frame-ancestors CSP', !csp || !/frame-ancestors/i.test(csp), csp);

  const browser = await chromium.launch({
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--disable-dev-shm-usage',
    ],
  });

  try {
    // 2. Embedded <iframe> host resize stress test: 560x712 -> 0x0 -> 744x1133 -> 1133x712
    {
      const ctx = await browser.newContext({
        viewport: { width: 1200, height: 1200 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      const consoleErrors = [];
      const pageErrors = [];
      const badResponses = [];
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
      page.on('pageerror', (e) => pageErrors.push(String(e)));
      page.on('response', (r) => { if (r.status() >= 400) badResponses.push(`${r.status()} ${r.url()}`); });

      await page.setContent(`
        <!DOCTYPE html>
        <html>
          <body style="margin:0;padding:0;background:#111;overflow:hidden;">
            <iframe id="game-frame" src="${PREVIEW_URL}" style="border:0;width:560px;height:712px;display:block;"></iframe>
          </body>
        </html>
      `);
      const iframeEl = await page.$('#game-frame');
      const frame = await iframeEl.contentFrame();
      await frame.waitForFunction(() => window.__game && window.__game.frames > 10, null, { timeout: 30000 });

      const sizes = [
        [560, 712, 'narrow'],
        [0, 0, 'collapsed'],
        [744, 1133, 'portrait'],
        [1133, 712, 'landscape'],
      ];
      for (const [w, h, label] of sizes) {
        await page.evaluate(([ww, hh]) => {
          const f = document.getElementById('game-frame');
          f.style.width = ww + 'px';
          f.style.height = hh + 'px';
        }, [w, h]);
        await page.waitForTimeout(450);
        if (w > 0 && h > 0) {
          const cInfo = await countCanvasColors(frame);
          check(`iframe resize ${label} (${w}×${h}) renders cleanly`, cInfo.colors > 80 && cInfo.w === w && cInfo.h === h, cInfo);
        } else {
          const survived = await frame.evaluate(() => Boolean(window.__game && !window.__game.contextLost));
          check('iframe collapsed (0×0) survives without losing context', survived);
        }
      }
      await page.screenshot({ path: path.join(SHOTS_DIR, 'preview_iframe_landscape.png') });
      check('iframe test: 0 console errors', consoleErrors.length === 0, consoleErrors);
      check('iframe test: 0 page errors', pageErrors.length === 0, pageErrors);
      check('iframe test: 0 HTTP >=400', badResponses.length === 0, badResponses);
      await ctx.close();
    }

    // 3. Restricted localStorage (SecurityError) fallback test
    {
      const ctx = await browser.newContext({
        viewport: { width: 560, height: 712 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 1,
      });
      await ctx.addInitScript(() => {
        Object.defineProperty(window, 'localStorage', {
          configurable: true,
          get() {
            throw new DOMException('Blocked by embedded WebView', 'SecurityError');
          },
        });
      });
      const page = await ctx.newPage();
      const consoleErrors = [];
      const pageErrors = [];
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
      page.on('pageerror', (e) => pageErrors.push(String(e)));

      await page.goto(PREVIEW_URL, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__game && window.__game.frames > 10, null, { timeout: 30000 });
      const mode = await page.evaluate(() => window.__game.storageMode);
      check('Restricted localStorage falls back cleanly to memory', mode === 'memory', mode);

      // Mine a log and open crafting modal cleanly under memory storage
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
        await page.waitForTimeout(220);
      }
      await page.locator('#btn-craft').tap();
      const logInv = await page.evaluate(() => window.__game.inv.log || 0);
      check('Mining & crafting work with blocked localStorage', logInv >= 1 && (await page.locator('#craft-modal').isVisible()), logInv);
      check('Blocked localStorage: 0 console errors', consoleErrors.length === 0, consoleErrors);
      check('Blocked localStorage: 0 page errors', pageErrors.length === 0, pageErrors);
      await ctx.close();
    }

    // 4. WebGL context lost / restored recovery test
    {
      const ctx = await browser.newContext({
        viewport: { width: 1133, height: 712 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      const consoleErrors = [];
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });

      await page.goto(PREVIEW_URL, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__game && window.__game.frames > 10, null, { timeout: 30000 });

      const lostResult = await page.evaluate(async () => {
        const c = document.querySelector('#scene canvas');
        const gl = c.getContext('webgl2') || c.getContext('webgl');
        const ext = gl && gl.getExtension('WEBGL_lose_context');
        if (!ext) return { supported: false };
        ext.loseContext();
        await new Promise((r) => setTimeout(r, 250));
        const duringLost = window.__game.contextLost;
        ext.restoreContext();
        await new Promise((r) => setTimeout(r, 450));
        const afterRestore = window.__game.contextLost;
        return { supported: true, duringLost, afterRestore };
      });
      check('WebGL lose/restore handled cleanly', !lostResult.supported || (lostResult.duringLost === true && lostResult.afterRestore === false), lostResult);
      const afterColors = await countCanvasColors(page);
      check('WebGL renders real pixels after context restore', afterColors.colors > 80, afterColors);
      check('WebGL lose/restore: 0 console errors', consoleErrors.length === 0, consoleErrors);
      await ctx.close();
    }

    // 5. Full touch & responsive audit across all 3 embedded preview sizes
    for (const [w, h] of [[560, 712], [744, 1133], [1133, 712]]) {
      const ctx = await browser.newContext({
        viewport: { width: w, height: h },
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
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
      page.on('pageerror', (e) => pageErrors.push(String(e)));
      page.on('response', (r) => { if (r.status() >= 400) badResponses.push(`${r.status()} ${r.url()}`); });

      await page.goto(PREVIEW_URL, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__game && window.__game.frames > 12, null, { timeout: 30000 });
      await page.waitForTimeout(250);

      const cInfo = await countCanvasColors(page);
      check(`${w}×${h} real 3D pixels (>80)`, cInfo.colors > 80, cInfo);
      check(`${w}×${h} fallback hidden`, await page.evaluate(() => document.getElementById('fallback').hidden));

      const metrics = await page.evaluate(() => {
        const bar = document.getElementById('bar').getBoundingClientRect();
        const canvasStyle = window.getComputedStyle(document.querySelector('#scene canvas'));
        const bodyStyle = window.getComputedStyle(document.body);
        const btns = [...document.querySelectorAll('#bar button, #btn-mute, #btn-new-world')];
        const tooSmall = [];
        const clipped = [];
        for (const b of btns) {
          const r = b.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (r.width < 47.5 || r.height < 47.5) tooSmall.push(b.id);
          const tx = b.querySelector('.tx');
          if (tx && tx.scrollWidth > tx.clientWidth + 1.5) clipped.push(b.id);
        }
        return {
          worldRatio: +(1 - bar.height / window.innerHeight).toFixed(3),
          canvasTouchAction: canvasStyle.touchAction,
          bodyOverscroll: bodyStyle.overscrollBehavior,
          tooSmall,
          clipped,
        };
      });
      check(`${w}×${h} playable world >= 85%`, metrics.worldRatio >= 0.85, metrics.worldRatio);
      check(`${w}×${h} canvas touch-action: none`, metrics.canvasTouchAction === 'none', metrics.canvasTouchAction);
      check(`${w}×${h} body overscroll locked`, metrics.bodyOverscroll.includes('none'), metrics.bodyOverscroll);
      check(`${w}×${h} all buttons >= 48px & zero clip`, metrics.tooSmall.length === 0 && metrics.clipped.length === 0, metrics);
      check(`${w}×${h} zero English UI text`, (await auditNoEnglish(page)).length === 0);

      // Orbit drag should rotate cleanly without editing blocks
      const sz0 = await page.evaluate(() => __game.world.size);
      const th0 = await page.evaluate(() => __game.view.theta);
      await page.mouse.move(w / 2, h / 3);
      await page.mouse.down();
      await page.mouse.move(w / 2 + 80, h / 3, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(180);
      const rotated = await page.evaluate((t) => Math.abs(__game.view.theta - t) > 0.05, th0);
      const sz1 = await page.evaluate(() => __game.world.size);
      check(`${w}×${h} orbit drag rotates without block edit`, rotated && sz0 === sz1);

      // Reset view + mine log + place dirt + craft modal open/close
      await page.locator('#btn-reset').tap();
      await page.waitForTimeout(450);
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
        await page.waitForTimeout(220);
      }
      check(`${w}×${h} tap mines log`, (await page.evaluate(() => __game.inv.log || 0)) >= 1);

      await page.locator('#hotbar .slot[data-item="log"]').tap();
      const beforePlace = await page.evaluate(() => __game.world.size);
      const grassFace = await page.evaluate(() => {
        const g = window.__game;
        const barTop = document.getElementById('bar').getBoundingClientRect().top;
        for (const [k, cell] of g.world) {
          if (cell.type !== 'grass') continue;
          const [x, y, z] = k.split(',').map(Number);
          const s = g.screenOf(x, y, z, [0, 1, 0]);
          if (s.x < 10 || s.x > window.innerWidth - 10 || s.y < 68 || s.y > barTop - 8) continue;
          const el = document.elementFromPoint(s.x, s.y);
          if (!el || el.tagName !== 'CANVAS') continue;
          const h = g.pickAt(s.x, s.y);
          if (h && h.key === k && h.normal[1] === 1) return s;
        }
        return null;
      });
      if (grassFace) {
        await page.touchscreen.tap(grassFace.x, grassFace.y);
        await page.waitForTimeout(220);
      }
      check(`${w}×${h} tap places block`, (await page.evaluate(() => __game.world.size)) === beforePlace + 1);

      await page.locator('#btn-craft').tap();
      check(`${w}×${h} crafting modal opens`, await page.locator('#craft-modal').isVisible());
      await page.locator('#btn-craft-close').tap();

      await page.screenshot({ path: path.join(SHOTS_DIR, `preview_${w}x${h}.png`) });

      check(`${w}×${h} 0 console errors`, consoleErrors.length === 0, consoleErrors);
      check(`${w}×${h} 0 page errors`, pageErrors.length === 0, pageErrors);
      check(`${w}×${h} 0 HTTP >=400`, badResponses.length === 0, badResponses);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }

  console.log(failed === 0 ? '\nPREVIEW VERIFICATION: ALL PASSED' : `\nPREVIEW VERIFICATION: FAILED (${failed})`);
  process.exit(failed === 0 ? 0 : 1);
})();
