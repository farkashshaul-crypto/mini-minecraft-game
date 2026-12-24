import * as THREE from 'three';
import type { BlockId, WorldCell } from '../types.ts';
import type { AssetBank } from './textures.ts';
import {
  ISLAND_SIZE,
  coordKey,
  parseCoordKey,
  toWorldPos,
  type UnderCluster,
} from '../game/worldGen.ts';
import { ITEMS } from '../data/items.ts';

export interface RenderChipItem {
  x: number;
  y: number;
  z: number;
  size: number;
  color: THREE.Color;
}

export interface CanvasRenderState {
  world: Map<string, WorldCell>;
  springs: Array<{ key: string; scale: number }>;
  chips: RenderChipItem[];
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

const SUN_DIR = new THREE.Vector3(15, 24, 10).normalize();
const RIM_DIR = new THREE.Vector3(-14, 11, -15).normalize();
const TEX_SIZE = 64;

function rotY(v: [number, number, number], rot: 0 | 1 | 2 | 3): [number, number, number] {
  const [x, y, z] = v;
  if (rot === 1) return [z, y, -x];
  if (rot === 2) return [-x, y, -z];
  if (rot === 3) return [-z, y, x];
  return [x, y, z];
}

interface DrawEntry {
  kind: 'block' | 'chip';
  depth: number;
  wx: number;
  wy: number;
  wz: number;
  gx: number;
  gy: number;
  gz: number;
  cell?: WorldCell;
  scale: number;
  chip?: RenderChipItem;
}

interface UnderEntry {
  depth: number;
  cluster: UnderCluster;
}

export class CanvasVoxelRenderer {
  public readonly domElement: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly assets: AssetBank;
  private pixelRatio = 1;
  private width = 1;
  private height = 1;
  private vpMat = new THREE.Matrix4();
  private sortedUnder: UnderEntry[] = [];
  private drawList: DrawEntry[] = [];
  private springMap = new Map<string, number>();

  // Affine projection coefficients (world -> backing-buffer pixels)
  private pxX = 0;
  private pxY = 0;
  private pxZ = 0;
  private pxO = 0;
  private pyX = 0;
  private pyY = 0;
  private pyZ = 0;
  private pyO = 0;

  constructor(
    assets: AssetBank,
    underClusters: UnderCluster[],
    existingCanvas?: HTMLCanvasElement,
  ) {
    this.domElement = existingCanvas ?? document.createElement('canvas');
    const ctx = this.domElement.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context');
    }
    this.ctx = ctx;
    this.assets = assets;
    this.sortedUnder = underClusters.map((cluster) => ({ depth: 0, cluster }));
  }

  public setPixelRatio(pr: number): void {
    this.pixelRatio = Math.max(1, Math.min(1.5, pr || 1));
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
    world: Map<string, WorldCell>,
    cutoffY: number,
    lightPositions: Array<[number, number, number]>,
    castShadow: boolean,
  ): number {
    const sunDot = Math.max(0, nx * SUN_DIR.x + ny * SUN_DIR.y + nz * SUN_DIR.z);
    const rimDot = Math.max(0, nx * RIM_DIR.x + ny * RIM_DIR.y + nz * RIM_DIR.z);
    const hemi = 0.56 + 0.14 * ny;
    let bright = hemi + sunDot * 0.42 + rimDot * 0.11;

    // 5-step voxel ray march toward the sun for soft island cast shadows
    if (castShadow && sunDot > 0.15) {
      const ox = gx + nx * 0.6;
      const oy = gy + ny * 0.6;
      const oz = gz + nz * 0.6;
      for (let t = 1; t <= 5; t++) {
        const sx = Math.round(ox + SUN_DIR.x * t);
        const sy = Math.round(oy + SUN_DIR.y * t);
        const sz = Math.round(oz + SUN_DIR.z * t);
        if (sy > cutoffY) break;
        const occ = world.get(coordKey(sx, sy, sz));
        if (!occ) continue;
        if (this.assets.isOpaqueBlock(occ.type)) {
          bright *= 0.78;
          break;
        }
        if (occ.type === 'leaves') {
          bright *= 0.87;
          break;
        }
      }
    }

    // Warm local illumination falloff from lanterns & lit furnaces
    if (lightPositions.length > 0) {
      const fx = wx + nx * 0.55;
      const fy = wy + ny * 0.55;
      const fz = wz + nz * 0.55;
      for (let i = 0; i < lightPositions.length; i++) {
        const [lx, ly, lz] = lightPositions[i];
        const d2 = (fx - lx) * (fx - lx) + (fy - ly) * (fy - ly) + (fz - lz) * (fz - lz);
        if (d2 < 16) {
          bright += 0.24 / (1 + d2 * 0.45);
        }
      }
    }

    if (meshKey === 'lantern') {
      bright = Math.max(bright, 1.05);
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
    state: CanvasRenderState,
    doNeighborCull: boolean,
    expandPx: number,
    castShadow: boolean,
    forceBackPass: boolean,
  ): void {
    const ctx = this.ctx;
    const isGlass = meshKey === 'glass';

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
          const nCell = state.world.get(nk);
          if (
            nCell &&
            this.assets.isOpaqueBlock(nCell.type) &&
            !this.springMap.has(nk)
          ) {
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

      const bright = this.computeFaceBrightness(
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
        state.world,
        state.cutoffY,
        state.lightPositions,
        castShadow,
      );

      const faceCanvas = this.assets.getFaceCanvas(
        meshKey,
        f.idx,
        forceBackPass ? bright * 0.8 : bright,
      );
      if (isGlass && forceBackPass) {
        ctx.save();
        ctx.globalAlpha = 0.45;
        this.drawTexturedParallelogram(faceCanvas, ax, ay, bx, by, cx, cy, 0);
        ctx.restore();
      } else {
        this.drawTexturedParallelogram(faceCanvas, ax, ay, bx, by, cx, cy, expandPx);
      }
    }
  }

  private drawSolidColorCube(
    wx: number,
    wy: number,
    wz: number,
    s: number,
    col: THREE.Color,
    dvx: number,
    dvy: number,
    dvz: number,
  ): void {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const cr = Math.round(Math.min(1, Math.max(0, col.r)) * 255);
    const cg = Math.round(Math.min(1, Math.max(0, col.g)) * 255);
    const cb = Math.round(Math.min(1, Math.max(0, col.b)) * 255);

    for (let fi = 0; fi < 6; fi++) {
      const f = LOCAL_FACES[fi];
      const [nx, ny, nz] = f.n;
      if (nx * dvx + ny * dvy + nz * dvz <= 0) continue;

      const shade = Math.min(1.12, 0.56 + 0.14 * ny + Math.max(0, nx * SUN_DIR.x + ny * SUN_DIR.y + nz * SUN_DIR.z) * 0.42);
      const r = Math.min(255, Math.round(cr * shade));
      const g = Math.min(255, Math.round(cg * shade));
      const b = Math.min(255, Math.round(cb * shade));

      const ax = this.projX(wx + f.a[0] * s, wy + f.a[1] * s, wz + f.a[2] * s);
      const ay = this.projY(wx + f.a[0] * s, wy + f.a[1] * s, wz + f.a[2] * s);
      const bx = this.projX(wx + f.b[0] * s, wy + f.b[1] * s, wz + f.b[2] * s);
      const by = this.projY(wx + f.b[0] * s, wy + f.b[1] * s, wz + f.b[2] * s);
      const cx = this.projX(wx + f.c[0] * s, wy + f.c[1] * s, wz + f.c[2] * s);
      const cy = this.projY(wx + f.c[0] * s, wy + f.c[1] * s, wz + f.c[2] * s);
      const dx = bx + cx - ax;
      const dy = by + cy - ay;

      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.lineTo(dx, dy);
      ctx.lineTo(cx, cy);
      ctx.closePath();
      ctx.fill();
    }
  }

  private drawWireBox(wx: number, wy: number, wz: number, s: number, strokeStyle: string, lineWidth: number): void {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    for (let i = 0; i < BOX_EDGES.length; i++) {
      const [i0, i1] = BOX_EDGES[i];
      const c0 = BOX_CORNERS[i0];
      const c1 = BOX_CORNERS[i1];
      ctx.moveTo(this.projX(wx + c0[0] * s, wy + c0[1] * s, wz + c0[2] * s), this.projY(wx + c0[0] * s, wy + c0[1] * s, wz + c0[2] * s));
      ctx.lineTo(this.projX(wx + c1[0] * s, wy + c1[1] * s, wz + c1[2] * s), this.projY(wx + c1[0] * s, wy + c1[1] * s, wz + c1[2] * s));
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

    const pad = 0.006;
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

  public render(
    camera: THREE.OrthographicCamera,
    target: THREE.Vector3,
    state: CanvasRenderState,
  ): void {
    const bw = this.domElement.width;
    const bh = this.domElement.height;
    if (bw < 8 || bh < 8) return;

    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;

    // Studio sky gradient matching Three.js SkyGradientTexture
    const skyGrad = ctx.createLinearGradient(0, 0, 0, bh);
    skyGrad.addColorStop(0.0, '#6cb6ea');
    skyGrad.addColorStop(0.55, '#bce4fa');
    skyGrad.addColorStop(1.0, '#e2f3fc');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, bw, bh);

    this.updateProjector(camera);

    // Normalized view direction pointing FROM target TO camera
    let dvx = camera.position.x - target.x;
    let dvy = camera.position.y - target.y;
    let dvz = camera.position.z - target.z;
    const dlen = Math.hypot(dvx, dvy, dvz) || 1;
    dvx /= dlen;
    dvy /= dlen;
    dvz /= dlen;

    // Index active spring animations for O(1) lookup
    this.springMap.clear();
    for (let i = 0; i < state.springs.length; i++) {
      const s = state.springs[i];
      this.springMap.set(s.key, s.scale);
    }

    // 1. Underside tapered voxel clusters (strictly below gy = 0 when phi < PI/2)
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

    // 2. Collect visible grid blocks + active 3D debris chips
    const list = this.drawList;
    list.length = 0;

    state.world.forEach((cell, key) => {
      const [gx, gy, gz] = parseCoordKey(key);
      if (gy > state.cutoffY) return;
      const sc = this.springMap.get(key) ?? 1;
      const [wx, wy, wz] = toWorldPos(gx, gy, gz);

      // Quick skip when completely enclosed by full-scale opaque neighbors
      if (sc === 1 && this.assets.isOpaqueBlock(cell.type)) {
        const enclosed =
          gy + 1 <= state.cutoffY &&
          this.isSolidOccluder(gx + 1, gy, gz, state) &&
          this.isSolidOccluder(gx - 1, gy, gz, state) &&
          this.isSolidOccluder(gx, gy + 1, gz, state) &&
          this.isSolidOccluder(gx, gy - 1, gz, state) &&
          this.isSolidOccluder(gx, gy, gz + 1, state) &&
          this.isSolidOccluder(gx, gy, gz - 1, state);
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
        cell,
        scale: sc,
      });
    });

    for (let i = 0; i < state.chips.length; i++) {
      const chip = state.chips[i];
      list.push({
        kind: 'chip',
        depth: chip.x * dvx + chip.y * dvy + chip.z * dvz,
        wx: chip.x,
        wy: chip.y,
        wz: chip.z,
        gx: 0,
        gy: 0,
        gz: 0,
        scale: chip.size,
        chip,
      });
    }

    // Guaranteed topological back-to-front order on orthogonal voxel grid
    list.sort((a, b) => a.depth - b.depth);

    const isFullOpaque = (c: WorldCell, sc: number) =>
      sc === 1 && this.assets.isOpaqueBlock(c.type);

    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (item.kind === 'chip' && item.chip) {
        this.drawSolidColorCube(
          item.wx,
          item.wy,
          item.wz,
          item.scale,
          item.chip.color,
          dvx,
          dvy,
          dvz,
        );
        continue;
      }

      const cell = item.cell!;
      const meshKey: BlockId | 'furnace_lit' =
        cell.type === 'furnace' && state.furnaceActive ? 'furnace_lit' : cell.type;
      const sc = item.scale;
      const expand = isFullOpaque(cell, sc) ? 0.55 : 0;

      if (meshKey === 'glass') {
        this.drawCubeFaces(
          meshKey,
          item.wx,
          item.wy,
          item.wz,
          sc,
          sc,
          sc,
          cell.rot,
          dvx,
          dvy,
          dvz,
          item.gx,
          item.gy,
          item.gz,
          state,
          false,
          0,
          false,
          true,
        );
      }

      this.drawCubeFaces(
        meshKey,
        item.wx,
        item.wy,
        item.wz,
        sc,
        sc,
        sc,
        cell.rot,
        dvx,
        dvy,
        dvz,
        item.gx,
        item.gy,
        item.gz,
        state,
        isFullOpaque(cell, sc),
        expand,
        true,
        false,
      );

      // Soft warm glow halo around visible lanterns and lit furnaces
      if (ITEMS[cell.type].emitsLight || meshKey === 'furnace_lit') {
        const lx = this.projX(item.wx, item.wy + 0.08, item.wz);
        const ly = this.projY(item.wx, item.wy + 0.08, item.wz);
        const flicker = 1 + Math.sin(state.timeSec * 6.5 + item.gx * 1.7 + item.gz) * 0.08;
        const rad = Math.max(18, camera.zoom * this.pixelRatio * 1.15) * flicker;
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const grad = ctx.createRadialGradient(lx, ly, rad * 0.08, lx, ly, rad);
        grad.addColorStop(0, 'rgba(255, 224, 130, 0.36)');
        grad.addColorStop(0.5, 'rgba(255, 168, 56, 0.16)');
        grad.addColorStop(1, 'rgba(255, 140, 32, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(lx, ly, rad, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 3. Layer peel horizontal yellow slice frame
    if (state.peelLevel > 0) {
      const [, wy] = toWorldPos(0, state.cutoffY, 0);
      const yTop = wy + 0.52;
      const half = (ISLAND_SIZE + 0.16) * 0.5;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.strokeStyle = 'rgba(255, 224, 102, 0.92)';
      ctx.lineWidth = Math.max(1.5, 1.8 * this.pixelRatio);
      ctx.beginPath();
      ctx.moveTo(this.projX(-half, yTop, -half), this.projY(-half, yTop, -half));
      ctx.lineTo(this.projX(half, yTop, -half), this.projY(half, yTop, -half));
      ctx.lineTo(this.projX(half, yTop, half), this.projY(half, yTop, half));
      ctx.lineTo(this.projX(-half, yTop, half), this.projY(-half, yTop, half));
      ctx.closePath();
      ctx.stroke();
    }

    // 4. Hit flash overlay cube
    if (state.flashKey) {
      const [gx, gy, gz] = parseCoordKey(state.flashKey);
      const [wx, wy, wz] = toWorldPos(gx, gy, gz);
      this.drawFlatBoxOverlay(wx, wy, wz, 1.04, 'rgba(255, 245, 214, 0.36)', dvx, dvy, dvz);
    }

    // 5. Targeted selection outline & translucent face quad
    if (state.highlightKey && state.highlightNormal) {
      const [gx, gy, gz] = parseCoordKey(state.highlightKey);
      const [wx, wy, wz] = toWorldPos(gx, gy, gz);
      this.drawHighlightedFace(wx, wy, wz, state.highlightNormal, state.highlightOpacity);
      this.drawWireBox(wx, wy, wz, 1.03, 'rgba(255,255,255,0.94)', Math.max(1.5, 1.4 * this.pixelRatio));
    }

    // 6. Subtle ambient floating dust motes
    const dust = state.dustPositions;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    const moteR = Math.max(1, 1.2 * this.pixelRatio);
    for (let i = 0; i < dust.length; i += 3) {
      const sx = this.projX(dust[i], dust[i + 1], dust[i + 2]);
      const sy = this.projY(dust[i], dust[i + 1], dust[i + 2]);
      if (sx < -4 || sx > bw + 4 || sy < -4 || sy > bh + 4) continue;
      ctx.fillRect(sx - moteR * 0.5, sy - moteR * 0.5, moteR, moteR);
    }
  }

  private isSolidOccluder(gx: number, gy: number, gz: number, state: CanvasRenderState): boolean {
    if (gy > state.cutoffY) return false;
    const nk = coordKey(gx, gy, gz);
    const cell = state.world.get(nk);
    return Boolean(cell && this.assets.isOpaqueBlock(cell.type) && !this.springMap.has(nk));
  }

  public dispose(): void {
    this.drawList.length = 0;
    this.sortedUnder.length = 0;
    this.springMap.clear();
  }
}
