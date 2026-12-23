import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = path.resolve(import.meta.dirname, '..');
const SHOTS_DIR = path.join(ROOT, 'qa-shots');
fs.mkdirSync(SHOTS_DIR, { recursive: true });

const PASS = process.env.PASS || '1';
const TARGET_URL = process.env.TEST_URL || 'http://127.0.0.1:4173';
const IS_EXTERNAL = Boolean(process.env.TEST_URL);
const VIEWPORTS = [
  [1133, 712],
  [744, 1133],
  [560, 712],
];

function startPreviewServer() {
  return new Promise((resolve, reject) => {
    const proc = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let ready = false;
    const onData = (buf) => {
      const s = buf.toString();
      if (!ready && (s.includes('4173') || s.includes('Local:'))) {
        ready = true;
        resolve(proc);
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('error', reject);
    setTimeout(() => {
      if (!ready) {
        ready = true;
        resolve(proc);
      }
    }, 3000);
  });
}

async function collectVisibleEnglish(page) {
  return page.evaluate(() => {
    const issues = [];
    const walker = document.createTreeWalker(document.getElementById('ui'), NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const text = (node.nodeValue || '').trim();
      if (!text) continue;
      const el = node.parentElement;
      if (!el) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
      // Ignore ancestors hidden via [hidden] or display:none
      if (el.closest('[hidden]')) continue;
      let p = el;
      let hidden = false;
      while (p && p !== document.body) {
        const ps = window.getComputedStyle(p);
        if (ps.display === 'none' || ps.visibility === 'hidden') {
          hidden = true;
          break;
        }
        p = p.parentElement;
      }
      if (hidden) continue;
      if (/[A-Za-z]/.test(text)) {
        issues.push({ tag: el.tagName, id: el.id || el.className, text });
      }
    }
    return issues;
  });
}

async function findTappableFace(page, type) {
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
    const candidates = [];
    for (const [k, cell] of g.world) {
      if (cell.type !== targetType) continue;
      const [x, y, z] = k.split(',').map(Number);
      candidates.push({ k, x, y, z });
    }
    // Prefer higher blocks first so trees/hills are picked before buried ore
    candidates.sort((a, b) => b.y - a.y);
    for (const c of candidates) {
      for (const n of dirs) {
        const s = g.screenOf(c.x, c.y, c.z, n);
        if (s.x < 10 || s.x > window.innerWidth - 10) continue;
        if (s.y < 68 || s.y > barTop - 8) continue;
        const el = document.elementFromPoint(s.x, s.y);
        if (!el || el.tagName !== 'CANVAS') continue;
        const hit = g.pickAt(s.x, s.y);
        if (
          hit &&
          hit.key === c.k &&
          hit.normal[0] === n[0] &&
          hit.normal[1] === n[1] &&
          hit.normal[2] === n[2]
        ) {
          return { x: s.x, y: s.y, key: c.k, n };
        }
      }
    }
    return null;
  }, type);
}

async function waitCameraSettled(page) {
  await page.waitForTimeout(200);
  await page.waitForFunction(() => {
    const g = window.__game;
    if (!g) return true;
    const prev = window.__prevTheta;
    window.__prevTheta = g.view.theta;
    return prev !== undefined && Math.abs(g.view.theta - prev) < 0.008;
  }, null, { timeout: 1800 }).catch(() => {});
  await page.waitForTimeout(120);
}

async function mineBlockType(page, type) {
  // Try current view first, rotate up to 8 times if occluded
  for (let rot = 0; rot < 8; rot++) {
    const face = await findTappableFace(page, type);
    if (face) {
      const before = await page.evaluate(() => __game.world.size);
      await page.touchscreen.tap(face.x, face.y);
      await page.waitForTimeout(220);
      const after = await page.evaluate(() => __game.world.size);
      if (after < before) return face;
      // Still return face when intentionally blocked (e.g. stone without pickaxe)
      if (rot === 0) {
        const toastTxt = await page.locator('#toast').textContent();
        if (toastTxt && toastTxt.includes('מכוש')) return face;
      }
    }
    await page.locator('#btn-rotl').tap();
    await waitCameraSettled(page);
  }
  return null;
}

async function checkCanvasPixels(page) {
  return page.evaluate(() => {
    const c = document.querySelector('#scene canvas');
    if (!c) return 0;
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
    return buckets.size;
  });
}

(async () => {
  let serverProc = null;
  if (!IS_EXTERNAL) {
    serverProc = await startPreviewServer();
  }

  let browser;
  let totalFailures = 0;
  try {
    browser = await chromium.launch({
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--disable-dev-shm-usage',
      ],
    });

    for (const [w, h] of VIEWPORTS) {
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
      const failedRequests = [];

      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      page.on('pageerror', (err) => pageErrors.push(String(err)));
      page.on('response', (res) => {
        if (res.status() >= 400) {
          failedRequests.push(`${res.status()} ${res.url()}`);
        }
      });

      const results = [];
      const ok = (name, cond, extra) => {
        const line = `${cond ? '✅' : '❌'} ${name}${extra !== undefined ? ' ' + JSON.stringify(extra) : ''}`;
        results.push(line);
        if (!cond) totalFailures++;
      };

      const G = (fn, arg) => page.evaluate(fn, arg);
      try {

      // Load fresh page
      const mainRes = await page.goto(TARGET_URL, { waitUntil: 'networkidle' });
      ok('HTTP 200 main document', mainRes && mainRes.status() === 200, mainRes?.status());

      // Check PWA manifest and icon-192.png HTTP 200
      const pwaStatuses = await page.evaluate(async () => {
        const m = await fetch('./manifest.webmanifest');
        const ic = await fetch('./icon-192.png');
        return { manifest: m.status, icon: ic.status };
      });
      ok('PWA manifest & icon-192 HTTP 200', pwaStatuses.manifest === 200 && pwaStatuses.icon === 200, pwaStatuses);

      await page.waitForFunction(() => window.__game && window.__game.frames > 15, null, { timeout: 30000 });
      await page.evaluate(() => localStorage.clear());
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__game && window.__game.frames > 15, null, { timeout: 30000 });
      await page.waitForTimeout(300);

      // Save initial pristine world shot
      await page.screenshot({ path: path.join(SHOTS_DIR, `pass${PASS}_${w}x${h}_world.png`) });

      // HTML dir/lang & zero English
      const htmlAttrs = await G(() => ({
        lang: document.documentElement.lang,
        dir: document.documentElement.dir,
      }));
      ok('html lang=he dir=rtl', htmlAttrs.lang === 'he' && htmlAttrs.dir === 'rtl', htmlAttrs);

      const enHud = await collectVisibleEnglish(page);
      ok('0 English letters on HUD', enHud.length === 0, enHud);

      // Real 3D pixels & fallback hidden
      const pixelBuckets = await checkCanvasPixels(page);
      ok('3D pixels rendered (>80 colors)', pixelBuckets > 80, pixelBuckets);
      ok('fallback hidden', await G(() => document.getElementById('fallback').hidden));

      // Playable world height ratio >= 85%
      const worldMetrics = await G(() => {
        const bar = document.getElementById('bar').getBoundingClientRect();
        return { barH: Math.round(bar.height), worldRatio: +(1 - bar.height / window.innerHeight).toFixed(3) };
      });
      ok('playable world >= 85%', worldMetrics.worldRatio >= 0.85, worldMetrics);

      // All visible HUD buttons >= 48x48 and zero text clipping
      const btnAudit = await G(() => {
        const buttons = [...document.querySelectorAll('#bar button, #btn-mute, #btn-new-world')];
        const tooSmall = [];
        const clipped = [];
        for (const b of buttons) {
          const r = b.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (r.width < 47.5 || r.height < 47.5) {
            tooSmall.push({ id: b.id || b.className, w: Math.round(r.width), h: Math.round(r.height) });
          }
          const tx = b.querySelector('.tx');
          if (tx && tx.scrollWidth > tx.clientWidth + 1.5) {
            clipped.push({ id: b.id, text: tx.textContent, sw: tx.scrollWidth, cw: tx.clientWidth });
          }
        }
        return { count: buttons.length, tooSmall, clipped };
      });
      ok('all HUD buttons >= 48px', btnAudit.tooSmall.length === 0, btnAudit.tooSmall);
      ok('zero button text clipping', btnAudit.clipped.length === 0, btnAudit.clipped);

      // Test action keys
      await page.locator('#btn-place').tap();
      ok('key הנחה', (await G(() => __game.mode)) === 'place');
      await page.locator('#btn-mine').tap();
      ok('key חציבה', (await G(() => __game.mode)) === 'mine');

      const th0 = await G(() => __game.view.theta);
      await page.locator('#btn-rotl').tap();
      await page.waitForTimeout(250);
      const thL = await G(() => __game.view.theta);
      ok('key סיבוב ↺', thL < th0);

      await page.locator('#btn-rotr').tap();
      await page.locator('#btn-rotr').tap();
      await page.waitForTimeout(250);
      ok('key סיבוב ↻', (await G(() => __game.view.theta)) > thL);

      await page.locator('#btn-reset').tap();
      await page.waitForTimeout(900);
      ok('key איפוס מבט', Math.abs((await G(() => __game.view.theta)) - th0) < 0.01);

      // Mute toggle
      await page.locator('#btn-mute').tap();
      ok('mute toggles on', await G(() => document.getElementById('btn-mute').classList.contains('muted')));
      await page.locator('#btn-mute').tap();
      ok('mute toggles off', !(await G(() => document.getElementById('btn-mute').classList.contains('muted'))));

      // New World modal open + cancel + 0 English check
      await page.locator('#btn-new-world').tap();
      ok('reset modal opens', await page.locator('#reset-modal').isVisible());
      const enReset = await collectVisibleEnglish(page);
      ok('0 English on reset modal', enReset.length === 0, enReset);
      await page.locator('#btn-cancel-reset').tap();
      ok('reset modal closes on cancel', !(await page.locator('#reset-modal').isVisible()));

      // Furnace pre-craft hint toast
      await page.locator('#btn-furnace').tap();
      ok(
        'furnace pre-craft toast',
        !(await page.locator('#furnace-modal').isVisible()) &&
          (await page.locator('#toast').textContent()).includes('8 בלוקי אבן'),
      );

      // Layer Peel toggle + badge reset
      await page.locator('#btn-peel').tap();
      await page.waitForTimeout(200);
      ok('layer peel activates', (await G(() => __game.peelLevel)) === 1 && (await page.locator('#peel-badge').isVisible()));
      await page.locator('#peel-badge').tap();
      await page.waitForTimeout(200);
      ok('peel badge resets', (await G(() => __game.peelLevel)) === 0 && !(await page.locator('#peel-badge').isVisible()));

      // Mine 4 logs (plus check floating +1 badge!)
      let minedLogs = 0;
      let sawFloat = false;
      for (let i = 0; i < 4; i++) {
        const hit = await mineBlockType(page, 'log');
        if (hit) {
          minedLogs++;
          if (await page.locator('.pickup-float').count()) sawFloat = true;
        }
      }
      await page.locator('#btn-reset').tap();
      await page.waitForTimeout(600);
      ok('mine logs -> inventory', (await G(() => __game.inv.log || 0)) >= 4, { minedLogs, log: await G(() => __game.inv.log) });
      ok('floating +1 pickup shown', sawFloat);

      // Check recipe unlock toast triggered
      const unlockedArr = await G(() => __game.unlocked);
      ok('recipe unlocked (planks)', unlockedArr.includes('planks'), unlockedArr);

      // Mine grass -> dirt & sand -> sand
      const grassHit = await mineBlockType(page, 'grass');
      ok('mine grass -> dirt', Boolean(grassHit) && (await G(() => __game.inv.dirt || 0)) >= 1);
      const sandHit = await mineBlockType(page, 'sand');
      ok('mine sand -> sand', Boolean(sandHit) && (await G(() => __game.inv.sand || 0)) >= 1);

      // Stone gating without pickaxe
      await page.locator('#btn-reset').tap();
      await page.waitForTimeout(500);
      const stoneBlocked = await mineBlockType(page, 'stone');
      ok(
        'stone blocked without pickaxe',
        Boolean(stoneBlocked) &&
          !(await G(() => __game.inv.stone)) &&
          (await page.locator('#toast').textContent()).includes('מכוש עץ'),
      );

      // Place dirt block on face
      await page.locator('#hotbar .slot[data-item="dirt"]').tap();
      ok('hotbar select switches to place', (await G(() => `${__game.selected},${__game.mode}`)) === 'dirt,place');
      const worldBeforePlace = await G(() => __game.world.size);
      const placeTarget = await findTappableFace(page, 'grass');
      if (placeTarget) {
        await page.touchscreen.tap(placeTarget.x, placeTarget.y);
        await page.waitForTimeout(260);
      }
      ok('place block on tapped face', (await G(() => __game.world.size)) === worldBeforePlace + 1);

      // Drag rotates without altering blocks
      const szDrag = await G(() => __game.world.size);
      const thDrag = await G(() => __game.view.theta);
      await page.mouse.move(w / 2, h / 3);
      await page.mouse.down();
      await page.mouse.move(w / 2 + 85, h / 3, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(200);
      ok(
        'drag orbits without editing blocks',
        (await G(() => __game.view.theta)) !== thDrag && (await G(() => __game.world.size)) === szDrag,
      );

      // Craft via Recipe Book + manual 3x3
      await page.locator('#btn-craft').tap();
      await page.waitForTimeout(200);
      const enCraft = await collectVisibleEnglish(page);
      ok('0 English on craft modal', enCraft.length === 0, enCraft);

      // Recipe book fills 3x3 grid for planks (4 logs -> 16 planks)
      await page.locator('.recipe.ready[data-r="planks"]').tap();
      await page.waitForTimeout(600);
      ok('recipe book fills planks pattern', (await G(() => __game.grid.filter(Boolean).join(','))) === 'log');
      await page.screenshot({ path: path.join(SHOTS_DIR, `pass${PASS}_${w}x${h}_craft.png`) });
      await page.locator('#out').tap();
      for (let k = 0; k < 2; k++) {
        await page.locator('.recipe.ready[data-r="planks"]').tap();
        await page.locator('#out').tap();
      }
      ok('crafted 12 planks', (await G(() => __game.inv.planks || 0)) >= 12, await G(() => __game.inv.planks));

      // Manual 3x3 layout for sticks: place planks into cell 1 and 4
      await page.locator('#craft-inv .slot[data-item="planks"]').tap();
      await page.locator('#grid .cell[data-i="1"]').tap();
      if ((await page.locator('#craft-inv .slot.sel').count()) === 0) {
        await page.locator('#craft-inv .slot[data-item="planks"]').tap();
      }
      await page.locator('#grid .cell[data-i="4"]').tap();
      ok('manual 3x3 stick pattern recognized', (await page.locator('#out-name').textContent()).includes('מקל'));
      await page.locator('#out').tap();
      ok('crafted 4 sticks', (await G(() => __game.inv.stick || 0)) === 4);

      // Craft wooden pickaxe via recipe book
      await page.locator('.recipe.ready[data-r="wpick"]').tap();
      await page.locator('#out').tap();
      ok('crafted wooden pickaxe', (await G(() => __game.inv.wpick || 0)) === 1);
      await page.locator('#btn-craft-close').tap();

      // Switch to mine, mine stone (11 blocks), coal_ore (3 blocks)
      await page.locator('#btn-mine').tap();
      await page.locator('#btn-reset').tap();
      await waitCameraSettled(page);

      for (let i = 0; i < 15 && (await G(() => __game.inv.stone || 0)) < 11; i++) {
        const res = await mineBlockType(page, 'stone');
        if (!res) break;
      }
      for (let i = 0; i < 6 && (await G(() => __game.inv.coal || 0)) < 3; i++) {
        const res = await mineBlockType(page, 'coal_ore');
        if (!res) break;
      }
      ok(
        'mine stone & coal_ore with wooden pickaxe',
        (await G(() => __game.inv.stone || 0)) >= 11 && (await G(() => __game.inv.coal || 0)) >= 3,
        await G(() => ({ stone: __game.inv.stone, coal: __game.inv.coal })),
      );

      // Craft stone pickaxe & furnace
      await page.locator('#btn-craft').tap();
      if ((await page.locator('.recipe.ready[data-r="spick"]').count()) > 0) {
        await page.locator('.recipe.ready[data-r="spick"]').tap();
        await page.locator('#out').tap();
      }
      if ((await page.locator('.recipe.ready[data-r="furnace"]').count()) > 0) {
        await page.locator('.recipe.ready[data-r="furnace"]').tap();
        await page.locator('#out').tap();
      }
      ok(
        'crafted stone pickaxe & furnace',
        (await G(() => __game.inv.spick || 0)) === 1 && (await G(() => __game.inv.furnace || 0)) === 1,
        await G(() => ({ stone: __game.inv.stone, stick: __game.inv.stick, spick: __game.inv.spick, furnace: __game.inv.furnace })),
      );
      await page.locator('#btn-craft-close').tap();

      // Mine iron_ore with stone pickaxe
      await page.locator('#btn-mine').tap();
      await mineBlockType(page, 'iron_ore');
      ok('mine iron_ore with stone pickaxe', (await G(() => __game.inv.iron_ore || 0)) >= 1);

      // Open furnace, smelt iron_ore + coal -> iron_ingot
      await page.locator('#btn-furnace').tap();
      await page.waitForTimeout(200);
      const enFurnace = await collectVisibleEnglish(page);
      ok('0 English on furnace modal', enFurnace.length === 0, enFurnace);

      await page.locator('#f-quick-iron').tap();
      await page.waitForTimeout(900);
      await page.screenshot({ path: path.join(SHOTS_DIR, `pass${PASS}_${w}x${h}_furnace.png`) });
      await page.waitForFunction(() => __game.furnace.output === 'iron_ingot' && __game.furnace.outputCount >= 1, null, {
        timeout: 30000,
      });
      await page.locator('#f-out').tap();
      ok('smelted & collected iron_ingot', (await G(() => __game.inv.iron_ingot || 0)) >= 1);

      // Smelt sand + coal -> glass
      await page.locator('#f-quick-glass').tap();
      await page.waitForFunction(() => __game.furnace.output === 'glass' && __game.furnace.outputCount >= 1, null, {
        timeout: 30000,
      });
      await page.locator('#f-out').tap();
      ok('smelted & collected glass', (await G(() => __game.inv.glass || 0)) >= 1);
      await page.locator('#btn-furnace-close').tap();

      // Craft extra sticks (wpick + spick used the first 4), then craft lanterns using coal + stick
      await page.locator('#btn-craft').tap();
      if ((await page.locator('.recipe.ready[data-r="stick"]').count()) > 0) {
        await page.locator('.recipe.ready[data-r="stick"]').tap();
        await page.locator('#out').tap();
      }
      await page.locator('.recipe.ready[data-r="lantern"]').tap();
      await page.locator('#out').tap();
      ok('crafted lanterns', (await G(() => __game.inv.lantern || 0)) >= 4);
      await page.locator('#btn-craft-close').tap();

      // Reload & verify localStorage autosave
      const savedSnap = await G(() => ({
        worldSize: __game.world.size,
        iron: __game.inv.iron_ingot || 0,
        glass: __game.inv.glass || 0,
        lantern: __game.inv.lantern || 0,
        wpick: __game.inv.wpick || 0,
        spick: __game.inv.spick || 0,
        unlockedLen: __game.unlocked.length,
      }));
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__game && window.__game.frames > 15, null, { timeout: 30000 });
      const reloadedSnap = await G(() => ({
        worldSize: __game.world.size,
        iron: __game.inv.iron_ingot || 0,
        glass: __game.inv.glass || 0,
        lantern: __game.inv.lantern || 0,
        wpick: __game.inv.wpick || 0,
        spick: __game.inv.spick || 0,
        unlockedLen: __game.unlocked.length,
      }));
      ok(
        'autosave restored across reload',
        JSON.stringify(savedSnap) === JSON.stringify(reloadedSnap),
        reloadedSnap,
      );

      ok('0 console errors', consoleErrors.length === 0, consoleErrors);
      ok('0 page errors', pageErrors.length === 0, pageErrors);
      ok('0 HTTP >=400 requests', failedRequests.length === 0, failedRequests);

      } catch (err) {
        ok('viewport test completed without exception', false, String(err));
      } finally {
        console.log(`\n=== PASS ${PASS} · ${w}×${h} ===\n` + results.join('\n'));
        await ctx.close();
      }
    }
  } finally {
    if (browser) await browser.close();
    if (serverProc) serverProc.kill('SIGTERM');
  }

  console.log(totalFailures === 0 ? `\nPASS ${PASS}: ALL PASSED` : `\nPASS ${PASS}: FAILED (${totalFailures})`);
  process.exit(totalFailures === 0 ? 0 : 1);
})();
