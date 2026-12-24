import { installGlobalDiagnostics, reportDiagnosticError } from './ui/diagnostics.ts';
installGlobalDiagnostics();

import './style.css';
import * as THREE from 'three';
import type { AtmosphereTheme, BlockId, FurnaceState, GameMode, ItemId, WorldCell } from './types.ts';
import { BLOCK_IDS, ITEMS, getPickaxeTier, requiredPickaxeName } from './data/items.ts';
import { RECIPES } from './data/recipes.ts';
import { diagnostics } from './state/diagnostics.ts';
import { createAssetBank } from './engine/textures.ts';
import {
  MAX_POLAR,
  MAX_ZOOM,
  MIN_POLAR,
  MIN_ZOOM,
  createSceneRig,
  type FrameRenderInput,
} from './engine/scene.ts';
import type { RenderChipItem } from './engine/software3d.ts';
import { GameAudio } from './engine/audio.ts';
import {
  FLOWER_SPOTS,
  ISLAND_MAX_H,
  ISLAND_SIZE,
  WATER_CASCADE_SEGMENTS,
  coordKey,
  generateStarterIsland,
  generateUndersideClusters,
  inBounds,
  parseCoordKey,
  toWorldPos,
} from './game/worldGen.ts';
import { clearGameState, emptyFurnaceState, getStorageMode, loadGameState, saveGameState } from './game/storage.ts';
import { createHud } from './ui/hud.ts';
import { createCraftingUI } from './ui/crafting.ts';
import { createFurnaceUI } from './ui/furnace.ts';
import { createQuestBar } from './ui/quest.ts';
import { createHealthPanel } from './ui/healthPanel.ts';

const LIVE_URL = 'https://farkashshaul-crypto.github.io/mini-minecraft-game/';
const DRAG_THRESHOLD_PX = 14;

interface SpringAnim {
  key: string;
  elapsed: number;
  duration: number;
}

interface ChipParticle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  life: number;
  maxLife: number;
  color: THREE.Color;
}

interface PickHit {
  key: string;
  type: BlockId;
  normal: THREE.Vector3;
  worldPoint: THREE.Vector3;
}

interface MineHoldState {
  pointerId: number;
  key: string;
  type: BlockId;
  normal: THREE.Vector3;
  x: number;
  y: number;
  elapsed: number;
  duration: number;
  ticked: boolean;
  isWorkstation: boolean;
}

function springScale(t: number): number {
  if (t >= 1) return 1;
  if (t < 0.55) {
    const p = t / 0.55;
    return 0.2 + (1.12 - 0.2) * (1 - Math.pow(1 - p, 3));
  }
  if (t < 0.8) {
    const p = (t - 0.55) / 0.25;
    return 1.12 + (0.97 - 1.12) * p;
  }
  const p = (t - 0.8) / 0.2;
  return 0.97 + (1.0 - 0.97) * p;
}

function boot(): void {
  const fallbackEl = document.getElementById('fallback') as HTMLDivElement | null;
  const sceneWrap = document.getElementById('scene') as HTMLDivElement | null;
  const uiEl = document.getElementById('ui');
  const barEl = document.getElementById('bar');

  if (!fallbackEl || !sceneWrap || !uiEl || !barEl) {
    reportDiagnosticError('רכיבי המסך טרם נטענו במלואם — נסו ללחוץ על רענון', 'שגיאת טעינת דף');
    return;
  }

  diagnostics.boot();
  const audio = new GameAudio();
  diagnostics.setAudioStatusProvider(() => audio.getStatus());

  const showWebGLBlockedCard = (reason: string, err?: unknown) => {
    fallbackEl.innerHTML = '';
    const title = document.createElement('div');
    title.textContent = 'תצוגת התלת-ממד אינה זמינה בתצוגה זו';
    const detail = document.createElement('div');
    detail.className = 'fb-detail';
    detail.textContent =
      'כדי לשחק במיני-מיינקראפט עברי בחדות מלאה עם שמש וצללים אמיתיים, פתחו את המשחק ישירות בכרום או ספארי.';
    const openLink = document.createElement('a');
    openLink.className = 'fb-link';
    openLink.href = LIVE_URL;
    openLink.target = '_blank';
    openLink.rel = 'noopener';
    openLink.textContent = 'פתיחת המשחק בדפדפן';
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.textContent = 'רענון תצוגה';
    retryBtn.addEventListener('click', () => window.location.reload());
    fallbackEl.appendChild(title);
    fallbackEl.appendChild(detail);
    fallbackEl.appendChild(openLink);
    fallbackEl.appendChild(retryBtn);
    fallbackEl.hidden = false;
    reportDiagnosticError(err ?? reason, 'נדרש תלת-ממד חי');
  };

  const assets = createAssetBank();
  diagnostics.reportAssets(assets.getHealthStatus());
  const underClusters = generateUndersideClusters();

  let rig: ReturnType<typeof createSceneRig>;
  try {
    rig = createSceneRig(sceneWrap, assets, underClusters);
  } catch (err) {
    showWebGLBlockedCard(err instanceof Error ? err.message : String(err), err);
    return;
  }

  // ------- Game State -------
  const world = new Map<string, WorldCell>();
  const inv: Partial<Record<ItemId, number>> = {};
  const unlocked = new Set<string>();
  let furnaceState: FurnaceState = emptyFurnaceState();
  let selected: ItemId | null = null;
  let mode: GameMode = 'mine';
  let craftedFurnace = false;
  let peelLevel = 0;
  let worldDirty = true;
  let contextLost = false;
  let userAdjustedZoom = false;
  let springs: SpringAnim[] = [];
  let flashTimer = 0;
  let flashKey: string | null = null;
  let hoverKey: string | null = null;
  let highlightKey: string | null = null;
  let highlightNormal: THREE.Vector3 | null = null;
  let highlightOpacity = 0.24;
  let lastCrackleAt = 0;
  let mineHold: MineHoldState | null = null;

  const persist = () => {
    saveGameState({
      world,
      inv,
      selected,
      unlocked,
      craftedFurnace,
      muted: audio.isMuted(),
      furnace: furnaceState,
    });
  };

  // ------- Block Meshes & studio-sync Organic Details -------
  const blockGeo = new THREE.BoxGeometry(1, 1, 1);
  const blockGroup = new THREE.Group();
  rig.scene.add(blockGroup);

  type MeshKey = BlockId | 'furnace_lit';
  const MESH_KEYS: MeshKey[] = [...BLOCK_IDS, 'furnace_lit'];
  const meshes = {} as Record<MeshKey, THREE.InstancedMesh>;
  const instKeys = {} as Record<MeshKey, string[]>;
  const MAX_INST = ISLAND_SIZE * ISLAND_SIZE * ISLAND_MAX_H;

  for (const mk of MESH_KEYS) {
    const m = new THREE.InstancedMesh(blockGeo, assets.materials[mk], MAX_INST);
    m.count = 0;
    m.castShadow = mk !== 'glass';
    m.receiveShadow = true;
    m.frustumCulled = false;
    m.userData.meshKey = mk;
    meshes[mk] = m;
    instKeys[mk] = [];
    blockGroup.add(m);
  }

  // Tapered organic voxel underside (non-raycasted)
  const underGroup = new THREE.Group();
  const underGeo = new THREE.BoxGeometry(1, 1, 1);
  for (const c of underClusters) {
    const m = new THREE.Mesh(underGeo, assets.materials[c.kind]);
    m.position.set(c.x, c.y, c.z);
    m.scale.set(c.sx, c.sy, c.sz);
    m.receiveShadow = true;
    m.castShadow = true;
    underGroup.add(m);
  }
  rig.scene.add(underGroup);

  // Animated crystal spring pool + cliffside waterfall (studio-sync signature detail)
  const waterGroup = new THREE.Group();
  const waterGeo = new THREE.BoxGeometry(1, 1, 1);
  for (const seg of WATER_CASCADE_SEGMENTS) {
    const wm = new THREE.Mesh(waterGeo, assets.waterMat);
    wm.position.set(seg.x, seg.y, seg.z);
    wm.scale.set(seg.sx, seg.sy, seg.sz);
    wm.receiveShadow = true;
    waterGroup.add(wm);
  }
  rig.scene.add(waterGroup);

  // Meadow wildflowers resting on starter grass tiles (auto-hide when mined or covered)
  const flowerEntries: Array<{ coord: [number, number, number]; group: THREE.Group }> = [];
  const stemMat = new THREE.MeshStandardMaterial({ color: 0x3f8f34, roughness: 0.9, metalness: 0 });
  const stemGeo = new THREE.BoxGeometry(0.08, 0.28, 0.08);
  const headGeo = new THREE.BoxGeometry(0.24, 0.14, 0.24);
  const flowerGroup = new THREE.Group();
  for (const [fx, fy, fz] of FLOWER_SPOTS) {
    const [wx, wy, wz] = toWorldPos(fx, fy, fz);
    const fg = new THREE.Group();
    fg.position.set(wx, wy + 0.5, wz);
    const stem = new THREE.Mesh(stemGeo, stemMat);
    stem.position.y = 0.14;
    const head = new THREE.Mesh(headGeo, assets.flowerGoldMat);
    head.position.y = 0.31;
    head.castShadow = true;
    fg.add(stem, head);
    flowerGroup.add(fg);
    flowerEntries.push({ coord: [fx, fy, fz], group: fg });
  }
  rig.scene.add(flowerGroup);

  // Layer peel horizontal slice frame indicator
  const peelFrameGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(ISLAND_SIZE + 0.16, 0.04, ISLAND_SIZE + 0.16));
  const peelFrameMat = new THREE.LineBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.9 });
  const peelFrame = new THREE.LineSegments(peelFrameGeo, peelFrameMat);
  peelFrame.visible = false;
  rig.scene.add(peelFrame);

  // Selection wireframe outline + translucent face quad
  const hlWire = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1.03, 1.03, 1.03)),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 }),
  );
  hlWire.visible = false;
  rig.scene.add(hlWire);

  const hlFace = new THREE.Mesh(
    new THREE.PlaneGeometry(1.01, 1.01),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  hlFace.visible = false;
  rig.scene.add(hlFace);

  // Brief hit flash cube
  const flashCube = new THREE.Mesh(
    new THREE.BoxGeometry(1.04, 1.04, 1.04),
    new THREE.MeshBasicMaterial({
      color: 0xfff5d6,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    }),
  );
  flashCube.visible = false;
  rig.scene.add(flashCube);

  // 3D tumbling debris chips
  const MAX_CHIPS = 72;
  const chipGeo = new THREE.BoxGeometry(0.16, 0.16, 0.16);
  const chipMat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0.05 });
  const chipMesh = new THREE.InstancedMesh(chipGeo, chipMat, MAX_CHIPS);
  chipMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CHIPS * 3), 3);
  chipMesh.count = 0;
  chipMesh.frustumCulled = false;
  chipMesh.castShadow = true;
  rig.scene.add(chipMesh);
  let chips: ChipParticle[] = [];

  const tmpMat = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();
  const tmpPos = new THREE.Vector3();
  const tmpScale = new THREE.Vector3();
  const tmpAxisY = new THREE.Vector3(0, 1, 0);

  const getTopOccupiedY = (): number => {
    let top = 3;
    world.forEach((_cell, key) => {
      const [, y] = parseCoordKey(key);
      if (y > top) top = y;
    });
    return top;
  };

  const getMaxPeel = (): number => Math.max(0, getTopOccupiedY() - 1);

  const getCutoffY = (): number => {
    if (peelLevel <= 0) return ISLAND_MAX_H;
    return Math.max(1, getTopOccupiedY() - peelLevel);
  };

  const lightPositions: Array<[number, number, number]> = [];

  const rebuildWorldMeshes = () => {
    for (const mk of MESH_KEYS) {
      meshes[mk].count = 0;
      instKeys[mk].length = 0;
    }
    lightPositions.length = 0;

    const cutoffY = getCutoffY();
    const activeFurnace = furnaceState.active;

    world.forEach((cell, key) => {
      const [gx, gy, gz] = parseCoordKey(key);
      if (gy > cutoffY) return;

      const mk: MeshKey = cell.type === 'furnace' && activeFurnace ? 'furnace_lit' : cell.type;
      const m = meshes[mk];
      const [wx, wy, wz] = toWorldPos(gx, gy, gz);

      const sp = springs.find((s) => s.key === key);
      const sc = sp ? springScale(sp.elapsed / sp.duration) : 1;

      tmpPos.set(wx, wy, wz);
      tmpQuat.setFromAxisAngle(tmpAxisY, cell.rot * (Math.PI / 2));
      tmpScale.set(sc, sc, sc);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);

      const idx = m.count;
      m.setMatrixAt(idx, tmpMat);
      instKeys[mk][idx] = key;
      m.count = idx + 1;

      if (ITEMS[cell.type].emitsLight || (cell.type === 'furnace' && activeFurnace)) {
        if (lightPositions.length < 8) {
          lightPositions.push([wx, wy, wz]);
        }
      }
    });

    for (const mk of MESH_KEYS) {
      meshes[mk].instanceMatrix.needsUpdate = true;
      meshes[mk].computeBoundingSphere();
    }

    for (const f of flowerEntries) {
      const [fx, fy, fz] = f.coord;
      const baseCell = world.get(coordKey(fx, fy, fz));
      const aboveCell = world.get(coordKey(fx, fy + 1, fz));
      f.group.visible = Boolean(baseCell && baseCell.type === 'grass' && !aboveCell && fy <= cutoffY);
    }

    waterGroup.visible = cutoffY >= 3;

    if (peelLevel > 0) {
      const [, wy] = toWorldPos(0, cutoffY, 0);
      peelFrame.position.set(0, wy + 0.52, 0);
      peelFrame.visible = true;
    } else {
      peelFrame.visible = false;
    }

    rig.scene.updateMatrixWorld(true);
    rig.markShadowsDirty();
    worldDirty = false;
  };

  const spawnChips = (worldPt: [number, number, number], blockType: BlockId) => {
    const col = new THREE.Color(ITEMS[blockType].chipColor);
    for (let i = 0; i < 18; i++) {
      const shadeFactor = 0.8 + Math.random() * 0.4;
      const cc = col.clone().multiplyScalar(shadeFactor);
      chips.push({
        pos: new THREE.Vector3(
          worldPt[0] + (Math.random() - 0.5) * 0.72,
          worldPt[1] + (Math.random() - 0.35) * 0.72,
          worldPt[2] + (Math.random() - 0.5) * 0.72,
        ),
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 4.5,
          2.1 + Math.random() * 3.4,
          (Math.random() - 0.5) * 4.5,
        ),
        rot: new THREE.Euler(Math.random() * 3, Math.random() * 3, Math.random() * 3),
        rotVel: new THREE.Vector3(
          (Math.random() - 0.5) * 12,
          (Math.random() - 0.5) * 12,
          (Math.random() - 0.5) * 12,
        ),
        life: 0.55 + Math.random() * 0.35,
        maxLife: 0.85,
        color: cc,
      });
    }
    if (chips.length > MAX_CHIPS) chips = chips.slice(-MAX_CHIPS);
  };

  const updateChips = (dt: number) => {
    chips = chips.filter((c) => (c.life -= dt) > 0);
    for (let i = 0; i < chips.length; i++) {
      const c = chips[i];
      c.vel.y -= 14.5 * dt;
      c.pos.addScaledVector(c.vel, dt);
      c.rot.x += c.rotVel.x * dt;
      c.rot.y += c.rotVel.y * dt;
      c.rot.z += c.rotVel.z * dt;
      const s = Math.min(1, c.life * 2.6);
      tmpQuat.setFromEuler(c.rot);
      tmpScale.set(s, s, s);
      tmpMat.compose(c.pos, tmpQuat, tmpScale);
      chipMesh.setMatrixAt(i, tmpMat);
      chipMesh.setColorAt(i, c.color);
    }
    chipMesh.count = chips.length;
    chipMesh.instanceMatrix.needsUpdate = true;
    if (chipMesh.instanceColor) chipMesh.instanceColor.needsUpdate = true;
  };

  const showSelectionOutline = (key: string, normal: THREE.Vector3) => {
    const [gx, gy, gz] = parseCoordKey(key);
    const [wx, wy, wz] = toWorldPos(gx, gy, gz);
    hlWire.position.set(wx, wy, wz);
    hlWire.visible = true;

    hlFace.position.set(
      wx + normal.x * 0.506,
      wy + normal.y * 0.506,
      wz + normal.z * 0.506,
    );
    hlFace.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    hlFace.visible = true;
    highlightKey = key;
    highlightNormal = normal.clone();
  };

  const flashBlock = (key: string, normal?: THREE.Vector3) => {
    const [gx, gy, gz] = parseCoordKey(key);
    const [wx, wy, wz] = toWorldPos(gx, gy, gz);
    flashCube.position.set(wx, wy, wz);
    flashCube.visible = true;
    flashTimer = 0.16;
    flashKey = key;
    if (normal) showSelectionOutline(key, normal);
  };

  const countWorldBlocksOfType = (type: BlockId): number => {
    let n = 0;
    world.forEach((cell) => {
      if (cell.type === type) n++;
    });
    return n;
  };

  const hasPlacedTable = (): boolean => countWorldBlocksOfType('table') > 0;

  const hasFurnaceAccess = (): boolean =>
    craftedFurnace || (inv.furnace ?? 0) > 0 || countWorldBlocksOfType('furnace') > 0;

  const questBar = createQuestBar();

  const refreshProgressionUI = () => {
    const tableOnIsland = hasPlacedTable();
    hud.setCraftLabel(tableOnIsland);
    questBar.update({
      inv,
      hasPlacedTable: tableOnIsland,
      hasFurnaceAccess: hasFurnaceAccess(),
    });
  };

  const highlightFirstLog = () => {
    const preferred = coordKey(0, 4, 2);
    if (world.has(preferred) && world.get(preferred)!.type === 'log') {
      flashBlock(preferred, new THREE.Vector3(0, 1, 0));
      return;
    }
    for (const [k, cell] of world) {
      if (cell.type === 'log') {
        flashBlock(k, new THREE.Vector3(0, 1, 0));
        return;
      }
    }
  };

  const pickupFirstPlacedBlock = (type: BlockId): boolean => {
    for (const [key, cell] of world) {
      if (cell.type === type) {
        world.delete(key);
        worldDirty = true;
        changeInv(type, 1);
        audio.play(ITEMS[type].snd);
        hud.showToast(`נאסף ${ITEMS[type].he} לתרמיל`, 'info');
        persist();
        return true;
      }
    }
    return false;
  };

  const checkRecipeUnlocks = (notify: boolean) => {
    const tableOnIsland = hasPlacedTable();
    for (const r of RECIPES) {
      if (r.tier === 3 && !tableOnIsland) continue;
      if (unlocked.has(r.id)) continue;
      if (crafting.canCraftRecipe(r, true)) {
        unlocked.add(r.id);
        if (notify) {
          audio.chimeUnlock();
          hud.showToast(`📗 מתכון חדש נפתח: ${ITEMS[r.out].he}`, 'unlock');
        }
      }
    }
  };

  const changeInv = (id: ItemId, delta: number, silent = false) => {
    const next = (inv[id] ?? 0) + delta;
    if (next <= 0) {
      delete inv[id];
      if (selected === id) {
        const rem = Object.keys(inv) as ItemId[];
        selected = rem.length ? rem[0] : null;
      }
    } else {
      inv[id] = next;
      if (!selected) selected = id;
    }
    if (!silent) {
      checkRecipeUnlocks(true);
    }
    hud.renderHotbar(inv, selected);
    refreshProgressionUI();
    if (crafting.isOpen()) crafting.render();
    if (furnace.isOpen()) furnace.render();
    persist();
  };

  const projectToScreen = (wx: number, wy: number, wz: number): { x: number; y: number } => {
    const v = new THREE.Vector3(wx, wy, wz).project(rig.camera);
    const rect = rig.canvas.getBoundingClientRect();
    return {
      x: rect.left + ((v.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - v.y) / 2) * rect.height,
    };
  };

  const computeFacingRot = (): 0 | 1 | 2 | 3 => {
    const dx = rig.camera.position.x - rig.view.target.x;
    const dz = rig.camera.position.z - rig.view.target.z;
    if (Math.abs(dx) > Math.abs(dz)) {
      return dx >= 0 ? 1 : 3;
    }
    return dz >= 0 ? 0 : 2;
  };

  // ------- Raycasting -------
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  const pickAt = (clientX: number, clientY: number): PickHit | null => {
    const rect = rig.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, rig.camera);
    const hits = raycaster.intersectObjects(blockGroup.children, false);
    for (const h of hits) {
      if (h.instanceId === undefined || !h.face) continue;
      const mk = h.object.userData.meshKey as MeshKey;
      const key = instKeys[mk][h.instanceId];
      if (!key) continue;
      const cell = world.get(key);
      if (!cell) continue;
      const n = h.face.normal.clone();
      if (cell.rot !== 0) {
        n.applyAxisAngle(tmpAxisY, cell.rot * (Math.PI / 2));
      }
      n.set(Math.round(n.x), Math.round(n.y), Math.round(n.z));
      return { key, type: cell.type, normal: n, worldPoint: h.point.clone() };
    }
    return null;
  };

  const getMineDuration = (type: BlockId): number => {
    if (type === 'table' || type === 'furnace') return 0.65;
    if (type === 'log' || type === 'planks' || type === 'door') return 0.48;
    if (type === 'stone' || type === 'coal_ore' || type === 'iron_ore') {
      const tier = getPickaxeTier(inv);
      if (tier >= 3) return 0.34;
      if (tier === 2) return 0.46;
      return 0.62;
    }
    return 0.38;
  };

  const cancelMineHold = () => {
    mineHold = null;
    hud.setMineRing(false);
  };

  // ------- UI Controllers -------
  let healthPanel!: ReturnType<typeof createHealthPanel>;

  const hud = createHud(assets.iconURL, {
    onMode: (m) => {
      audio.unlock();
      mode = m;
      cancelMineHold();
      hud.setMode(m);
      audio.play('click');
    },
    onToggleCraft: () => {
      audio.unlock();
      if (crafting.isOpen()) {
        crafting.close();
        return;
      }
      if (!hasPlacedTable() && Object.keys(inv).length === 0) {
        audio.play('deny');
        questBar.pulse();
        highlightFirstLog();
        hud.showToast('חצבו תחילה גזע אלון מהעץ באי כדי להתחיל ביצירה', 'warn');
        return;
      }
      if (furnace.isOpen()) furnace.close();
      if (healthPanel?.isOpen()) healthPanel.close();
      crafting.open();
    },
    onToggleFurnace: () => {
      audio.unlock();
      if (!hasFurnaceAccess()) {
        audio.play('deny');
        questBar.pulse();
        hud.showToast('צרו תחילה תנור מ-8 בלוקי אבן בשולחן היצירה 🔥', 'warn');
        return;
      }
      if (crafting.isOpen()) crafting.close();
      if (healthPanel?.isOpen()) healthPanel.close();
      if (furnace.isOpen()) furnace.close();
      else furnace.open();
    },
    onPeelStep: () => {
      audio.unlock();
      const maxP = getMaxPeel();
      peelLevel = peelLevel >= maxP ? 0 : peelLevel + 1;
      hud.setPeelLevel(peelLevel);
      worldDirty = true;
      audio.play('click');
      if (peelLevel > 0) {
        hud.showToast(`קילוף שכבה פעיל (−${peelLevel})`, 'info');
      } else {
        hud.showToast('כל השכבות מוצגות', 'info');
      }
    },
    onPeelReset: () => {
      audio.unlock();
      peelLevel = 0;
      hud.setPeelLevel(0);
      worldDirty = true;
      audio.play('click');
    },
    onRotate: (dir) => {
      audio.unlock();
      rig.goal.theta += dir * (Math.PI / 4);
      audio.play('click');
    },
    onResetView: () => {
      audio.unlock();
      userAdjustedZoom = false;
      rig.resetView(sceneWrap.clientWidth, sceneWrap.clientHeight);
      audio.play('click');
    },
    onSelectItem: (id) => {
      audio.unlock();
      selected = id;
      audio.play('click');
      hud.renderHotbar(inv, selected);
      if (ITEMS[id].block && mode !== 'place') {
        mode = 'place';
        cancelMineHold();
        hud.setMode('place');
      }
      persist();
    },
    onToggleMute: () => {
      const next = !audio.isMuted();
      audio.setMuted(next);
      hud.setMuted(next);
      if (!next) {
        audio.unlock();
        audio.play('click');
      }
      persist();
    },
    onToggleMusic: () => {
      const playing = audio.toggleMusic();
      hud.setMusicPlaying(playing);
      hud.setMuted(audio.isMuted());
      hud.showToast(playing ? 'מוזיקת קלימבה רגועה הופעלה' : 'מוזיקת הרקע כובתה', 'info');
      persist();
    },
    onConfirmNewWorld: () => {
      audio.unlock();
      resetToNewWorld();
      audio.play('craft');
      hud.showToast('נוצר עולם חדש!', 'info');
    },
  });

  healthPanel = createHealthPanel({
    getTheme: () => rig.getTheme(),
    onThemeChange: (theme: AtmosphereTheme) => {
      rig.setTheme(theme);
      audio.setAtmosphere(theme);
    },
    onToast: (msg, tone) => hud.showToast(msg, tone),
    onClickSound: () => {
      audio.unlock();
      audio.play('click');
    },
  });

  const crafting = createCraftingUI(assets.iconURL, {
    getInv: () => inv,
    setInvDelta: (id, delta) => changeInv(id, delta, delta < 0),
    hasPlacedTable,
    onPickupPlacedTable: () => pickupFirstPlacedBlock('table'),
    onCrafted: (item, amount, recipeId) => {
      if (recipeId === 'furnace') {
        craftedFurnace = true;
      }
      changeInv(item, amount);
      if (recipeId === 'table') {
        selected = 'table';
        mode = 'place';
        hud.setMode('place');
        hud.renderHotbar(inv, selected);
        crafting.close();
        audio.chimeUnlock();
        hud.showToast('הניחו את שולחן היצירה על האי כדי לפתוח רשת 3×3!', 'unlock');
      } else if (recipeId === 'furnace') {
        selected = 'furnace';
        mode = 'place';
        hud.setMode('place');
        hud.renderHotbar(inv, selected);
        crafting.close();
        audio.chimeUnlock();
        hud.showToast('הניחו את התנור על האי כדי להתחיל התכת ברזל וזכוכית!', 'unlock');
      } else if (recipeId === 'wpick' || recipeId === 'spick' || recipeId === 'ipick') {
        mode = 'mine';
        hud.setMode('mine');
        audio.chimeUnlock();
      }
      refreshProgressionUI();
      persist();
    },
    onSound: (kind) => audio.play(kind),
    onToast: (msg, tone) => hud.showToast(msg, tone),
    onVisibilityChange: (open) => hud.setCraftOpen(open),
  });

  const furnace = createFurnaceUI(assets.iconURL, {
    getState: () => furnaceState,
    getInv: () => inv,
    setInvDelta: (id, delta) => changeInv(id, delta),
    hasPlacedFurnace: () => countWorldBlocksOfType('furnace') > 0,
    onPickupPlacedFurnace: () => pickupFirstPlacedBlock('furnace'),
    onStateChanged: () => {
      worldDirty = true;
      hud.setFurnaceActive(furnaceState.active);
      refreshProgressionUI();
      persist();
    },
    onSound: (kind) => audio.play(kind),
    onToast: (msg, tone) => hud.showToast(msg, tone),
    onVisibilityChange: (open) => hud.setFurnaceOpen(open),
  });

  const resetToNewWorld = () => {
    clearGameState();
    cancelMineHold();
    crafting.clearGridToInv();
    crafting.close();
    furnace.close();
    world.clear();
    const fresh = generateStarterIsland();
    fresh.forEach((cell, key) => world.set(key, cell));
    for (const k of Object.keys(inv) as ItemId[]) delete inv[k];
    unlocked.clear();
    selected = null;
    craftedFurnace = false;
    furnaceState = emptyFurnaceState();
    peelLevel = 0;
    springs = [];
    chips = [];
    mode = 'mine';
    hud.setMode('mine');
    hud.setPeelLevel(0);
    hud.setFurnaceActive(false);
    hud.renderHotbar(inv, selected);
    refreshProgressionUI();
    userAdjustedZoom = false;
    rig.resetView(sceneWrap.clientWidth, sceneWrap.clientHeight);
    worldDirty = true;
    persist();
  };

  // ------- World Interaction -------
  const executeMineBlock = (key: string, normal: THREE.Vector3) => {
    const cell = world.get(key);
    if (!cell) return;
    const def = ITEMS[cell.type];
    const need = def.need ?? 0;
    if (getPickaxeTier(inv) < need) {
      audio.play('deny');
      flashBlock(key, normal);
      hud.showToast(`צריך ${requiredPickaxeName(need as 1 | 2)} כדי לחצוב ${def.he}`, 'warn');
      return;
    }

    const [gx, gy, gz] = parseCoordKey(key);
    world.delete(key);
    worldDirty = true;
    const wp = toWorldPos(gx, gy, gz);
    spawnChips(wp, cell.type);
    flashBlock(key);
    audio.play(def.snd);

    const dropId: ItemId = def.drop ?? cell.type;
    const scr = projectToScreen(wp[0], wp[1] + 0.5, wp[2]);
    hud.spawnPickup(scr.x, scr.y, dropId, 1);
    changeInv(dropId, 1);
  };

  const handleTapOnCanvas = (clientX: number, clientY: number) => {
    audio.unlock();
    const hit = pickAt(clientX, clientY);
    if (!hit) return;

    const [gx, gy, gz] = parseCoordKey(hit.key);
    const cell = world.get(hit.key);
    if (!cell) return;

    if (mode === 'mine') {
      if (cell.type === 'table') {
        if (furnace.isOpen()) furnace.close();
        if (healthPanel.isOpen()) healthPanel.close();
        crafting.open();
        return;
      }
      if (cell.type === 'furnace') {
        if (crafting.isOpen()) crafting.close();
        if (healthPanel.isOpen()) healthPanel.close();
        furnace.open();
        return;
      }
      executeMineBlock(hit.key, hit.normal);
      return;
    }

    // Place mode
    if (!selected) {
      audio.play('deny');
      hud.showToast('בחרו בלוק בתרמיל להנחה', 'warn');
      return;
    }
    const selDef = ITEMS[selected];
    if (!selDef.block) {
      audio.play('deny');
      hud.showToast(`${selDef.he} אינו בלוק שאפשר להניח`, 'warn');
      return;
    }

    const nx = gx + hit.normal.x;
    const ny = gy + hit.normal.y;
    const nz = gz + hit.normal.z;
    if (!inBounds(nx, ny, nz)) {
      audio.play('deny');
      hud.showToast('מחוץ לגבולות האי', 'warn');
      return;
    }
    const newKey = coordKey(nx, ny, nz);
    if (world.has(newKey)) return;

    const placeType = selected as BlockId;
    const rot = ITEMS[placeType].directional ? computeFacingRot() : 0;
    world.set(newKey, { type: placeType, rot });
    springs.push({ key: newKey, elapsed: 0, duration: 0.22 });
    worldDirty = true;
    audio.play('place');
    audio.play(selDef.snd);
    flashBlock(newKey, hit.normal);

    const wp = toWorldPos(nx, ny, nz);
    if (placeType === 'table' || placeType === 'furnace') {
      rig.spawnSparkle(new THREE.Vector3(wp[0], wp[1] + 0.45, wp[2]), placeType === 'table' ? 0xffe08a : 0xffb156, 18);
      audio.chimeUnlock();
      if (placeType === 'table') {
        hud.showToast('שולחן היצירה הונח! הקישו עליו לפתיחת יצירה 3×3', 'unlock');
      } else {
        hud.showToast('התנור הונח! הקישו עליו להתכת ברזל וזכוכית', 'unlock');
      }
    } else if (placeType === 'lantern') {
      rig.spawnSparkle(new THREE.Vector3(wp[0], wp[1] + 0.4, wp[2]), 0xffe7a8, 12);
    }

    if (peelLevel > 0 && ny > getCutoffY()) {
      peelLevel = 0;
      hud.setPeelLevel(0);
    }
    changeInv(placeType, -1);
    if (placeType === 'table') {
      checkRecipeUnlocks(true);
    }
  };

  // ------- Touch & Mouse Camera Controls (Natural Hold-to-Mine + Zero 650ms Timeout) -------
  const canvas = rig.canvas;
  interface PtrState {
    x: number;
    y: number;
    sx: number;
    sy: number;
    lastSeen: number;
    btn: number;
    pointerType: string;
  }
  const ptrs = new Map<number, PtrState>();
  let gesture: {
    pinch: boolean;
    moved: boolean;
    actionDone: boolean;
    d: number;
    mx: number;
    my: number;
  } | null = null;

  const safeSetPointerCapture = (pointerId: number) => {
    try {
      canvas.setPointerCapture?.(pointerId);
    } catch {
      // Ignore WebKit multi-touch pointer capture quirks
    }
  };

  const safeReleasePointerCapture = (pointerId: number) => {
    try {
      if (canvas.hasPointerCapture?.(pointerId)) {
        canvas.releasePointerCapture?.(pointerId);
      }
    } catch {
      // Ignore
    }
  };

  const pruneStaleTouchPointers = (now: number) => {
    for (const [id, st] of ptrs) {
      if (st.pointerType === 'touch' && now - st.lastSeen > 4000) {
        ptrs.delete(id);
      }
    }
  };

  const pinchStats = () => {
    const arr = Array.from(ptrs.values());
    if (arr.length < 2) return { d: 0, mx: 0, my: 0 };
    const d = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
    const mx = (arr[0].x + arr[1].x) / 2;
    const my = (arr[0].y + arr[1].y) / 2;
    return {
      d: Number.isFinite(d) ? d : 0,
      mx: Number.isFinite(mx) ? mx : 0,
      my: Number.isFinite(my) ? my : 0,
    };
  };

  const panByPixels = (dx: number, dy: number) => {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if (!Number.isFinite(rig.view.zoom) || rig.view.zoom <= 0) return;
    const right = new THREE.Vector3(Math.cos(rig.view.theta), 0, -Math.sin(rig.view.theta));
    const fwd = new THREE.Vector3(Math.sin(rig.view.theta), 0, Math.cos(rig.view.theta));
    rig.goal.target.addScaledVector(right, -dx / rig.view.zoom);
    rig.goal.target.addScaledVector(fwd, (-dy / rig.view.zoom / Math.max(0.3, Math.cos(rig.view.phi))) * 0.7);
    rig.goal.target.x = Math.max(-7, Math.min(7, rig.goal.target.x));
    rig.goal.target.z = Math.max(-7, Math.min(7, rig.goal.target.z));
  };

  const onPointerDown = (e: PointerEvent) => {
    try {
      audio.unlock();
      const now = performance.now();
      pruneStaleTouchPointers(now);

      ptrs.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
        sx: e.clientX,
        sy: e.clientY,
        lastSeen: now,
        btn: e.button,
        pointerType: e.pointerType || 'touch',
      });

      safeSetPointerCapture(e.pointerId);

      if (ptrs.size >= 2) {
        cancelMineHold();
        const ps = pinchStats();
        gesture = { pinch: true, moved: true, actionDone: false, d: ps.d, mx: ps.mx, my: ps.my };
        return;
      }

      gesture = { pinch: false, moved: false, actionDone: false, d: 0, mx: 0, my: 0 };

      // Begin natural hold-to-mine ring on mine mode (no 650ms cancellation!)
      if (
        mode === 'mine' &&
        e.button !== 2 &&
        !crafting.isOpen() &&
        !furnace.isOpen() &&
        !healthPanel.isOpen()
      ) {
        const hit = pickAt(e.clientX, e.clientY);
        if (hit) {
          const def = ITEMS[hit.type];
          const isWorkstation = hit.type === 'table' || hit.type === 'furnace';
          const need = def.need ?? 0;
          if (isWorkstation || getPickaxeTier(inv) >= need) {
            mineHold = {
              pointerId: e.pointerId,
              key: hit.key,
              type: hit.type,
              normal: hit.normal.clone(),
              x: e.clientX,
              y: e.clientY,
              elapsed: 0,
              duration: getMineDuration(hit.type),
              ticked: false,
              isWorkstation,
            };
            showSelectionOutline(hit.key, hit.normal);
            hud.setMineRing(
              true,
              e.clientX,
              e.clientY,
              0.04,
              isWorkstation ? `פירוק ${def.he}` : def.he,
            );
          } else {
            cancelMineHold();
          }
        }
      }
    } catch (err) {
      ptrs.clear();
      gesture = null;
      cancelMineHold();
      reportDiagnosticError(err, 'שגיאת מגע בהתחלת לחיצה');
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    try {
      const p = ptrs.get(e.pointerId);
      if (!p || !gesture) {
        if (e.pointerType === 'mouse' && !crafting.isOpen() && !furnace.isOpen() && !healthPanel.isOpen()) {
          const hit = pickAt(e.clientX, e.clientY);
          if (hit) {
            hoverKey = hit.key;
            showSelectionOutline(hit.key, hit.normal);
          } else {
            hoverKey = null;
            highlightKey = null;
            highlightNormal = null;
            hlWire.visible = false;
            hlFace.visible = false;
          }
        }
        return;
      }

      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      p.lastSeen = performance.now();

      if (gesture.pinch && ptrs.size >= 2) {
        cancelMineHold();
        const ps = pinchStats();
        if (gesture.d > 1 && ps.d > 1) {
          const nextZoom = (rig.goal.zoom * ps.d) / gesture.d;
          if (Number.isFinite(nextZoom)) {
            userAdjustedZoom = true;
            rig.goal.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
          }
        }
        if (gesture.d > 0) {
          panByPixels(ps.mx - gesture.mx, ps.my - gesture.my);
        }
        gesture.d = ps.d;
        gesture.mx = ps.mx;
        gesture.my = ps.my;
        return;
      }

      if (!gesture.moved && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) >= DRAG_THRESHOLD_PX) {
        gesture.moved = true;
        cancelMineHold();
      }
      if (gesture.moved) {
        if (p.btn === 2 || e.shiftKey) {
          panByPixels(dx, dy);
        } else if (Number.isFinite(dx) && Number.isFinite(dy)) {
          rig.goal.theta -= dx * 0.008;
          rig.goal.phi = Math.max(MIN_POLAR, Math.min(MAX_POLAR, rig.goal.phi - dy * 0.006));
        }
      } else if (mineHold && mineHold.pointerId === e.pointerId) {
        mineHold.x = e.clientX;
        mineHold.y = e.clientY;
      }
    } catch (err) {
      ptrs.clear();
      gesture = null;
      cancelMineHold();
      reportDiagnosticError(err, 'שגיאת מגע בזמן גרירה');
    }
  };

  const endPointer = (e: PointerEvent) => {
    try {
      const p = ptrs.get(e.pointerId);
      if (!p) return;
      ptrs.delete(e.pointerId);
      safeReleasePointerCapture(e.pointerId);

      const wasCleanTap =
        gesture !== null &&
        !gesture.pinch &&
        !gesture.moved &&
        !gesture.actionDone &&
        e.type === 'pointerup';

      if (mineHold && mineHold.pointerId === e.pointerId) {
        cancelMineHold();
      }

      if (ptrs.size === 0) {
        gesture = null;
      } else if (gesture?.pinch) {
        gesture = { pinch: false, moved: true, actionDone: false, d: 0, mx: 0, my: 0 };
      }

      if (wasCleanTap) {
        const tapX = Number.isFinite(e.clientX) ? e.clientX : p.x;
        const tapY = Number.isFinite(e.clientY) ? e.clientY : p.y;
        handleTapOnCanvas(tapX, tapY);
      }
    } catch (err) {
      ptrs.clear();
      gesture = null;
      cancelMineHold();
      reportDiagnosticError(err, 'שגיאת מגע בסיום לחיצה');
    }
  };

  const resetAllPointers = () => {
    ptrs.clear();
    gesture = null;
    cancelMineHold();
  };

  const clearLingeringTouchPointers = (e: TouchEvent) => {
    if (e.touches.length === 0) {
      window.setTimeout(() => {
        for (const [id, st] of ptrs) {
          if (st.pointerType === 'touch') ptrs.delete(id);
        }
        if (ptrs.size === 0) {
          gesture = null;
          cancelMineHold();
        }
      }, 0);
    }
  };

  const onContextMenu = (e: MouseEvent) => e.preventDefault();
  const onTouchMove = (e: TouchEvent) => e.preventDefault();
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    userAdjustedZoom = true;
    rig.goal.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, rig.goal.zoom * Math.exp(-e.deltaY * 0.0014)));
  };
  const onGesturePrevent = (e: Event) => e.preventDefault();

  const onWebGLContextLost = (e: Event) => {
    e.preventDefault();
    contextLost = true;
    cancelMineHold();
    rig.setContextLostFlag(true);
    diagnostics.add('error', 'ההקשר הגרפי אבד — ממתין לשחזור תלת-ממד');
  };

  const onWebGLContextRestored = () => {
    contextLost = false;
    rig.setContextLostFlag(false);
    fallbackEl.hidden = true;
    assets.markNeedsUpdate();
    rig.markTexturesNeedsUpdate();
    worldDirty = true;
    syncResize(true);
    diagnostics.add('info', 'ההקשר הגרפי שוחזר — תלת-ממד חי פעיל');
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('contextmenu', onContextMenu);
  canvas.addEventListener('touchmove', onTouchMove, { passive: false });
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('gesturestart', onGesturePrevent);
  canvas.addEventListener('gesturechange', onGesturePrevent);
  canvas.addEventListener('webglcontextlost', onWebGLContextLost, false);
  canvas.addEventListener('webglcontextrestored', onWebGLContextRestored, false);

  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', endPointer);
  window.addEventListener('touchend', clearLingeringTouchPointers, { passive: true });
  window.addEventListener('touchcancel', clearLingeringTouchPointers, { passive: true });
  window.addEventListener('blur', resetAllPointers);

  const onPageHide = () => {
    cancelMineHold();
    rig.releaseContext();
  };
  window.addEventListener('pagehide', onPageHide);

  // ------- Restore Saved State or Generate Starter Island -------
  const saved = loadGameState();
  if (saved) {
    for (const [key, type, rot] of saved.blocks) {
      if (type in ITEMS) world.set(key, { type, rot });
    }
    for (const [id, count] of Object.entries(saved.inv)) {
      if (id in ITEMS && (count ?? 0) > 0) inv[id as ItemId] = count;
    }
    selected =
      saved.selected && (inv[saved.selected] ?? 0) > 0
        ? saved.selected
        : ((Object.keys(inv)[0] as ItemId | undefined) ?? null);
    saved.unlocked.forEach((id) => unlocked.add(id));
    craftedFurnace = saved.craftedFurnace;
    audio.setMuted(saved.muted);
    furnaceState = saved.furnace;
  } else {
    const fresh = generateStarterIsland();
    fresh.forEach((cell, key) => world.set(key, cell));
    checkRecipeUnlocks(false);
  }

  hud.setMuted(audio.isMuted());
  hud.setMusicPlaying(audio.isMusicPlaying());
  hud.setMode(mode);
  hud.setPeelLevel(peelLevel);
  hud.setFurnaceActive(furnaceState.active);
  hud.renderHotbar(inv, selected);
  refreshProgressionUI();
  worldDirty = true;

  // ------- ResizeObserver & Immediate Synchronous Re-Render -------
  const springSnapshots: Array<{ key: string; scale: number }> = [];
  const chipSnapshots: RenderChipItem[] = [];
  const buildFrameInput = (timeSec: number): FrameRenderInput | undefined => {
    if (rig.backend !== 'software3d') return undefined;
    springSnapshots.length = 0;
    for (let i = 0; i < springs.length; i++) {
      const s = springs[i];
      springSnapshots.push({ key: s.key, scale: springScale(s.elapsed / s.duration) });
    }
    chipSnapshots.length = 0;
    for (let i = 0; i < chips.length; i++) {
      const c = chips[i];
      chipSnapshots.push({
        x: c.pos.x,
        y: c.pos.y,
        z: c.pos.z,
        size: 0.16 * Math.min(1, c.life * 2.6),
        color: c.color,
      });
    }
    return {
      world,
      springs: springSnapshots,
      chips: chipSnapshots,
      lightPositions,
      cutoffY: getCutoffY(),
      peelLevel,
      furnaceActive: furnaceState.active,
      highlightKey,
      highlightNormal,
      highlightOpacity,
      flashKey,
      timeSec,
    };
  };

  let lastSizeKey = '';
  const syncResize = (forceRender = false) => {
    const cw = sceneWrap.clientWidth;
    const ch = sceneWrap.clientHeight;
    if (cw < 8 || ch < 8) return;
    const sizeKey = `${cw}x${ch}`;
    const changed = sizeKey !== lastSizeKey;
    if (changed || forceRender) {
      lastSizeKey = sizeKey;
      const resized = rig.resize(cw, ch, !userAdjustedZoom);
      if (resized && !contextLost && !document.hidden) {
        if (worldDirty) rebuildWorldMeshes();
        rig.renderScene(buildFrameInput(performance.now() * 0.001));
      }
    }
  };

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => syncResize(true));
    resizeObserver.observe(sceneWrap);
  }
  const onViewportResize = () => syncResize(true);
  window.addEventListener('resize', onViewportResize);
  window.visualViewport?.addEventListener('resize', onViewportResize);
  syncResize(true);

  // ------- Animation Loop -------
  let lastTime = performance.now();
  let frames = 0;

  const loop = (now: number) => {
    const rawDt = Math.max(0.001, (now - lastTime) / 1000);
    const dt = Math.min(0.05, rawDt);
    const camDt = Math.min(0.25, rawDt);
    lastTime = now;
    const tSec = now * 0.001;

    if (document.hidden) {
      requestAnimationFrame(loop);
      return;
    }

    frames++;
    syncResize(false);

    if (contextLost || sceneWrap.clientWidth < 8 || sceneWrap.clientHeight < 8) {
      requestAnimationFrame(loop);
      return;
    }

    // Advance natural hold-to-mine progress ring
    if (mineHold && gesture && !gesture.moved && !gesture.pinch && !gesture.actionDone) {
      mineHold.elapsed += dt;
      const prog = Math.min(1, mineHold.elapsed / mineHold.duration);
      const def = ITEMS[mineHold.type];
      hud.setMineRing(
        true,
        mineHold.x,
        mineHold.y,
        prog,
        mineHold.isWorkstation ? `פירוק ${def.he}` : def.he,
      );
      if (!mineHold.ticked && prog >= 0.45) {
        mineHold.ticked = true;
        audio.mineTick(def.snd);
        flashBlock(mineHold.key, mineHold.normal);
      }
      if (prog >= 1) {
        const done = mineHold;
        gesture.actionDone = true;
        cancelMineHold();
        executeMineBlock(done.key, done.normal);
      }
    }

    if (springs.length > 0) {
      for (const s of springs) s.elapsed += dt;
      springs = springs.filter((s) => s.elapsed < s.duration);
      worldDirty = true;
    }

    const furnaceChanged = furnace.tick(dt);
    if (furnaceChanged) {
      hud.setFurnaceActive(furnaceState.active);
      worldDirty = true;
    }
    if (furnaceState.active && tSec - lastCrackleAt > 1.2) {
      lastCrackleAt = tSec;
      audio.play('furnace');
    }

    if (worldDirty) rebuildWorldMeshes();

    rig.stepCamera(camDt);
    assets.update(tSec, rig.getLanternBoost());
    rig.updateAtmosphere(tSec, dt);
    rig.updateDust(tSec);
    rig.updateLights(lightPositions, tSec);

    if (flashTimer > 0) {
      flashTimer -= dt;
      flashCube.visible = flashTimer > 0;
      if (flashTimer <= 0) {
        flashKey = null;
        if (!hoverKey && !mineHold) {
          highlightKey = null;
          highlightNormal = null;
          hlWire.visible = false;
          hlFace.visible = false;
        }
      }
    } else if (hlFace.visible) {
      highlightOpacity = 0.16 + Math.sin(tSec * 5.2) * 0.08;
      (hlFace.material as THREE.MeshBasicMaterial).opacity = highlightOpacity;
    }

    if (chips.length > 0 || chipMesh.count > 0) {
      updateChips(dt);
    }

    rig.renderScene(buildFrameInput(tSec));
    requestAnimationFrame(loop);
  };

  requestAnimationFrame(loop);
  fallbackEl.hidden = true;

  // Diagnostic hook for automated Playwright WebGL2 + WebGL-blocked QA
  (window as unknown as Record<string, unknown>).__game = {
    inv,
    world,
    get backend() {
      return rig.backend;
    },
    get theme() {
      return rig.getTheme();
    },
    get mineHoldActive() {
      return mineHold !== null;
    },
    get grid() {
      return crafting.grid;
    },
    get furnace() {
      return furnaceState;
    },
    get mode() {
      return mode;
    },
    get selected() {
      return selected;
    },
    get peelLevel() {
      return peelLevel;
    },
    get unlocked() {
      return Array.from(unlocked);
    },
    get craftedFurnace() {
      return craftedFurnace;
    },
    get contextLost() {
      return contextLost;
    },
    get storageMode() {
      return getStorageMode();
    },
    get frames() {
      return frames;
    },
    get hasPlacedTable() {
      return hasPlacedTable();
    },
    get view() {
      return {
        theta: rig.goal.theta,
        phi: rig.goal.phi,
        zoom: rig.goal.zoom,
        target: rig.goal.target.toArray(),
      };
    },
    get cameraSettled() {
      return (
        Math.abs(rig.view.theta - rig.goal.theta) < 0.005 &&
        Math.abs(rig.view.phi - rig.goal.phi) < 0.005 &&
        Math.abs(rig.view.zoom - rig.goal.zoom) < 0.05 &&
        rig.view.target.distanceTo(rig.goal.target) < 0.01
      );
    },
    get gpuConfig() {
      return rig.getGpuConfig();
    },
    sampleColors() {
      if (!contextLost && worldDirty) rebuildWorldMeshes();
      return rig.sampleColors(buildFrameInput(performance.now() * 0.001));
    },
    screenOf(gx: number, gy: number, gz: number, n?: [number, number, number]) {
      const [wx, wy, wz] = toWorldPos(gx, gy, gz);
      return projectToScreen(
        wx + (n ? n[0] * 0.5 : 0),
        wy + (n ? n[1] * 0.5 : 0),
        wz + (n ? n[2] * 0.5 : 0),
      );
    },
    pickAt(x: number, y: number) {
      const h = pickAt(x, y);
      if (!h) return null;
      return {
        key: h.key,
        type: h.type,
        normal: [h.normal.x, h.normal.y, h.normal.z],
      };
    },
    dispose() {
      cancelMineHold();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', endPointer);
      canvas.removeEventListener('pointercancel', endPointer);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('gesturestart', onGesturePrevent);
      canvas.removeEventListener('gesturechange', onGesturePrevent);
      canvas.removeEventListener('webglcontextlost', onWebGLContextLost, false);
      canvas.removeEventListener('webglcontextrestored', onWebGLContextRestored, false);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', onViewportResize);
      window.visualViewport?.removeEventListener('resize', onViewportResize);
      window.removeEventListener('pointerup', endPointer);
      window.removeEventListener('pointercancel', endPointer);
      window.removeEventListener('touchend', clearLingeringTouchPointers);
      window.removeEventListener('touchcancel', clearLingeringTouchPointers);
      window.removeEventListener('blur', resetAllPointers);
      window.removeEventListener('pagehide', onPageHide);
      healthPanel.dispose();
      audio.dispose();
      stemMat.dispose();
      stemGeo.dispose();
      headGeo.dispose();
      waterGeo.dispose();
      assets.dispose();
      rig.dispose();
    },
  };
}

function startWhenDomReady(): void {
  const run = () => {
    try {
      boot();
    } catch (err) {
      reportDiagnosticError(err, 'שגיאה באתחול המשחק');
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', run, { once: true });
  } else {
    run();
  }
}

startWhenDomReady();
