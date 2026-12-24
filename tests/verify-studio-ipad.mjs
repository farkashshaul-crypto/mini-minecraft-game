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

async function findTappableBlock(page, type, requiredNormal = null) {
  return page.evaluate(
    ({ targetType, reqN }) => {
      const g = window.__game;
      const barTop = document.getElementById('bar').getBoundingClientRect().top;
      const questBottom = document.querySelector('.top-hud').getBoundingClientRect().bottom;
      const dirs = reqN
        ? [reqN]
        : [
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
          if (ix < 18 || ix > window.innerWidth - 18 || iy < questBottom + 14 || iy > barTop - 16) continue;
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
          if (clear) return { x: ix, y: iy, key: item.k, normal: n };
        }
      }
      return null;
    },
    { targetType: type, reqN: requiredNormal },
  );
}

async function waitCameraSettled(page) {
  await page.waitForFunction(() => window.__game && window.__game.cameraSettled, null, {
    polling: 200,
    timeout: 25000,
  });
  await page.waitForTimeout(100);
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

  const serverProc = await startHttpServer(4179);
  const browser = await chromium.launch({
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--disable-dev-shm-usage',
    ],
  });

  try {
    for (const [w, h] of [
      [1133, 712],
      [744, 1133],
      [560, 712],
    ]) {
      const ctx = await browser.newContext({
        viewport: { width: w, height: h },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 2,
        userAgent:
          'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      });

      const page = await ctx.newPage();
      const consoleErrors = [];
      const pageErrors = [];
      const failedRequests = [];

      page.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(m.text());
      });
      page.on('pageerror', (e) => pageErrors.push(String(e)));
      page.on('requestfailed', (r) => failedRequests.push(`${r.url()} (${r.failure()?.errorText})`));

      const tag = `WEBGL ${w}×${h}`;
      await page.goto('http://127.0.0.1:4179/', { waitUntil: 'load', timeout: 30000 });
      await page.waitForFunction(() => window.__game && window.__game.frames >= 6, null, {
        polling: 200,
        timeout: 30000,
      });
      await page.waitForTimeout(220);

      // 1. Pure Live WebGL 3D + full screen height + DPR 2.0 + 2048 shadows + 4 green health lamps
      const core = await page.evaluate(() => {
        const sceneRect = document.getElementById('scene').getBoundingClientRect();
        const canvasRect = document.querySelector('#scene canvas').getBoundingClientRect();
        const d = window.__mmDiag;
        return {
          backend: window.__game.backend,
          gpu: window.__game.gpuConfig,
          diagHidden: document.getElementById('diag-banner').hidden,
          fallbackHidden: document.getElementById('fallback').hidden,
          allGreen: d.allGreen(),
          greenCount: d.greenCount(),
          lamps: [d.lampWebGL(), d.lampCanvas(), d.lampAssets(), d.lampAudioTouch()].map((l) => l.state),
          sceneRect: { top: Math.round(sceneRect.top), h: Math.round(sceneRect.height), w: Math.round(sceneRect.width) },
          canvasRect: { top: Math.round(canvasRect.top), h: Math.round(canvasRect.height), w: Math.round(canvasRect.width) },
          sample: window.__game.sampleColors(),
        };
      });

      check(`${tag}: pure live WebGL (dpr=2, shadows=2048)`, core.backend === 'webgl' && core.gpu.pixelRatio === 2 && core.gpu.shadows === true && core.gpu.shadowMapSize[0] === 2048, core.gpu);
      check(`${tag}: full-bleed viewport canvas (zero dead space)`, core.sceneRect.top === 0 && core.sceneRect.h === h && core.canvasRect.h === h && core.canvasRect.w === w, { scene: core.sceneRect, canvas: core.canvasRect });
      check(`${tag}: all 4 health lamps GREEN`, core.allGreen === true && core.greenCount === 4, { lamps: core.lamps, greenCount: core.greenCount });
      check(`${tag}: rich rendered 3D colors (>80)`, core.sample.colors > 80 && core.sample.lumaSpread > 20, core.sample);

      // 2. Hebrew RTL check (zero Latin letters inside main visible UI buttons/quest-bar)
      const latinHits = await page.evaluate(() => {
        const els = [
          document.getElementById('quest-bar'),
          document.getElementById('bar'),
          document.getElementById('btn-health'),
        ];
        const found = [];
        for (const el of els) {
          const txt = el?.innerText || '';
          const m = txt.match(/[A-Za-z]+/g);
          if (m) found.push(...m);
        }
        return found;
      });
      check(`${tag}: 100% Hebrew visible HUD (0 English strings)`, latinHits.length === 0, latinHits);

      // 3. Action keyboard layout & zero clipping (2 rows of 4 on portrait/narrow!)
      const keysAudit = await page.evaluate(() => {
        const vw = window.innerWidth;
        const bar = document.getElementById('bar').getBoundingClientRect();
        const btns = Array.from(document.querySelectorAll('.keys .key'));
        const rowSet = new Set();
        const bad = [];
        const rows = btns.map((b) => {
          const r = b.getBoundingClientRect();
          const tx = b.querySelector('.tx')?.getBoundingClientRect();
          rowSet.add(Math.round(r.top));
          const info = {
            id: b.id,
            text: b.querySelector('.tx')?.textContent?.trim(),
            w: Math.round(r.width),
            h: Math.round(r.height),
            left: Math.round(r.left),
            right: Math.round(r.right),
            txLeft: tx ? Math.round(tx.left) : 0,
            txRight: tx ? Math.round(tx.right) : 0,
          };
          if (r.width < 48 || r.height < 48) bad.push({ reason: 'too-small', ...info });
          if (r.left < 3 || r.right > vw - 3) bad.push({ reason: 'out-of-viewport', ...info });
          if (tx && (tx.left < r.left - 1 || tx.right > r.right + 1)) bad.push({ reason: 'label-clipped', ...info });
          return info;
        });
        return { rowCount: rowSet.size, barH: Math.round(bar.height), bad, rows };
      });

      const expectRows = w >= 960 ? 1 : 2;
      check(
        `${tag}: action keyboard has ${expectRows} row(s), all >=48px, 0 clipped labels`,
        keysAudit.rowCount === expectRows && keysAudit.bad.length === 0,
        { rowCount: keysAudit.rowCount, barH: keysAudit.barH, bad: keysAudit.bad },
      );

      // Capture clean starting world screenshot
      await page.screenshot({ path: path.join(SHOTS_DIR, `studio_start_${w}x${h}.png`) });

      // 4. Empty-inventory guard on crafting + live quest bar Step 1/7
      const quest1 = await page.evaluate(() => ({
        step: document.getElementById('quest-step').textContent,
        title: document.getElementById('quest-title').textContent,
      }));
      await page.locator('#btn-craft').tap();
      await page.waitForTimeout(160);
      const craftStillHidden = await page.evaluate(() => document.getElementById('craft-modal').hidden);
      check(
        `${tag}: quest starts at 1/7 and empty-inv crafting tap stays closed with guidance`,
        quest1.step === 'שלב 1/7' && craftStillHidden === true,
        { quest1, craftStillHidden },
      );

      // 5. Hold-to-mine ring + natural hold (NO 650ms cancellation)
      const logTarget = await findTappableBlock(page, 'log');
      if (logTarget) {
        await page.evaluate(({ x, y }) => {
          const c = document.querySelector('#scene canvas');
          c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 71, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y }));
        }, logTarget);
        await page.waitForTimeout(260);
        const ringMid = await page.evaluate(() => {
          const r = document.getElementById('mine-ring');
          const arc = document.getElementById('mine-ring-arc');
          return {
            visible: !r.hidden,
            offset: parseFloat(arc.style.strokeDashoffset || '188.5'),
            label: document.getElementById('mine-ring-label').textContent,
          };
        });
        if (w === 744) {
          await page.screenshot({ path: path.join(SHOTS_DIR, 'studio_mine_ring_744x1133.png') });
        }
        await page.waitForTimeout(650);
        await page.evaluate(({ x, y }) => {
          const c = document.querySelector('#scene canvas');
          c.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 71, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y }));
        }, logTarget);
        await page.waitForTimeout(200);
        const afterHold = await page.evaluate(() => ({
          log: window.__game.inv.log || 0,
          ringHidden: document.getElementById('mine-ring').hidden,
          questStep: document.getElementById('quest-step').textContent,
        }));
        check(
          `${tag}: hold-to-mine shows SVG ring & completes mining after >800ms hold`,
          ringMid.visible && ringMid.offset < 185 && afterHold.log >= 1 && afterHold.ringHidden && afterHold.questStep === 'שלב 2/7',
          { ringMid, afterHold },
        );
      } else {
        check(`${tag}: found tappable oak log`, false);
      }

      // 6. Test crafting flow 2×2 -> craft planks -> craft table -> place table (via 800ms hold!) -> 3×3!
      await page.locator('#btn-craft').tap();
      await page.waitForTimeout(180);
      const modal2x2 = await page.evaluate(() => ({
        title: document.getElementById('craft-title').textContent,
        cells: document.querySelectorAll('#grid .cell').length,
        bannerVisible: !document.getElementById('craft-tier-banner').hidden,
        tierLockedCount: document.querySelectorAll('#book-list .recipe[data-tier-lock="1"]').length,
      }));
      if (w === 744) {
        await page.screenshot({ path: path.join(SHOTS_DIR, 'studio_craft_2x2_744x1133.png') });
      }
      check(
        `${tag}: before table placed, crafting opens 2×2 (4 cells) with 3×3 banner & locked tier-3 recipes`,
        modal2x2.cells === 4 && modal2x2.bannerVisible && modal2x2.tierLockedCount === 5,
        modal2x2,
      );

      // Craft planks then table
      await page.locator('#book-list .recipe.ready[data-r="planks"]').tap();
      await page.waitForTimeout(120);
      await page.locator('#out').tap();
      await page.waitForTimeout(120);
      await page.locator('#book-list .recipe.ready[data-r="table"]').tap();
      await page.waitForTimeout(120);
      await page.locator('#out').tap();
      await page.waitForTimeout(180);

      const postTableCraft = await page.evaluate(() => ({
        tables: window.__game.inv.table || 0,
        mode: window.__game.mode,
        selected: window.__game.selected,
        craftHidden: document.getElementById('craft-modal').hidden,
        questStep: document.getElementById('quest-step').textContent,
      }));
      check(
        `${tag}: crafting table auto-closes modal, selects table in place mode, advances quest to 4/7`,
        postTableCraft.tables === 1 && postTableCraft.mode === 'place' && postTableCraft.selected === 'table' && postTableCraft.craftHidden && postTableCraft.questStep === 'שלב 4/7',
        postTableCraft,
      );

      // Place table using an 820ms LONG HOLD-AND-RELEASE (would have been killed by old 650ms timeout!)
      const grassTarget = await findTappableBlock(page, 'grass', [0, 1, 0]);
      if (grassTarget) {
        await page.evaluate(({ x, y }) => {
          const c = document.querySelector('#scene canvas');
          c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 81, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y }));
        }, grassTarget);
        await page.waitForTimeout(820);
        await page.evaluate(({ x, y }) => {
          const c = document.querySelector('#scene canvas');
          c.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 81, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y }));
        }, grassTarget);
        await page.waitForTimeout(220);
      }

      const afterPlaceTable = await page.evaluate(() => ({
        hasPlacedTable: window.__game.hasPlacedTable,
        craftBtnText: document.querySelector('#btn-craft .tx').textContent.trim(),
        questStep: document.getElementById('quest-step').textContent,
      }));
      check(
        `${tag}: 820ms long press places crafting table (no 650ms timeout!) & unlocks 3×3`,
        afterPlaceTable.hasPlacedTable === true && afterPlaceTable.craftBtnText === 'שולחן יצירה' && afterPlaceTable.questStep === 'שלב 5/7',
        afterPlaceTable,
      );

      // Open 3×3 workbench and verify 9 cells
      await page.locator('#btn-craft').tap();
      await page.waitForTimeout(180);
      const modal3x3 = await page.evaluate(() => ({
        title: document.getElementById('craft-title').textContent,
        cells: document.querySelectorAll('#grid .cell').length,
        bannerHidden: document.getElementById('craft-tier-banner').hidden,
      }));
      if (w === 1133) {
        await page.screenshot({ path: path.join(SHOTS_DIR, 'studio_craft_3x3_1133x712.png') });
      }
      check(
        `${tag}: after placing table, crafting opens full 3×3 (9 cells) with banner hidden`,
        modal3x3.cells === 9 && modal3x3.bannerHidden,
        modal3x3,
      );
      await page.locator('#btn-craft-close').tap();

      // 7. Health panel (4 green lamps), theme switcher, stone gating -> wpick -> mine stone, and layer peel on 1133×712
      if (w === 1133) {
        // Confirm stone is gated before crafting wooden pickaxe
        await page.locator('#btn-mine').tap();
        await page.waitForTimeout(100);
        const stonePre = await findTappableBlock(page, 'stone');
        if (stonePre) {
          await page.touchscreen.tap(stonePre.x, stonePre.y);
          await page.waitForTimeout(180);
        }
        const stonePreCount = await page.evaluate(() => window.__game.inv.stone || 0);
        check(`${tag}: stone is gated before crafting wooden pickaxe`, Boolean(stonePre) && stonePreCount === 0, { stonePre, stonePreCount });

        // Mine 2 oak logs -> craft planks -> stick -> wpick in 3×3 workbench
        for (let i = 0; i < 2; i++) {
          const lt = await findTappableBlock(page, 'log');
          if (lt) {
            await page.touchscreen.tap(lt.x, lt.y);
            await page.waitForTimeout(220);
          }
        }
        await page.locator('#btn-craft').tap();
        await page.waitForTimeout(160);
        for (let i = 0; i < 2; i++) {
          await page.locator('#book-list .recipe.ready[data-r="planks"]').tap();
          await page.waitForTimeout(100);
          await page.locator('#out').tap();
          await page.waitForTimeout(100);
        }
        await page.locator('#book-list .recipe.ready[data-r="stick"]').tap();
        await page.waitForTimeout(100);
        await page.locator('#out').tap();
        await page.waitForTimeout(100);
        await page.locator('#book-list .recipe.ready[data-r="wpick"]').tap();
        await page.waitForTimeout(100);
        await page.locator('#out').tap();
        await page.waitForTimeout(150);
        await page.locator('#btn-craft-close').tap();

        const wpickState = await page.evaluate(() => ({
          wpick: window.__game.inv.wpick || 0,
          mode: window.__game.mode,
          questStep: document.getElementById('quest-step').textContent,
        }));
        check(`${tag}: crafting wpick in 3×3 switches to mine mode & advances quest to 6/7`, wpickState.wpick === 1 && wpickState.mode === 'mine' && wpickState.questStep === 'שלב 6/7', wpickState);

        // Now mine stone successfully
        const stonePost = await findTappableBlock(page, 'stone');
        if (stonePost) {
          await page.touchscreen.tap(stonePost.x, stonePost.y);
          await page.waitForTimeout(220);
        }
        const stonePostCount = await page.evaluate(() => window.__game.inv.stone || 0);
        check(`${tag}: wooden pickaxe unlocks mining stone`, stonePostCount >= 1, { stonePostCount });

        // Layer peel toggle and reset
        await page.locator('#btn-peel').tap();
        await page.waitForTimeout(160);
        const peelOn = await page.evaluate(() => window.__game.peelLevel);
        await page.locator('#peel-badge').tap();
        await page.waitForTimeout(160);
        const peelOff = await page.evaluate(() => window.__game.peelLevel);
        check(`${tag}: layer peel toggles on and resets`, peelOn === 1 && peelOff === 0, { peelOn, peelOff });

        await page.locator('#btn-health').tap();
        await page.waitForTimeout(200);
        const panelInfo = await page.evaluate(() => ({
          open: !document.getElementById('cp-panel').hidden,
          summary: document.getElementById('cp-summary').textContent,
          okLamps: document.querySelectorAll('#cp-lamps .cp-lamp.ok').length,
          lampDetail: document.querySelector('#cp-lamps .cp-lamp-row:nth-child(2) .cp-lamp-detail')?.textContent,
        }));
        check(
          `${tag}: health drawer shows 4 green lamps & LTR dimensions`,
          panelInfo.open && panelInfo.okLamps === 4 && panelInfo.summary.includes('כל 4 הנורות ירוקות') && panelInfo.lampDetail?.includes('\u20661133×712\u2069'),
          panelInfo,
        );
        await page.screenshot({ path: path.join(SHOTS_DIR, 'studio_health_panel_1133x712.png') });
        await page.locator('[data-theme-pick="workshop"]').tap();
        await page.waitForTimeout(400);
        const themeNow = await page.evaluate(() => window.__game.theme);
        check(`${tag}: studio lighting theme switches live to workshop`, themeNow === 'workshop', themeNow);
        await page.locator('[data-theme-pick="morning"]').tap();
        await page.locator('#cp-close').tap();
      }

      // 8. Check orbit drag still works cleanly
      const thBefore = await page.evaluate(() => window.__game.view.theta);
      await page.mouse.move(w / 2, h / 2.2);
      await page.mouse.down();
      await page.mouse.move(w / 2 + 80, h / 2.2, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(160);
      const thAfter = await page.evaluate(() => window.__game.view.theta);
      check(`${tag}: smooth 1-finger drag orbits camera`, Math.abs(thAfter - thBefore) > 0.05);

      check(`${tag}: 0 console errors`, consoleErrors.length === 0, consoleErrors);
      check(`${tag}: 0 page errors`, pageErrors.length === 0, pageErrors);
      check(`${tag}: 0 failed network requests`, failedRequests.length === 0, failedRequests);

      await page.evaluate(() => window.__game?.dispose?.());
      await ctx.close();
    }

    // 9. Verify offline classic single-file HTML boots pure live WebGL with 0 errors
    {
      const ctx = await browser.newContext({
        viewport: { width: 744, height: 1133 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 2,
      });
      await ctx.setOffline(true);
      const page = await ctx.newPage();
      const errs = [];
      page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
      page.on('pageerror', (e) => errs.push(String(e)));
      await page.goto('file://' + SINGLE_FILE_PATH, { waitUntil: 'load', timeout: 30000 });
      await page.waitForFunction(() => window.__game && window.__game.frames >= 6, null, { timeout: 30000 });
      const st = await page.evaluate(() => ({
        backend: window.__game.backend,
        allGreen: window.__mmDiag.allGreen(),
        gpu: window.__game.gpuConfig,
      }));
      check('OFFLINE single-file HTML: pure live WebGL + 4 green lamps + 0 errors', st.backend === 'webgl' && st.allGreen && st.gpu.pixelRatio === 2 && errs.length === 0, { st, errs });
      await page.evaluate(() => window.__game?.dispose?.());
      await ctx.close();
    }

    // 10. Exact photo-1.jpg Embedded Preview Reproduction (WebGL === null) in BOTH Chromium and WebKit
    const softEngines = [
      { name: 'chromium', launcher: chromium, launchOpts: { args: ['--disable-dev-shm-usage'] } },
      {
        name: 'webkit',
        launcher: webkit,
        launchOpts: fs.existsSync('/opt/ms-playwright/webkit-2388/pw_run.sh')
          ? { executablePath: '/opt/ms-playwright/webkit-2388/pw_run.sh' }
          : {},
      },
    ];

    for (const eng of softEngines) {
      let engBrowser;
      try {
        engBrowser = await eng.launcher.launch(eng.launchOpts);
      } catch (err) {
        check(`Launch ${eng.name} for embedded software3d preview suite`, false, String(err));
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
          await ctx.addInitScript(() => {
            const orig = HTMLCanvasElement.prototype.getContext;
            HTMLCanvasElement.prototype.getContext = function (type, attrs) {
              if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
              return orig.call(this, type, attrs);
            };
          });
          const page = await ctx.newPage();
          const cErrs = [];
          const pErrs = [];
          page.on('console', (m) => { if (m.type() === 'error') cErrs.push(m.text()); });
          page.on('pageerror', (e) => pErrs.push(String(e)));

          const sTag = `SOFT3D_${eng.name.toUpperCase()} ${w}×${h}`;
          await page.goto('file://' + SINGLE_FILE_PATH, { waitUntil: 'load', timeout: 30000 });
          await page.waitForFunction(() => window.__game && window.__game.frames >= 6, null, {
            polling: 200,
            timeout: 30000,
          });
          await page.waitForTimeout(250);

          const st = await page.evaluate(() => {
            const sc = document.getElementById('scene').getBoundingClientRect();
            const cv = document.querySelector('#scene canvas').getBoundingClientRect();
            const d = window.__mmDiag;
            const btns = Array.from(document.querySelectorAll('.keys .key'));
            const tops = new Set(btns.map((b) => Math.round(b.getBoundingClientRect().top)));
            const bad = [];
            for (const b of btns) {
              const r = b.getBoundingClientRect();
              const tx = b.querySelector('.tx')?.getBoundingClientRect();
              if (r.width < 48 || r.height < 48) bad.push(b.id + ':size');
              if (r.left < 3 || r.right > window.innerWidth - 3) bad.push(b.id + ':bounds');
              if (tx && (tx.left < r.left - 1 || tx.right > r.right + 1)) bad.push(b.id + ':clip');
            }
            return {
              backend: window.__game.backend,
              diagHidden: document.getElementById('diag-banner').hidden,
              fbHidden: document.getElementById('fallback').hidden,
              gpu: window.__game.gpuConfig,
              allGreen: d.allGreen(),
              lamps: [d.lampWebGL(), d.lampCanvas(), d.lampAssets(), d.lampAudioTouch()].map((l) => l.state),
              sceneH: Math.round(sc.height),
              canvasH: Math.round(cv.height),
              sample: window.__game.sampleColors(),
              rows: tops.size,
              bad,
            };
          });

          const expectRows = w >= 960 ? 1 : 2;
          check(
            `${sTag}: software3d DPR 2.0, zero error banner, 4 green lamps, full height, >80 colors, ${expectRows} row(s), 0 clipped`,
            st.backend === 'software3d' &&
              st.diagHidden &&
              st.fbHidden &&
              st.gpu.pixelRatio === 2 &&
              st.allGreen &&
              st.sceneH === h &&
              st.canvasH === h &&
              st.sample.colors > 80 &&
              st.rows === expectRows &&
              st.bad.length === 0,
            st,
          );

          if (eng.name === 'chromium') {
            await page.screenshot({ path: path.join(SHOTS_DIR, `preview_soft3d_${w}x${h}.png`) });
          }

          // Full gameplay check on embedded preview mode: hold-to-mine -> 2x2 craft -> place table -> 3x3 craft
          const logTarget = await findTappableBlock(page, 'log');
          if (logTarget) {
            await page.evaluate(({ x, y }) => {
              const c = document.querySelector('#scene canvas');
              c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 91, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y }));
            }, logTarget);
            await page.waitForTimeout(260);
            const ringOn = await page.evaluate(() => !document.getElementById('mine-ring').hidden);
            await page.waitForTimeout(650);
            await page.evaluate(({ x, y }) => {
              const c = document.querySelector('#scene canvas');
              c.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 91, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y }));
            }, logTarget);
            await page.waitForTimeout(200);
            const logCnt = await page.evaluate(() => window.__game.inv.log || 0);
            check(`${sTag}: hold-to-mine ring mines oak log`, ringOn && logCnt >= 1, { ringOn, logCnt });
          } else {
            check(`${sTag}: found tappable oak log`, false);
          }

          await page.locator('#btn-craft').tap();
          await page.waitForTimeout(140);
          const c2 = await page.evaluate(() => document.querySelectorAll('#grid .cell').length);
          await page.locator('#book-list .recipe.ready[data-r="planks"]').tap();
          await page.waitForTimeout(100);
          await page.locator('#out').tap();
          await page.waitForTimeout(100);
          await page.locator('#book-list .recipe.ready[data-r="table"]').tap();
          await page.waitForTimeout(100);
          await page.locator('#out').tap();
          await page.waitForTimeout(160);

          const grassTarget = await findTappableBlock(page, 'grass', [0, 1, 0]);
          if (grassTarget) {
            await page.touchscreen.tap(grassTarget.x, grassTarget.y);
            await page.waitForTimeout(200);
          }
          await page.locator('#btn-craft').tap();
          await page.waitForTimeout(140);
          const c3 = await page.evaluate(() => document.querySelectorAll('#grid .cell').length);
          await page.locator('#btn-craft-close').tap();
          check(`${sTag}: 2×2 crafting -> place table -> unlocks 3×3`, c2 === 4 && c3 === 9, { c2, c3 });

          if (eng.name === 'chromium' && w === 1133) {
            await page.locator('#btn-health').tap();
            await page.waitForTimeout(180);
            await page.screenshot({ path: path.join(SHOTS_DIR, 'preview_soft3d_health_1133x712.png') });
            await page.locator('#cp-close').tap();
          }

          check(`${sTag}: 0 console errors & 0 page errors`, cErrs.length === 0 && pErrs.length === 0, { cErrs, pErrs });
          await page.evaluate(() => window.__game?.dispose?.());
          await ctx.close();
        }
      } finally {
        await engBrowser.close();
      }
    }
  } finally {
    await browser.close();
    serverProc.kill('SIGTERM');
  }

  console.log(failed === 0 ? '\nSTUDIO IPAD MINI QA: ALL PASSED' : `\nSTUDIO IPAD MINI QA: FAILED (${failed})`);
  process.exit(failed === 0 ? 0 : 1);
})();
