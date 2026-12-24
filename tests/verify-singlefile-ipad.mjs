import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, webkit } from 'playwright';

const ROOT = path.resolve(import.meta.dirname, '..');
const ARTIFACT_DIR =
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/c59b7eab-c42e-4440-960d-4daaa611117a';
const SINGLE_FILE_PATH = path.join(ROOT, 'mini_minecraft_hebrew.html');
const ARTIFACT_STANDALONE_PATH = path.join(ARTIFACT_DIR, 'mini_minecraft_hebrew.html');
const ARTIFACT_INLINE_PATH = path.join(ARTIFACT_DIR, 'mini_minecraft_inline.html');
const SHOTS_DIR = path.join(ROOT, 'qa-shots');
fs.mkdirSync(SHOTS_DIR, { recursive: true });

function startHttpServer(port = 4179) {
  return new Promise((resolve, reject) => {
    const proc = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let done = false;
    const onOut = (buf) => {
      const s = buf.toString();
      if (!done && (s.includes(String(port)) || s.includes('Local:'))) {
        done = true;
        resolve(proc);
      }
    };
    proc.stdout.on('data', onOut);
    proc.stderr.on('data', onOut);
    proc.on('error', reject);
    setTimeout(() => {
      if (!done) {
        done = true;
        resolve(proc);
      }
    }, 3000);
  });
}

async function findTappableBlock(page, type) {
  return page.evaluate((targetType) => {
    const g = window.__game;
    const barTop = document.getElementById('bar').getBoundingClientRect().top;
    const dirs = [
      [0, 1, 0],
      [1, 0, 0],
      [0, 0, 1],
      [-1, 0, 0],
      [0, 0, -1],
    ];
    const list = [];
    for (const [k, cell] of g.world) {
      if (cell.type !== targetType) continue;
      const [x, y, z] = k.split(',').map(Number);
      list.push({ k, x, y, z });
    }
    list.sort((a, b) => b.y - a.y);
    const offsets = [-3, 0, 3];
    for (const item of list) {
      for (const n of dirs) {
        const s = g.screenOf(item.x, item.y, item.z, n);
        const ix = Math.round(s.x);
        const iy = Math.round(s.y);
        if (ix < 15 || ix > window.innerWidth - 15 || iy < 71 || iy > barTop - 13) continue;
        const el = document.elementFromPoint(ix, iy);
        if (!el || el.tagName !== 'CANVAS') continue;
        const centerHit = g.pickAt(ix, iy);
        if (
          !centerHit ||
          centerHit.key !== item.k ||
          centerHit.normal[0] !== n[0] ||
          centerHit.normal[1] !== n[1] ||
          centerHit.normal[2] !== n[2]
        ) {
          continue;
        }
        let clear = true;
        for (const ox of offsets) {
          for (const oy of offsets) {
            const h = g.pickAt(ix + ox, iy + oy);
            if (!h || h.key !== item.k) {
              clear = false;
              break;
            }
          }
          if (!clear) break;
        }
        if (clear) {
          return { x: ix, y: iy, key: item.k };
        }
      }
    }
    return null;
  }, type);
}

(async () => {
  let failed = 0;
  const check = (label, cond, extra) => {
    console.log(`${cond ? '✅' : '❌'} ${label}${extra !== undefined ? ' ' + JSON.stringify(extra) : ''}`);
    if (!cond) failed++;
  };

  // --- Static Structural Audit of Single-File HTML ---
  for (const [label, filePath] of [
    ['root single-file', SINGLE_FILE_PATH],
    ['artifact standalone', ARTIFACT_STANDALONE_PATH],
    ['artifact inline', ARTIFACT_INLINE_PATH],
  ]) {
    const html = fs.readFileSync(filePath, 'utf8');
    const headPart = html.slice(0, html.toLowerCase().indexOf('</head>'));
    const beforeScript = html.slice(0, html.indexOf('<script>'));
    check(`${label}: 0 type="module"`, !/type\s*=\s*["']module["']/i.test(html));
    check(`${label}: 0 modulepreload`, !html.includes('modulepreload'));
    check(`${label}: 0 <script> in <head>`, !/<script\b/i.test(headPart));
    check(`${label}: <script> right before </body>`, /<\/script>\s*<\/body>/i.test(html));
    check(`${label}: 0 external src/href dependencies`, !/\b(?:src|href)\s*=\s*["'](?!data:|#)[^"']+["']/i.test(beforeScript));
  }

  const FALLBACK_ONLY = process.argv.includes('--fallback-only');
  const serverProc = FALLBACK_ONLY ? null : await startHttpServer(4179);
  const browser = FALLBACK_ONLY
    ? null
    : await chromium.launch({
        args: [
          '--use-gl=angle',
          '--use-angle=swiftshader',
          '--enable-unsafe-swiftshader',
          '--disable-dev-shm-usage',
        ],
      });

  if (!FALLBACK_ONLY) try {
    const targets = [
      { modeName: 'LOCAL_FILE_OFFLINE', url: 'file://' + SINGLE_FILE_PATH, offline: true },
      { modeName: 'HTTP_WEB_SERVER', url: 'http://127.0.0.1:4179/', offline: false },
    ];

    for (const target of targets) {
      for (const [w, h] of [
        [1133, 712],
        [744, 1133],
        [560, 712],
      ]) {
        const ctx = await browser.newContext({
          viewport: { width: w, height: h },
          hasTouch: true,
          isMobile: true,
          deviceScaleFactor: 2, // Real iPad mini Retina DPR = 2 to verify 1.5 cap!
          userAgent:
            'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
        });

        // Sabotage setPointerCapture on purpose to simulate iPadOS Safari/Chrome throwing on multi-touch pointer capture!
        await ctx.addInitScript(() => {
          const orig = Element.prototype.setPointerCapture;
          window.__captureThrows = 0;
          Element.prototype.setPointerCapture = function (id) {
            if (this && this.tagName === 'CANVAS') {
              window.__captureThrows++;
              throw new DOMException('Simulated iPadOS Touch PointerCapture Failure', 'NotFoundError');
            }
            return orig.call(this, id);
          };
        });

        if (target.offline) {
          await ctx.setOffline(true);
        }

        const page = await ctx.newPage();
        const consoleErrors = [];
        const pageErrors = [];
        const failedRequests = [];

        page.on('console', (m) => {
          if (m.type() === 'error') consoleErrors.push(m.text());
        });
        page.on('pageerror', (e) => pageErrors.push(String(e)));
        page.on('requestfailed', (r) => failedRequests.push(`${r.url()} (${r.failure()?.errorText})`));

        const tag = `${target.modeName} ${w}×${h}`;
        await page.goto(target.url, { waitUntil: 'load', timeout: 30000 });
        await page.waitForFunction(() => window.__game && window.__game.frames > 12, null, { timeout: 30000 });
        await page.waitForTimeout(250);

        // DOM script placement & readiness
        const domCheck = await page.evaluate(() => ({
          lastBodyTag: document.body.lastElementChild?.tagName,
          scriptType: document.body.lastElementChild?.getAttribute('type'),
          headScripts: document.head.querySelectorAll('script').length,
          diagHidden: document.getElementById('diag-banner')?.hidden,
          fallbackHidden: document.getElementById('fallback')?.hidden,
        }));
        check(
          `${tag}: classic <script> at end of <body> & clean boot`,
          domCheck.lastBodyTag === 'SCRIPT' &&
            !domCheck.scriptType &&
            domCheck.headScripts === 0 &&
            domCheck.diagHidden === true &&
            domCheck.fallbackHidden === true,
          domCheck,
        );

        // Requirement 3: GPU memory relief checks
        const gpu = await page.evaluate(() => window.__game.gpuConfig);
        check(
          `${tag}: GPU relief (preserveDrawingBuffer=false, shadow=1024x1024, pixelRatio=1.5)`,
          gpu.preserveDrawingBuffer === false &&
            gpu.shadowMapSize[0] === 1024 &&
            gpu.shadowMapSize[1] === 1024 &&
            gpu.pixelRatio === 1.5,
          gpu,
        );

        // Real 3D pixels rendered
        const sample = await page.evaluate(() => window.__game.sampleColors());
        check(`${tag}: real 3D pixels rendered (>80 colors)`, sample.colors > 80, sample);

        // Requirement 2: Simulate 2-finger pinch/swipe (including 0-distance coincident touch!) while setPointerCapture throws!
        await page.evaluate(() => {
          const c = document.querySelector('#scene canvas');
          const fire = (type, id, x, y, primary) => {
            c.dispatchEvent(
              new PointerEvent(type, {
                bubbles: true,
                cancelable: true,
                pointerId: id,
                pointerType: 'touch',
                isPrimary: primary,
                clientX: x,
                clientY: y,
              }),
            );
          };
          // Two fingers start at identical pixel (d=0 edge case) then spread & swipe
          fire('pointerdown', 41, 300, 300, true);
          fire('pointerdown', 42, 300, 300, false);
          fire('pointermove', 41, 260, 290, true);
          fire('pointermove', 42, 350, 310, false);
          fire('pointerup', 42, 350, 310, false);
          fire('pointerup', 41, 260, 290, true);
        });
        await page.waitForTimeout(180);

        // Reset view, wait for smooth camera damping to settle, then verify short tap mines oak log!
        await page.locator('#btn-reset').tap();
        await page.waitForFunction(() => window.__game && window.__game.cameraSettled, null, {
          polling: 250,
          timeout: 25000,
        });
        await page.waitForTimeout(100);

        const logTarget = await findTappableBlock(page, 'log');
        if (logTarget) {
          await page.touchscreen.tap(logTarget.x, logTarget.y);
          await page.waitForTimeout(220);
        }
        const captureThrows = await page.evaluate(() => window.__captureThrows);
        const logCount = await page.evaluate(() => window.__game.inv.log || 0);
        check(
          `${tag}: short tap mines block after throwing pointerCapture & 2-finger pinch`,
          captureThrows >= 3 && logCount >= 1,
          { captureThrows, logCount },
        );

        // Verify short tap places block
        await page.locator('#hotbar .slot[data-item="log"]').tap();
        const sizeBeforePlace = await page.evaluate(() => window.__game.world.size);
        const grassTarget = await findTappableBlock(page, 'grass');
        if (grassTarget) {
          await page.touchscreen.tap(grassTarget.x, grassTarget.y);
          await page.waitForTimeout(220);
        }
        const sizeAfterPlace = await page.evaluate(() => window.__game.world.size);
        check(`${tag}: short tap places block`, sizeAfterPlace === sizeBeforePlace + 1, {
          before: sizeBeforePlace,
          after: sizeAfterPlace,
        });

        // Verify 1-finger drag smoothly orbits without changing block count
        const thBefore = await page.evaluate(() => window.__game.view.theta);
        await page.mouse.move(w / 2, h / 3);
        await page.mouse.down();
        await page.mouse.move(w / 2 + 85, h / 3, { steps: 7 });
        await page.mouse.up();
        await page.waitForTimeout(180);
        const thAfter = await page.evaluate(() => window.__game.view.theta);
        const sizeAfterDrag = await page.evaluate(() => window.__game.world.size);
        check(
          `${tag}: 1-finger drag orbits smoothly without editing blocks`,
          Math.abs(thAfter - thBefore) > 0.05 && sizeAfterDrag === sizeAfterPlace,
        );

        if (w === 1133) {
          await page.screenshot({ path: path.join(SHOTS_DIR, `singlefile_${target.modeName}_1133x712.png`) });
        }

        check(`${tag}: 0 console errors`, consoleErrors.length === 0, consoleErrors);
        check(`${tag}: 0 page errors`, pageErrors.length === 0, pageErrors);
        check(`${tag}: 0 failed network requests`, failedRequests.length === 0, failedRequests);

        await ctx.close();
      }
    }

    // --- Partial WebGL restriction: WebGL2 & high-performance blocked, bare WebGL1 allowed ---
    {
      const ctx = await browser.newContext({
        viewport: { width: 744, height: 1133 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 2,
      });
      await ctx.addInitScript(() => {
        const orig = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, attrs) {
          if (type === 'webgl2') return null;
          if (attrs && attrs.powerPreference === 'high-performance') return null;
          return orig.call(this, type, attrs);
        };
      });
      const page = await ctx.newPage();
      const errs = [];
      page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
      page.on('pageerror', (e) => errs.push(String(e)));
      await page.goto('file://' + SINGLE_FILE_PATH, { waitUntil: 'load', timeout: 30000 });
      await page.waitForFunction(() => window.__game && window.__game.frames > 6, null, { polling: 250, timeout: 30000 });
      const st = await page.evaluate(() => ({
        backend: window.__game.backend,
        diagHidden: document.getElementById('diag-banner')?.hidden,
        fallbackHidden: document.getElementById('fallback')?.hidden,
        sample: window.__game.sampleColors(),
      }));
      check(
        'Partial WebGL restriction (no WebGL2 / high-perf) recovers onto WebGL1 cleanly',
        st.backend === 'webgl' && st.diagHidden === true && st.fallbackHidden === true && st.sample.colors > 80 && errs.length === 0,
        { st, errs },
      );
      await ctx.close();
    }

    // --- Requirement 4: Live On-Screen Hebrew Diagnostic Error Bar & ResizeObserver loop filter ---
    {
      const ctx = await browser.newContext({
        viewport: { width: 744, height: 1133 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 2,
      });
      await ctx.setOffline(true);
      const page = await ctx.newPage();
      await page.goto('file://' + SINGLE_FILE_PATH, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__game && window.__game.frames > 10, null, { timeout: 30000 });

      // Benign ResizeObserver loop notification must NOT trigger error bar
      await page.evaluate(() => {
        window.dispatchEvent(
          new ErrorEvent('error', {
            message: 'ResizeObserver loop completed with undelivered notifications.',
          }),
        );
        window.dispatchEvent(
          new ErrorEvent('error', {
            message: 'ResizeObserver loop limit exceeded',
          }),
        );
      });
      await page.waitForTimeout(80);
      const ignoredRo = await page.evaluate(() => document.getElementById('diag-banner').hidden);
      check('Benign ResizeObserver loop notifications stay suppressed', ignoredRo === true);

      // Trigger a synthetic runtime error event and verify top Hebrew diagnostic alert bar
      await page.evaluate(() => {
        window.dispatchEvent(
          new ErrorEvent('error', {
            error: new Error('כשל סימולציה בבדיקת מגע'),
            message: 'כשל סימולציה בבדיקת מגע',
            lineno: 77,
          }),
        );
      });
      await page.waitForTimeout(100);

      const diagState = await page.evaluate(() => {
        const b = document.getElementById('diag-banner');
        const r = document.getElementById('diag-reason');
        const btn = document.getElementById('btn-diag-reload');
        const bRect = b.getBoundingClientRect();
        const btnRect = btn.getBoundingClientRect();
        return {
          visible: !b.hidden && bRect.height > 40,
          topPx: Math.round(bRect.top),
          fullText: b.innerText,
          reasonText: r.textContent,
          reloadBtnText: btn.textContent,
          reloadW: Math.round(btnRect.width),
          reloadH: Math.round(btnRect.height),
        };
      });
      check(
        'Live Hebrew diagnostic bar appears at top of screen with exact error reason & >=48px reload button',
        diagState.visible &&
          diagState.topPx <= 24 &&
          diagState.fullText.includes('שגיאה במשחק') &&
          diagState.reasonText.includes('כשל סימולציה בבדיקת מגע') &&
          diagState.reloadBtnText === 'רענון' &&
          diagState.reloadW >= 48 &&
          diagState.reloadH >= 48,
        diagState,
      );
      await page.screenshot({ path: path.join(SHOTS_DIR, 'singlefile_diag_banner_test.png') });

      // Re-enable navigation for reload tap and verify clean recovery
      await ctx.setOffline(false);
      await Promise.all([
        page.waitForEvent('load', { timeout: 20000 }),
        page.locator('#btn-diag-reload').tap(),
      ]);
      await page.waitForFunction(() => window.__game && window.__game.frames > 6, null, {
        polling: 250,
        timeout: 30000,
      });
      const bannerHiddenAfterReload = await page.evaluate(() => document.getElementById('diag-banner').hidden);
      check('Tapping רענון reloads cleanly and clears error banner', bannerHiddenAfterReload === true);
      await ctx.close();
    }
  } finally {
    await browser?.close();
  }

  // --- Exact photo-1.jpg Reproduction: WebGL Completely Blocked -> Canvas2D 3D Fallback (Chromium + WebKit) ---
  const engines = [
    { name: 'chromium', launcher: chromium, launchOpts: { args: ['--disable-dev-shm-usage'] } },
    {
      name: 'webkit',
      launcher: webkit,
      launchOpts: fs.existsSync('/opt/ms-playwright/webkit-2388/pw_run.sh')
        ? { executablePath: '/opt/ms-playwright/webkit-2388/pw_run.sh' }
        : {},
    },
  ];

  for (const engine of engines) {
    let engBrowser;
    try {
      engBrowser = await engine.launcher.launch(engine.launchOpts);
    } catch (err) {
      check(`Launch ${engine.name} for WebGL-blocked fallback suite`, false, String(err));
      continue;
    }
    try {
      for (const [w, h] of [
        [1133, 712],
        [744, 1133],
        [560, 712],
      ]) {
        const ctx = await engBrowser.newContext({
          viewport: { width: w, height: h },
          hasTouch: true,
          isMobile: true,
          deviceScaleFactor: 2,
          userAgent:
            'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
        });

        // Block ALL WebGL contexts AND throw on setPointerCapture to match photo-1.jpg iPadOS preview
        await ctx.addInitScript(() => {
          const origGetCtx = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (type, attrs) {
            if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') {
              return null;
            }
            return origGetCtx.call(this, type, attrs);
          };
          const origCapture = Element.prototype.setPointerCapture;
          window.__captureThrows = 0;
          Element.prototype.setPointerCapture = function (id) {
            if (this && this.tagName === 'CANVAS') {
              window.__captureThrows++;
              throw new DOMException('Simulated iPadOS Touch PointerCapture Failure', 'NotFoundError');
            }
            return origCapture.call(this, id);
          };
        });

        const page = await ctx.newPage();
        const consoleErrors = [];
        const pageErrors = [];
        page.on('console', (m) => {
          if (m.type() === 'error') consoleErrors.push(m.text());
        });
        page.on('pageerror', (e) => pageErrors.push(String(e)));

        const tag = `WEBGL_BLOCKED_${engine.name.toUpperCase()} ${w}×${h}`;
        await page.goto('file://' + SINGLE_FILE_PATH, { waitUntil: 'load', timeout: 30000 });
        await page.waitForFunction(() => window.__game && window.__game.frames > 6, null, {
          polling: 250,
          timeout: 30000,
        });
        await page.waitForTimeout(250);

        const state = await page.evaluate(() => ({
          backend: window.__game.backend,
          diagHidden: document.getElementById('diag-banner')?.hidden,
          fallbackHidden: document.getElementById('fallback')?.hidden,
          gpu: window.__game.gpuConfig,
          sample: window.__game.sampleColors(),
        }));
        check(
          `${tag}: seamless canvas2d fallback with 0 error banner & >80 rendered colors`,
          state.backend === 'canvas2d' &&
            state.diagHidden === true &&
            state.fallbackHidden === true &&
            state.gpu.pixelRatio === 1.5 &&
            state.gpu.preserveDrawingBuffer === false &&
            state.gpu.shadowMapSize[0] === 1024 &&
            state.sample.colors > 80,
          state,
        );

        await page.screenshot({ path: path.join(SHOTS_DIR, `fallback_canvas2d_${engine.name}_${w}x${h}.png`) });

        // 2-finger pinch + coincident touch
        await page.evaluate(() => {
          const c = document.querySelector('#scene canvas');
          const fire = (type, id, x, y, primary) => {
            c.dispatchEvent(
              new PointerEvent(type, {
                bubbles: true,
                cancelable: true,
                pointerId: id,
                pointerType: 'touch',
                isPrimary: primary,
                clientX: x,
                clientY: y,
              }),
            );
          };
          fire('pointerdown', 51, 260, 260, true);
          fire('pointerdown', 52, 260, 260, false);
          fire('pointermove', 51, 220, 250, true);
          fire('pointermove', 52, 310, 270, false);
          fire('pointerup', 52, 310, 270, false);
          fire('pointerup', 51, 220, 250, true);
        });
        await page.waitForTimeout(160);

        await page.locator('#btn-reset').tap();
        await page.waitForFunction(() => window.__game && window.__game.cameraSettled, null, {
          polling: 250,
          timeout: 25000,
        });

        // Mine oak log
        const logTarget = await findTappableBlock(page, 'log');
        if (logTarget) {
          await page.touchscreen.tap(logTarget.x, logTarget.y);
          await page.waitForTimeout(220);
        }
        const logCount = await page.evaluate(() => window.__game.inv.log || 0);
        check(`${tag}: short tap mines oak log`, logCount >= 1, { logCount, logTarget });

        // Place block
        await page.locator('#hotbar .slot[data-item="log"]').tap();
        const sizeBefore = await page.evaluate(() => window.__game.world.size);
        const grassTarget = await findTappableBlock(page, 'grass');
        if (grassTarget) {
          await page.touchscreen.tap(grassTarget.x, grassTarget.y);
          await page.waitForTimeout(220);
        }
        const sizeAfter = await page.evaluate(() => window.__game.world.size);
        check(`${tag}: short tap places block`, sizeAfter === sizeBefore + 1, { before: sizeBefore, after: sizeAfter });

        // 1-finger orbit drag
        const thBefore = await page.evaluate(() => window.__game.view.theta);
        await page.mouse.move(w / 2, h / 3);
        await page.mouse.down();
        await page.mouse.move(w / 2 + 85, h / 3, { steps: 6 });
        await page.mouse.up();
        await page.waitForTimeout(180);
        const thAfter = await page.evaluate(() => window.__game.view.theta);
        check(`${tag}: 1-finger drag orbits smoothly`, Math.abs(thAfter - thBefore) > 0.05);

        // Layer peel
        await page.locator('#btn-peel').tap();
        await page.waitForTimeout(160);
        const peelOn = await page.evaluate(() => window.__game.peelLevel);
        if (w === 1133 && engine.name === 'chromium') {
          await page.screenshot({ path: path.join(SHOTS_DIR, `fallback_canvas2d_peel_${engine.name}_${w}x${h}.png`) });
        }
        await page.locator('#peel-badge').tap();
        await page.waitForTimeout(120);
        const peelOff = await page.evaluate(() => window.__game.peelLevel);
        check(`${tag}: layer peel toggles on and resets`, peelOn === 1 && peelOff === 0, { peelOn, peelOff });

        // 3x3 Crafting via green Recipe Book (mine 1 extra log first if we placed the first one!)
        if ((await page.evaluate(() => window.__game.inv.log || 0)) < 1) {
          await page.locator('#btn-mine').tap();
          await page.locator('#btn-reset').tap();
          await page.waitForFunction(() => window.__game && window.__game.cameraSettled, null, {
            polling: 250,
            timeout: 25000,
          });
          const logTarget2 = await findTappableBlock(page, 'log');
          if (logTarget2) {
            await page.touchscreen.tap(logTarget2.x, logTarget2.y);
            await page.waitForTimeout(200);
          }
        }
        await page.locator('#btn-craft').tap();
        await page.waitForTimeout(180);
        await page.locator('#book-list .recipe.ready[data-r="planks"]').tap();
        await page.waitForTimeout(180);
        await page.locator('#out').tap();
        await page.waitForTimeout(150);
        const planks = await page.evaluate(() => window.__game.inv.planks || 0);
        check(`${tag}: 3x3 crafting table crafts planks via green Recipe Book`, planks >= 4, { planks });
        await page.locator('#btn-craft-close').tap();

        check(`${tag}: 0 console errors`, consoleErrors.length === 0, consoleErrors);
        check(`${tag}: 0 page errors`, pageErrors.length === 0, pageErrors);

        await ctx.close();
      }
    } finally {
      await engBrowser.close();
    }
  }

  serverProc?.kill('SIGTERM');

  console.log(
    failed === 0
      ? '\nSINGLE-FILE IPAD MINI VERIFICATION: ALL PASSED'
      : `\nSINGLE-FILE IPAD MINI VERIFICATION: FAILED (${failed})`,
  );
  process.exit(failed === 0 ? 0 : 1);
})();
