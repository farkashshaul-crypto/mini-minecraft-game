/**
 * Studio-Grade True-3D Orthographic Voxel Software Rasterizer (DPR 2.0)
 * Used ONLY when the host WebView blocks WebGL context creation completely
 * (e.g. Antigravity's embedded [ Code | Preview ] pane on iPad mini).
 *
 * Features full parity with the WebGL2 studio-sync scene:
 * - True Orthographic projection from THREE.OrthographicCamera
 * - Retina pixelRatio up to 2.0 (never capped at 1.5)
 * - 16-level warm-sun / cool-sky shaded 64×64 texture cache
 * - Real angled 3D sun cast shadows (4×4 sub-tile shadow grid on top faces + side-face ray march)
 * - Rear-sky drifting 3D voxel clouds (never cross in front of the island)
 * - Animated scrolling waterfall, meadow wildflowers, tapered underside, sparkles, dust motes,
 *   tumbling 3D chips, hit flash, face selection outline, and layer-peel slice indicator.
 */
import * as THREE from 'three';
import type { BlockId, WorldCell } from '../types.ts';
import type { AssetBank } from './textures.ts';
import {
  FLOWER_SPOTS,
  ISLAND_HALF,
  ISLAND_MAX_H,
  ISLAND_SIZE,
  WATER_CASCADE_SEGMENTS,
  coordKey,
  parseCoordKey,
  toWorldPos,
  type UnderCluster,
} from '../game/worldGen.ts';

export interface RenderChipItem {
  x: number;
  y: number;
  z: number;
  size: number;
  color: THREE.Color;
}

export interface RenderSparkleItem {
  x: number;
  y: number;
  z: number;
  scale: number;
  color: THREE.Color;
}

export interface RenderCloudItem {
  ang: number;
  radius: number;
  y: number;
  scale: number;
  opacity: number;
}

export interface SoftwareRenderSnapshot {
  world: Map<string, WorldCell>;
  springs: Array<{ key: string; scale: number }>;
  chips: RenderChipItem[];
  sparkles: RenderSparkleItem[];
  lightPositions: Array<[number, number, number]>;
  cutoffY: number;
  peelLevel: number;
  furnaceActive: boolean;
  dustPositions: Float32Array;
  highlightKey: string | null;
  highlightNormal: THREE.Vector3 | null;
  highlightOpacity: number;
  flashKey: string | null;
  timeSec: number;
  skyTopColor: THREE.Color;
  horizonColor: THREE.Color;
  sunDir: THREE.Vector3;
  hemiInt: number;
  sunInt: number;
  rimInt: number;
  lanternBoost: number;
  cloudColor: THREE.Color;
  clouds: RenderCloudItem[];
}

interface FaceDef {
  idx: 0 | 1 | 2 | 3 | 4 | 5;
  n: [number, number, number];
  a: [number, number, number];
  b: [number, number, number];
  c: [number, number, number];
}

// Local cube faces matching Three.js BoxGeometry UV & material order:
// 0:+X, 1:-X, 2:+Y, 3:-Y, 4:+Z (front), 5:-Z
const LOCAL_FACES: readonly FaceDef[] = [
  { idx: 0, n: [1, 0, 0], a: [0.5, 0.5, 0.5], b: [0.5, 0.5, -0.5], c: [0.5, -0.5, 0.5] },
  { idx: 1, n: [-1, 0, 0], a: [-0.5, 0.5, -0.5], b: [-0.5, 0.5, 0.5], c: [-0.5, -0.5, -0.5] },
  { idx: 2, n: [0, 1, 0], a: [-0.5, 0.5, -0.5], b: [0.5, 0.5, -0.5], c: [-0.5, 0.5, 0.5] },
  { idx: 3, n: [0, -1, 0], a: [-0.5, -0.5, 0.5], b: [0.5, -0.5, 0.5], c: [-0.5, -0.5, -0.5] },
  { idx: 4, n: [0, 0, 1], a: [-0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [-0.5, -0.5, 0.5] },
  { idx: 5, n: [0, 0, -1], a: [0.5, 0.5, -0.5], b: [-0.5, 0.5, -0.5], c: [0.5, -0.5, -0.5] },
];

const BOX_CORNERS: ReadonlyArray<[number, number, number]> = [
  [-0.5, -0.5, -0.5],
  [0.5, -0.5, -0.5],
  [0.5, 0.5, -0.5],
  [-0.5, 0.5, -0.5],
  [-0.5, -0.5, 0.5],
  [0.5, -0.5, 0.5],
  [0.5, 0.5, 0.5],
  [-0.5, 0.5, 0.5],
];

const BOX_EDGES: ReadonlyArray<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 0],
  [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

const CLOUD_PUFF_BOXES: ReadonlyArray<[number, number, number, number, number, number]> = [
  [0, 0, 0, 3.2, 0.56, 1.7],
  [0.88, 0.38, 0.12, 1.8, 0.46, 1.25],
  [-0.95, 0.28, -0.08, 1.5, 0.4, 1.15],
];

const RIM_DIR = new THREE.Vector3(-13, 10, -14).normalize();
const TEX_SIZE = 64;
const SHADE_LEVELS = 16;
const SHADE_MIN = 0.42;
const SHADE_MAX = 1.26;
const SHADOW_STEPS = [0.6, 1.2, 1.8, 2.4, 3.2, 4.0, 5.0, 6.0] as const;

function rotY(v: [number, number, number], rot: 0 | 1 | 2 | 3): [number, number, number] {
  const [x, y, z] = v;
  if (rot === 1) return [z, y, -x];
  if (rot === 2) return [-x, y, -z];
  if (rot === 3) return [-z, y, x];
  return [x, y, z];
}

function occIdx(gx: number, gy: number, gz: number): number {
  return ((gx + ISLAND_HALF) * ISLAND_MAX_H + gy) * ISLAND_SIZE + (gz + ISLAND_HALF);
}

interface DrawEntry {
  kind: 'block' | 'chip' | 'water' | 'flower' | 'sparkle';
  depth: number;
  wx: number;
  wy: number;
  wz: number;
  gx: number;
  gy: number;
  gz: number;
  sx: number;
  sy: number;
  sz: number;
  cell?: WorldCell;
  scale: number;
  chip?: RenderChipItem;
  sparkle?: RenderSparkleItem;
}

interface UnderEntry {
  depth: number;
  cluster: UnderCluster;
}

export class StudioSoftware3DRenderer {
  public readonly domElement: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly assets: AssetBank;
  private pixelRatio = 2.0;
  private width = 1;
  private height = 1;
  private vpMat = new THREE.Matrix4();
  private sortedUnder: UnderEntry[] = [];
  private drawList: DrawEntry[] = [];
  private springMap = new Map<string, number>();
  private occGrid = new Uint8Array(ISLAND_SIZE * ISLAND_MAX_H * ISLAND_SIZE);
  private shadeCache = new WeakMap<HTMLCanvasElement, Array<HTMLCanvasElement | undefined>>();
  private waterScrollCanvas: HTMLCanvasElement;
  private waterScrollCtx: CanvasRenderingContext2D;
  private lastWaterRow = -1;
  private shadowRow = new Uint8Array(4);

  // Reusable colors
  private flowerStemCol = new THREE.Color(0x3f8f34);
  private flowerHeadCol = new THREE.Color(0xf2c95a);

  // Affine projection coefficients (world -> backing-buffer pixels)
  private pxX = 0;
  private pxY = 0;
  private pxZ = 0;
  private pxO = 0;
  private pyX = 0;
  private pyY = 0;
  private pyZ = 0;
  private pyO = 0;

  constructor(assets: AssetBank, underClusters: UnderCluster[], existingCanvas?: HTMLCanvasElement) {
    this.domElement = existingCanvas ?? document.createElement('canvas');
    const ctx = this.domElement.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('לא ניתן לאתחל קנבס דו-ממדי לתצוגת התלת-ממד');
    }
    this.ctx = ctx;
    this.assets = assets;
    this.sortedUnder = underClusters.map((cluster) => ({ depth: 0, cluster }));

    this.waterScrollCanvas = document.createElement('canvas');
    this.waterScrollCanvas.width = TEX_SIZE;
    this.waterScrollCanvas.height = TEX_SIZE;
    this.waterScrollCtx = this.waterScrollCanvas.getContext('2d')!;
  }

  public setPixelRatio(pr: number): void {
    this.pixelRatio = Math.max(1, Math.min(2.0, pr || 1));
  }

  public getPixelRatio(): number {
    return this.pixelRatio;
  }

  public setSize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    const bw = Math.max(1, Math.floor(this.width * this.pixelRatio));
    const bh = Math.max(1, Math.floor(this.height * this.pixelRatio));
    if (this.domElement.width !== bw || this.domElement.height !== bh) {
      this.domElement.width = bw;
      this.domElement.height = bh;
    }
  }

  private getShadedCanvas(src: HTMLCanvasElement, brightness: number): HTMLCanvasElement {
    const clamped = Math.max(SHADE_MIN, Math.min(SHADE_MAX, brightness));
    const level = Math.max(
      0,
      Math.min(
        SHADE_LEVELS - 1,
        Math.round(((clamped - SHADE_MIN) / (SHADE_MAX - SHADE_MIN)) * (SHADE_LEVELS - 1)),
      ),
    );
    let bucket = this.shadeCache.get(src);
    if (!bucket) {
      bucket = new Array(SHADE_LEVELS);
      this.shadeCache.set(src, bucket);
    }
    const existing = bucket[level];
    if (existing) return existing;

    const b = SHADE_MIN + (level / (SHADE_LEVELS - 1)) * (SHADE_MAX - SHADE_MIN);
    const cool = b < 0.95;
    const rMul = b * (cool ? 0.95 : 1.03);
    const gMul = b * (cool ? 0.98 : 1.01);
    const bMul = b * (cool ? 1.05 : 0.96);

    const out = document.createElement('canvas');
    out.width = TEX_SIZE;
    out.height = TEX_SIZE;
    const og = out.getContext('2d')!;
    og.drawImage(src, 0, 0, TEX_SIZE, TEX_SIZE);
    const img = og.getImageData(0, 0, TEX_SIZE, TEX_SIZE);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 4) continue;
      d[i] = Math.min(255, Math.max(0, Math.round(d[i] * rMul)));
      d[i + 1] = Math.min(255, Math.max(0, Math.round(d[i + 1] * gMul)));
      d[i + 2] = Math.min(255, Math.max(0, Math.round(d[i + 2] * bMul)));
    }
    og.putImageData(img, 0, 0);
    bucket[level] = out;
    return out;
  }

  private updateProjector(camera: THREE.OrthographicCamera): void {
    camera.updateMatrixWorld(true);
    this.vpMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const e = this.vpMat.elements;
    const hw = this.domElement.width * 0.5;
    const hh = this.domElement.height * 0.5;
    this.pxX = hw * e[0];
    this.pxY = hw * e[4];
    this.pxZ = hw * e[8];
    this.pxO = hw * (e[12] + 1);
    this.pyX = -hh * e[1];
    this.pyY = -hh * e[5];
    this.pyZ = -hh * e[9];
    this.pyO = hh * (1 - e[13]);
  }

  private projX(x: number, y: number, z: number): number {
    return this.pxX * x + this.pxY * y + this.pxZ * z + this.pxO;
  }

  private projY(x: number, y: number, z: number): number {
    return this.pyX * x + this.pyY * y + this.pyZ * z + this.pyO;
  }

  private occAt(gx: number, gy: number, gz: number): number {
    if (
      gx < -ISLAND_HALF ||
      gx > ISLAND_HALF ||
      gz < -ISLAND_HALF ||
      gz > ISLAND_HALF ||
      gy < 0 ||
      gy >= ISLAND_MAX_H
    ) {
      return 0;
    }
    return this.occGrid[occIdx(gx, gy, gz)];
  }

  private sampleShadowAt(
    ox: number,
    oy: number,
    oz: number,
    sunDir: THREE.Vector3,
    cutoffY: number,
  ): 0 | 1 | 2 {
    let hitType: 0 | 1 | 2 = 0;
    for (let i = 0; i < SHADOW_STEPS.length; i++) {
      const s = SHADOW_STEPS[i];
      const sx = Math.round(ox + sunDir.x * s);
      const sy = Math.round(oy + sunDir.y * s);
      const sz = Math.round(oz + sunDir.z * s);
      if (sy > cutoffY || sy < 0 || sx < -ISLAND_HALF || sx > ISLAND_HALF || sz < -ISLAND_HALF || sz > ISLAND_HALF) {
        break;
      }
      const occ = this.occGrid[occIdx(sx, sy, sz)];
      if (occ === 2) return 2;
      if (occ === 1) hitType = 1;
    }
    return hitType;
  }

  private computeFaceBrightness(
    meshKey: BlockId | 'furnace_lit',
    wx: number,
    wy: number,
    wz: number,
    gx: number,
    gy: number,
    gz: number,
    nx: number,
    ny: number,
    nz: number,
    state: SoftwareRenderSnapshot,
    checkSideShadow: boolean,
  ): number {
    const sd = state.sunDir;
    const sunDot = Math.max(0, nx * sd.x + ny * sd.y + nz * sd.z);
    const rimDot = Math.max(0, nx * RIM_DIR.x + ny * RIM_DIR.y + nz * RIM_DIR.z);
    const hemiScale = 0.45 + 0.17 * state.hemiInt;
    const sunScale = 0.19 * state.sunInt;
    const rimScale = 0.16 * state.rimInt;
    let bright = hemiScale + 0.11 * ny + sunDot * sunScale + rimDot * rimScale;

    if (checkSideShadow && ny === 0 && sunDot > 0.1) {
      const sh = this.sampleShadowAt(gx + nx * 0.58, gy + 0.08, gz + nz * 0.58, sd, state.cutoffY);
      if (sh === 2) bright *= 0.66;
      else if (sh === 1) bright *= 0.78;
    }

    if (state.lightPositions.length > 0) {
      const fx = wx + nx * 0.55;
      const fy = wy + ny * 0.55;
      const fz = wz + nz * 0.55;
      const lMul = 0.24 * state.lanternBoost;
      for (let i = 0; i < state.lightPositions.length; i++) {
        const [lx, ly, lz] = state.lightPositions[i];
        const d2 = (fx - lx) * (fx - lx) + (fy - ly) * (fy - ly) + (fz - lz) * (fz - lz);
        if (d2 < 18) {
          bright += lMul / (1 + d2 * 0.42);
        }
      }
    }

    if (meshKey === 'lantern') {
      bright = Math.max(bright, 1.12);
    }

    return bright;
  }

  private drawTexturedParallelogram(
    img: HTMLCanvasElement,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    cx: number,
    cy: number,
    expandPx: number,
  ): void {
    let dax = ax;
    let day = ay;
    let dbx = bx;
    let dby = by;
    let dcx = cx;
    let dcy = cy;

    if (expandPx > 0) {
      const mx = (bx + cx) * 0.5;
      const my = (by + cy) * 0.5;
      const ux = (bx - ax) * 0.5;
      const uy = (by - ay) * 0.5;
      const vx = (cx - ax) * 0.5;
      const vy = (cy - ay) * 0.5;
      const lu = Math.hypot(ux, uy);
      const lv = Math.hypot(vx, vy);
      if (lu > 0.5 && lv > 0.5) {
        const su = (lu + expandPx) / lu;
        const sv = (lv + expandPx) / lv;
        dax = mx - ux * su - vx * sv;
        day = my - uy * su - vy * sv;
        dbx = mx + ux * su - vx * sv;
        dby = my + uy * su - vy * sv;
        dcx = mx - ux * su + vx * sv;
        dcy = my - uy * su + vy * sv;
      }
    }

    const m11 = (dbx - dax) / TEX_SIZE;
    const m12 = (dby - day) / TEX_SIZE;
    const m21 = (dcx - dax) / TEX_SIZE;
    const m22 = (dcy - day) / TEX_SIZE;
    const ctx = this.ctx;
    ctx.setTransform(m11, m12, m21, m22, dax, day);
    ctx.drawImage(img, 0, 0);
  }

  private drawTopShadowSubGrid(
    wx: number,
    wy: number,
    wz: number,
    gx: number,
    gy: number,
    gz: number,
    sunDir: THREE.Vector3,
    cutoffY: number,
  ): void {
    const ctx = this.ctx;
    const yTop = wy + 0.502;
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    for (let v = 0; v < 4; v++) {
      let runType: 0 | 1 | 2 = 0;
      let runStart = 0;
      for (let u = 0; u <= 4; u++) {
        const sh: 0 | 1 | 2 =
          u < 4
            ? this.sampleShadowAt(gx - 0.375 + u * 0.25, gy + 0.52, gz - 0.375 + v * 0.25, sunDir, cutoffY)
            : 0;
        if (sh !== runType) {
          if (runType !== 0) {
            const x0 = wx - 0.5 + runStart * 0.25;
            const x1 = wx - 0.5 + u * 0.25;
            const z0 = wz - 0.5 + v * 0.25;
            const z1 = wz - 0.5 + (v + 1) * 0.25;
            ctx.fillStyle = runType === 2 ? 'rgba(16,32,58,0.30)' : 'rgba(18,40,48,0.21)';
            ctx.beginPath();
            ctx.moveTo(this.projX(x0, yTop, z0), this.projY(x0, yTop, z0));
            ctx.lineTo(this.projX(x1, yTop, z0), this.projY(x1, yTop, z0));
            ctx.lineTo(this.projX(x1, yTop, z1), this.projY(x1, yTop, z1));
            ctx.lineTo(this.projX(x0, yTop, z1), this.projY(x0, yTop, z1));
            ctx.closePath();
            ctx.fill();
          }
          runType = sh;
          runStart = u;
        }
      }
    }
  }

  private drawCubeFaces(
    meshKey: BlockId | 'furnace_lit',
    wx: number,
    wy: number,
    wz: number,
    sx: number,
    sy: number,
    sz: number,
    rot: 0 | 1 | 2 | 3,
    dvx: number,
    dvy: number,
    dvz: number,
    gx: number,
    gy: number,
    gz: number,
    state: SoftwareRenderSnapshot,
    doNeighborCull: boolean,
    expandPx: number,
    castShadow: boolean,
    forceBackPass: boolean,
  ): void {
    const ctx = this.ctx;
    const isGlass = meshKey === 'glass';
    const faces = this.assets.faceCanvases[meshKey];

    for (let fi = 0; fi < 6; fi++) {
      const f = LOCAL_FACES[fi];
      const wn = rot === 0 ? f.n : rotY(f.n, rot);
      const wnx = wn[0];
      const wny = wn[1];
      const wnz = wn[2];
      const dot = wnx * dvx + wny * dvy + wnz * dvz;

      if (isGlass) {
        if (forceBackPass ? dot >= 0 : dot <= 0) continue;
      } else {
        if (forceBackPass) continue;
        if (dot <= 0) continue;
      }

      if (doNeighborCull) {
        const ngY = gy + wny;
        if (ngY <= state.cutoffY) {
          const nk = coordKey(gx + wnx, ngY, gz + wnz);
          const occ = this.occAt(gx + wnx, ngY, gz + wnz);
          if (occ === 2 && !this.springMap.has(nk)) {
            continue;
          }
        }
      }

      const ra = rot === 0 ? f.a : rotY(f.a, rot);
      const rb = rot === 0 ? f.b : rotY(f.b, rot);
      const rc = rot === 0 ? f.c : rotY(f.c, rot);

      const ax = this.projX(wx + ra[0] * sx, wy + ra[1] * sy, wz + ra[2] * sz);
      const ay = this.projY(wx + ra[0] * sx, wy + ra[1] * sy, wz + ra[2] * sz);
      const bx = this.projX(wx + rb[0] * sx, wy + rb[1] * sy, wz + rb[2] * sz);
      const by = this.projY(wx + rb[0] * sx, wy + rb[1] * sy, wz + rb[2] * sz);
      const cx = this.projX(wx + rc[0] * sx, wy + rc[1] * sy, wz + rc[2] * sz);
      const cy = this.projY(wx + rc[0] * sx, wy + rc[1] * sy, wz + rc[2] * sz);

      let bright = this.computeFaceBrightness(
        meshKey,
        wx,
        wy,
        wz,
        gx,
        gy,
        gz,
        wnx,
        wny,
        wnz,
        state,
        castShadow,
      );

      let needPartialTopShadow = false;
      if (castShadow && !isGlass && wny === 1 && sx === 1 && sz === 1 && gy >= 0) {
        let litCount = 0;
        let solidCount = 0;
        let leafCount = 0;
        for (let v = 0; v < 4; v++) {
          this.shadowRow[v] = 0;
          for (let u = 0; u < 4; u++) {
            const sh = this.sampleShadowAt(
              gx - 0.375 + u * 0.25,
              gy + 0.52,
              gz - 0.375 + v * 0.25,
              state.sunDir,
              state.cutoffY,
            );
            if (sh === 0) litCount++;
            else if (sh === 2) solidCount++;
            else leafCount++;
          }
        }
        if (litCount === 0) {
          bright *= solidCount >= leafCount ? 0.66 : 0.78;
        } else if (litCount < 16) {
          needPartialTopShadow = true;
        }
      }

      const shaded = this.getShadedCanvas(faces[f.idx], forceBackPass ? bright * 0.8 : bright);
      if (isGlass && forceBackPass) {
        ctx.save();
        ctx.globalAlpha = 0.42;
        this.drawTexturedParallelogram(shaded, ax, ay, bx, by, cx, cy, 0);
        ctx.restore();
      } else {
        this.drawTexturedParallelogram(shaded, ax, ay, bx, by, cx, cy, expandPx);
      }

      if (needPartialTopShadow) {
        this.drawTopShadowSubGrid(wx, wy, wz, gx, gy, gz, state.sunDir, state.cutoffY);
      }
    }
  }

  private drawWaterBox(
    wx: number,
    wy: number,
    wz: number,
    sx: number,
    sy: number,
    sz: number,
    dvx: number,
    dvy: number,
    dvz: number,
  ): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = 0.8;
    for (let fi = 0; fi < 6; fi++) {
      const f = LOCAL_FACES[fi];
      const [nx, ny, nz] = f.n;
      if (nx * dvx + ny * dvy + nz * dvz <= 0) continue;
      const ax = this.projX(wx + f.a[0] * sx, wy + f.a[1] * sy, wz + f.a[2] * sz);
      const ay = this.projY(wx + f.a[0] * sx, wy + f.a[1] * sy, wz + f.a[2] * sz);
      const bx = this.projX(wx + f.b[0] * sx, wy + f.b[1] * sy, wz + f.b[2] * sz);
      const by = this.projY(wx + f.b[0] * sx, wy + f.b[1] * sy, wz + f.b[2] * sz);
      const cx = this.projX(wx + f.c[0] * sx, wy + f.c[1] * sy, wz + f.c[2] * sz);
      const cy = this.projY(wx + f.c[0] * sx, wy + f.c[1] * sy, wz + f.c[2] * sz);
      this.drawTexturedParallelogram(this.waterScrollCanvas, ax, ay, bx, by, cx, cy, 0.45);
    }
    ctx.restore();
  }

  private drawSolidColorBox(
    wx: number,
    wy: number,
    wz: number,
    sx: number,
    sy: number,
    sz: number,
    col: THREE.Color,
    sunDir: THREE.Vector3,
    dvx: number,
    dvy: number,
    dvz: number,
    alpha = 1,
    emissive = false,
  ): void {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const cr = Math.round(Math.min(1, Math.max(0, col.r)) * 255);
    const cg = Math.round(Math.min(1, Math.max(0, col.g)) * 255);
    const cb = Math.round(Math.min(1, Math.max(0, col.b)) * 255);

    if (alpha < 0.999) {
      ctx.save();
      ctx.globalAlpha = alpha;
    }

    for (let fi = 0; fi < 6; fi++) {
      const f = LOCAL_FACES[fi];
      const [nx, ny, nz] = f.n;
      if (nx * dvx + ny * dvy + nz * dvz <= 0) continue;

      const shade = emissive
        ? 1.0
        : Math.min(1.12, 0.56 + 0.14 * ny + Math.max(0, nx * sunDir.x + ny * sunDir.y + nz * sunDir.z) * 0.42);
      const r = Math.min(255, Math.round(cr * shade));
      const g = Math.min(255, Math.round(cg * shade));
      const b = Math.min(255, Math.round(cb * shade));

      const ax = this.projX(wx + f.a[0] * sx, wy + f.a[1] * sy, wz + f.a[2] * sz);
      const ay = this.projY(wx + f.a[0] * sx, wy + f.a[1] * sy, wz + f.a[2] * sz);
      const bx = this.projX(wx + f.b[0] * sx, wy + f.b[1] * sy, wz + f.b[2] * sz);
      const by = this.projY(wx + f.b[0] * sx, wy + f.b[1] * sy, wz + f.b[2] * sz);
      const cx = this.projX(wx + f.c[0] * sx, wy + f.c[1] * sy, wz + f.c[2] * sz);
      const cy = this.projY(wx + f.c[0] * sx, wy + f.c[1] * sy, wz + f.c[2] * sz);

      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.lineTo(bx + cx - ax, by + cy - ay);
      ctx.lineTo(cx, cy);
      ctx.closePath();
      ctx.fill();
    }

    if (alpha < 0.999) {
      ctx.restore();
    }
  }

  private drawWireBox(wx: number, wy: number, wz: number, sx: number, sy: number, sz: number, strokeStyle: string, lineWidth: number): void {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    for (let i = 0; i < BOX_EDGES.length; i++) {
      const [i0, i1] = BOX_EDGES[i];
      const c0 = BOX_CORNERS[i0];
      const c1 = BOX_CORNERS[i1];
      ctx.moveTo(
        this.projX(wx + c0[0] * sx, wy + c0[1] * sy, wz + c0[2] * sz),
        this.projY(wx + c0[0] * sx, wy + c0[1] * sy, wz + c0[2] * sz),
      );
      ctx.lineTo(
        this.projX(wx + c1[0] * sx, wy + c1[1] * sy, wz + c1[2] * sz),
        this.projY(wx + c1[0] * sx, wy + c1[1] * sy, wz + c1[2] * sz),
      );
    }
    ctx.stroke();
  }

  private drawFlatBoxOverlay(
    wx: number,
    wy: number,
    wz: number,
    s: number,
    fillStyle: string,
    dvx: number,
    dvy: number,
    dvz: number,
  ): void {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = fillStyle;
    for (let fi = 0; fi < 6; fi++) {
      const f = LOCAL_FACES[fi];
      if (f.n[0] * dvx + f.n[1] * dvy + f.n[2] * dvz <= 0) continue;
      const ax = this.projX(wx + f.a[0] * s, wy + f.a[1] * s, wz + f.a[2] * s);
      const ay = this.projY(wx + f.a[0] * s, wy + f.a[1] * s, wz + f.a[2] * s);
      const bx = this.projX(wx + f.b[0] * s, wy + f.b[1] * s, wz + f.b[2] * s);
      const by = this.projY(wx + f.b[0] * s, wy + f.b[1] * s, wz + f.b[2] * s);
      const cx = this.projX(wx + f.c[0] * s, wy + f.c[1] * s, wz + f.c[2] * s);
      const cy = this.projY(wx + f.c[0] * s, wy + f.c[1] * s, wz + f.c[2] * s);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.lineTo(bx + cx - ax, by + cy - ay);
      ctx.lineTo(cx, cy);
      ctx.closePath();
      ctx.fill();
    }
  }

  private drawHighlightedFace(wx: number, wy: number, wz: number, n: THREE.Vector3, opacity: number): void {
    const nx = Math.round(n.x);
    const ny = Math.round(n.y);
    const nz = Math.round(n.z);
    const face = LOCAL_FACES.find((f) => f.n[0] === nx && f.n[1] === ny && f.n[2] === nz);
    if (!face) return;

    const pad = 0.008;
    const ax = this.projX(wx + face.a[0] + nx * pad, wy + face.a[1] + ny * pad, wz + face.a[2] + nz * pad);
    const ay = this.projY(wx + face.a[0] + nx * pad, wy + face.a[1] + ny * pad, wz + face.a[2] + nz * pad);
    const bx = this.projX(wx + face.b[0] + nx * pad, wy + face.b[1] + ny * pad, wz + face.b[2] + nz * pad);
    const by = this.projY(wx + face.b[0] + nx * pad, wy + face.b[1] + ny * pad, wz + face.b[2] + nz * pad);
    const cx = this.projX(wx + face.c[0] + nx * pad, wy + face.c[1] + ny * pad, wz + face.c[2] + nz * pad);
    const cy = this.projY(wx + face.c[0] + nx * pad, wy + face.c[1] + ny * pad, wz + face.c[2] + nz * pad);

    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = `rgba(255,255,255,${opacity.toFixed(3)})`;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx + cx - ax, by + cy - ay);
    ctx.lineTo(cx, cy);
    ctx.closePath();
    ctx.fill();
  }

  private updateWaterScroll(timeSec: number): void {
    const row = Math.floor((timeSec * 22) % TEX_SIZE);
    if (row === this.lastWaterRow) return;
    this.lastWaterRow = row;
    const wg = this.waterScrollCtx;
    wg.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
    wg.drawImage(this.assets.waterCanvas, 0, row);
    wg.drawImage(this.assets.waterCanvas, 0, row - TEX_SIZE);
  }

  public render(
    camera: THREE.OrthographicCamera,
    target: THREE.Vector3,
    state: SoftwareRenderSnapshot,
  ): void {
    const bw = this.domElement.width;
    const bh = this.domElement.height;
    if (bw < 8 || bh < 8) return;

    this.updateWaterScroll(state.timeSec);

    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;

    // 1. Full-bleed studio sky gradient (zero dark gaps anywhere!)
    const skyGrad = ctx.createLinearGradient(0, 0, 0, bh);
    skyGrad.addColorStop(0.0, `#${state.skyTopColor.getHexString()}`);
    skyGrad.addColorStop(0.96, `#${state.horizonColor.getHexString()}`);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, bw, bh);

    this.updateProjector(camera);

    let dvx = camera.position.x - target.x;
    let dvy = camera.position.y - target.y;
    let dvz = camera.position.z - target.z;
    const dlen = Math.hypot(dvx, dvy, dvz) || 1;
    dvx /= dlen;
    dvy /= dlen;
    dvz /= dlen;

    // 2. Rear-sky drifting 3D voxel clouds (strictly behind island, zero front overlap)
    if (state.clouds.length > 0) {
      const sortedClouds = state.clouds
        .filter((c) => c.opacity > 0.02)
        .map((c) => {
          const cx = Math.sin(c.ang) * c.radius;
          const cz = Math.cos(c.ang) * c.radius;
          return { ...c, cx, cz, depth: cx * dvx + c.y * dvy + cz * dvz };
        })
        .sort((a, b) => a.depth - b.depth);
      for (let i = 0; i < sortedClouds.length; i++) {
        const c = sortedClouds[i];
        const ca = Math.cos(c.ang);
        const sa = Math.sin(c.ang);
        for (let j = 0; j < CLOUD_PUFF_BOXES.length; j++) {
          const [bx, by, bz, sx, sy, sz] = CLOUD_PUFF_BOXES[j];
          const wx = c.cx + (bx * ca + bz * sa) * c.scale;
          const wy = c.y + by * c.scale;
          const wz = c.cz + (-bx * sa + bz * ca) * c.scale;
          this.drawSolidColorBox(
            wx,
            wy,
            wz,
            sx * c.scale,
            sy * c.scale,
            sz * c.scale,
            state.cloudColor,
            state.sunDir,
            dvx,
            dvy,
            dvz,
            c.opacity,
          );
        }
      }
    }

    // Populate flat occupancy grid in O(N) for fast culling & real 3D sun cast shadows
    this.occGrid.fill(0);
    this.springMap.clear();
    for (let i = 0; i < state.springs.length; i++) {
      this.springMap.set(state.springs[i].key, state.springs[i].scale);
    }

    state.world.forEach((cell, key) => {
      const [gx, gy, gz] = parseCoordKey(key);
      if (gy > state.cutoffY || gy < 0 || gy >= ISLAND_MAX_H) return;
      if (gx < -ISLAND_HALF || gx > ISLAND_HALF || gz < -ISLAND_HALF || gz > ISLAND_HALF) return;
      const idx = occIdx(gx, gy, gz);
      if (cell.type === 'glass') this.occGrid[idx] = 0;
      else if (cell.type === 'leaves') this.occGrid[idx] = 1;
      else this.occGrid[idx] = 2;
    });

    // 3. Organic tapered voxel underside (below gy=0)
    for (let i = 0; i < this.sortedUnder.length; i++) {
      const u = this.sortedUnder[i];
      const c = u.cluster;
      u.depth = c.x * dvx + c.y * dvy + c.z * dvz;
    }
    this.sortedUnder.sort((a, b) => a.depth - b.depth);
    for (let i = 0; i < this.sortedUnder.length; i++) {
      const c = this.sortedUnder[i].cluster;
      this.drawCubeFaces(
        c.kind,
        c.x,
        c.y,
        c.z,
        c.sx,
        c.sy,
        c.sz,
        0,
        dvx,
        dvy,
        dvz,
        Math.round(c.x),
        -1,
        Math.round(c.z),
        state,
        false,
        0.55,
        false,
        false,
      );
    }

    // 4. Depth-sorted draw list: blocks + animated waterfall + wildflowers + chips + sparkles
    const list = this.drawList;
    list.length = 0;

    state.world.forEach((cell, key) => {
      const [gx, gy, gz] = parseCoordKey(key);
      if (gy > state.cutoffY) return;
      const sc = this.springMap.get(key) ?? 1;
      const [wx, wy, wz] = toWorldPos(gx, gy, gz);

      // Skip fully enclosed solid interior blocks
      if (sc === 1 && this.assets.isOpaqueBlock(cell.type)) {
        const enclosed =
          gy + 1 <= state.cutoffY &&
          this.occAt(gx + 1, gy, gz) === 2 &&
          this.occAt(gx - 1, gy, gz) === 2 &&
          this.occAt(gx, gy + 1, gz) === 2 &&
          this.occAt(gx, gy - 1, gz) === 2 &&
          this.occAt(gx, gy, gz + 1) === 2 &&
          this.occAt(gx, gy, gz - 1) === 2;
        if (enclosed) return;
      }

      list.push({
        kind: 'block',
        depth: wx * dvx + wy * dvy + wz * dvz,
        wx,
        wy,
        wz,
        gx,
        gy,
        gz,
        sx: sc,
        sy: sc,
        sz: sc,
        cell,
        scale: sc,
      });
    });

    if (state.cutoffY >= 3) {
      for (let i = 0; i < WATER_CASCADE_SEGMENTS.length; i++) {
        const seg = WATER_CASCADE_SEGMENTS[i];
        list.push({
          kind: 'water',
          depth: seg.x * dvx + seg.y * dvy + seg.z * dvz + 0.08,
          wx: seg.x,
          wy: seg.y,
          wz: seg.z,
          gx: 0,
          gy: 3,
          gz: 0,
          sx: seg.sx,
          sy: seg.sy,
          sz: seg.sz,
          scale: 1,
        });
      }
    }

    for (let i = 0; i < FLOWER_SPOTS.length; i++) {
      const [fx, fy, fz] = FLOWER_SPOTS[i];
      if (fy > state.cutoffY) continue;
      const base = state.world.get(coordKey(fx, fy, fz));
      const above = state.world.get(coordKey(fx, fy + 1, fz));
      if (!base || base.type !== 'grass' || above) continue;
      const [wx, wy, wz] = toWorldPos(fx, fy, fz);
      list.push({
        kind: 'flower',
        depth: wx * dvx + (wy + 0.65) * dvy + wz * dvz,
        wx,
        wy: wy + 0.5,
        wz,
        gx: fx,
        gy: fy,
        gz: fz,
        sx: 1,
        sy: 1,
        sz: 1,
        scale: 1,
      });
    }

    for (let i = 0; i < state.chips.length; i++) {
      const ch = state.chips[i];
      list.push({
        kind: 'chip',
        depth: ch.x * dvx + ch.y * dvy + ch.z * dvz + 0.25,
        wx: ch.x,
        wy: ch.y,
        wz: ch.z,
        gx: 0,
        gy: 0,
        gz: 0,
        sx: ch.size,
        sy: ch.size,
        sz: ch.size,
        scale: 1,
        chip: ch,
      });
    }

    for (let i = 0; i < state.sparkles.length; i++) {
      const sp = state.sparkles[i];
      list.push({
        kind: 'sparkle',
        depth: sp.x * dvx + sp.y * dvy + sp.z * dvz + 0.35,
        wx: sp.x,
        wy: sp.y,
        wz: sp.z,
        gx: 0,
        gy: 0,
        gz: 0,
        sx: sp.scale * 0.16,
        sy: sp.scale * 0.22,
        sz: sp.scale * 0.16,
        scale: sp.scale,
        sparkle: sp,
      });
    }

    list.sort((a, b) => a.depth - b.depth);

    const expandPx = Math.max(0.45, this.pixelRatio * 0.45);
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (it.kind === 'water') {
        this.drawWaterBox(it.wx, it.wy, it.wz, it.sx, it.sy, it.sz, dvx, dvy, dvz);
        continue;
      }
      if (it.kind === 'flower') {
        this.drawSolidColorBox(it.wx, it.wy + 0.14, it.wz, 0.08, 0.28, 0.08, this.flowerStemCol, state.sunDir, dvx, dvy, dvz);
        this.drawSolidColorBox(it.wx, it.wy + 0.31, it.wz, 0.24, 0.14, 0.24, this.flowerHeadCol, state.sunDir, dvx, dvy, dvz, 1, true);
        continue;
      }
      if (it.kind === 'chip' && it.chip) {
        this.drawSolidColorBox(it.wx, it.wy, it.wz, it.sx, it.sy, it.sz, it.chip.color, state.sunDir, dvx, dvy, dvz);
        continue;
      }
      if (it.kind === 'sparkle' && it.sparkle) {
        this.drawSolidColorBox(it.wx, it.wy, it.wz, it.sx, it.sy, it.sz, it.sparkle.color, state.sunDir, dvx, dvy, dvz, 0.92, true);
        continue;
      }
      const cell = it.cell!;
      const mk: BlockId | 'furnace_lit' =
        cell.type === 'furnace' && state.furnaceActive ? 'furnace_lit' : cell.type;
      if (mk === 'glass') {
        this.drawCubeFaces(mk, it.wx, it.wy, it.wz, it.sx, it.sy, it.sz, cell.rot, dvx, dvy, dvz, it.gx, it.gy, it.gz, state, false, 0, false, true);
        this.drawCubeFaces(mk, it.wx, it.wy, it.wz, it.sx, it.sy, it.sz, cell.rot, dvx, dvy, dvz, it.gx, it.gy, it.gz, state, false, 0.35, false, false);
      } else {
        this.drawCubeFaces(
          mk,
          it.wx,
          it.wy,
          it.wz,
          it.sx,
          it.sy,
          it.sz,
          cell.rot,
          dvx,
          dvy,
          dvz,
          it.gx,
          it.gy,
          it.gz,
          state,
          it.scale === 1,
          expandPx,
          true,
          false,
        );
      }
    }

    // 5. Ambient floating sunlit dust motes
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = 'rgba(255,255,255,0.48)';
    const moteSize = Math.max(1.8, this.pixelRatio * 1.15);
    const mp = state.dustPositions;
    for (let i = 0; i < mp.length; i += 3) {
      const mx = this.projX(mp[i], mp[i + 1], mp[i + 2]);
      const my = this.projY(mp[i], mp[i + 1], mp[i + 2]);
      ctx.fillRect(mx - moteSize * 0.5, my - moteSize * 0.5, moteSize, moteSize);
    }

    // 6. Layer peel slice frame indicator
    if (state.peelLevel > 0) {
      const [, wy] = toWorldPos(0, state.cutoffY, 0);
      this.drawWireBox(0, wy + 0.52, 0, ISLAND_SIZE + 0.16, 0.04, ISLAND_SIZE + 0.16, 'rgba(255,224,102,0.9)', Math.max(1.5, this.pixelRatio));
    }

    // 7. Selection outline + pulsing face quad + hit flash
    if (state.highlightKey && state.highlightNormal && state.world.has(state.highlightKey)) {
      const [gx, gy, gz] = parseCoordKey(state.highlightKey);
      if (gy <= state.cutoffY) {
        const [wx, wy, wz] = toWorldPos(gx, gy, gz);
        this.drawHighlightedFace(wx, wy, wz, state.highlightNormal, state.highlightOpacity);
        this.drawWireBox(wx, wy, wz, 1.03, 1.03, 1.03, 'rgba(255,255,255,0.95)', Math.max(1.4, this.pixelRatio * 0.9));
      }
    }

    if (state.flashKey && state.world.has(state.flashKey)) {
      const [gx, gy, gz] = parseCoordKey(state.flashKey);
      const [wx, wy, wz] = toWorldPos(gx, gy, gz);
      this.drawFlatBoxOverlay(wx, wy, wz, 1.04, 'rgba(255,245,214,0.38)', dvx, dvy, dvz);
    }
  }

  public verifyPixels(): { uniqueColors: number; lumaSpread: number; pxW: number; pxH: number } {
    const w = this.domElement.width;
    const h = this.domElement.height;
    if (w <= 0 || h <= 0) return { uniqueColors: 0, lumaSpread: 0, pxW: w, pxH: h };
    const seen = new Set<number>();
    let minL = 255;
    let maxL = 0;
    try {
      for (let gx = 0; gx < 7; gx++) {
        for (let gy = 0; gy < 7; gy++) {
          const x = Math.min(w - 1, Math.floor(((gx + 0.5) / 7) * w));
          const y = Math.min(h - 1, Math.floor(((gy + 0.5) / 7) * h));
          const d = this.ctx.getImageData(x, y, 1, 1).data;
          seen.add(((d[0] >> 4) << 8) | ((d[1] >> 4) << 4) | (d[2] >> 4));
          const l = 0.299 * d[0] + 0.587 * d[1] + 0.114 * d[2];
          if (l < minL) minL = l;
          if (l > maxL) maxL = l;
        }
      }
    } catch {
      return { uniqueColors: 0, lumaSpread: 0, pxW: w, pxH: h };
    }
    return { uniqueColors: seen.size, lumaSpread: Math.round(maxL - minL), pxW: w, pxH: h };
  }

  public dispose(): void {
    // Offscreen weakmap entries release naturally with GC
  }
}
