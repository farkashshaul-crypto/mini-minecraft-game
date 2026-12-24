import * as THREE from 'three';
import type { BlockId, ItemId } from '../types.ts';
import { ALL_ITEM_IDS } from '../data/items.ts';

const SIZE = 64;

type RGB = [number, number, number];
type PixelWriter = (x: number, y: number, col: RGB, alpha?: number, bump?: number, rough?: number) => void;

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2D(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function hex(c: number): RGB {
  return [(c >> 16) & 255, (c >> 8) & 255, c & 255];
}

function shade(c: RGB, delta: number): RGB {
  return [clampByte(c[0] + delta), clampByte(c[1] + delta), clampByte(c[2] + delta)];
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [
    clampByte(a[0] + (b[0] - a[0]) * t),
    clampByte(a[1] + (b[1] - a[1]) * t),
    clampByte(a[2] + (b[2] - a[2]) * t),
  ];
}

interface TexSet {
  colorCanvas: HTMLCanvasElement;
  bumpCanvas: HTMLCanvasElement;
  roughCanvas: HTMLCanvasElement;
  color: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  rough: THREE.CanvasTexture;
}

function createSurface(
  seed: number,
  draw: (px: PixelWriter, r: () => number) => void,
  aoRim: boolean,
  defaultRough = 218,
): TexSet {
  const colorCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = colorCanvas.height = SIZE;
  bumpCanvas.width = bumpCanvas.height = SIZE;
  roughCanvas.width = roughCanvas.height = SIZE;

  const cg = colorCanvas.getContext('2d')!;
  const bg = bumpCanvas.getContext('2d')!;
  const rg = roughCanvas.getContext('2d')!;
  const cImg = cg.createImageData(SIZE, SIZE);
  const bImg = bg.createImageData(SIZE, SIZE);
  const rImg = rg.createImageData(SIZE, SIZE);

  // Fill defaults
  for (let i = 0; i < SIZE * SIZE * 4; i += 4) {
    bImg.data[i] = bImg.data[i + 1] = bImg.data[i + 2] = 128;
    bImg.data[i + 3] = 255;
    rImg.data[i] = rImg.data[i + 1] = rImg.data[i + 2] = defaultRough;
    rImg.data[i + 3] = 255;
  }

  const px: PixelWriter = (x, y, col, alpha = 255, bump, rough) => {
    if (x < 0 || x >= SIZE || y < 0 || y >= SIZE) return;
    const i = (y * SIZE + x) * 4;
    cImg.data[i] = clampByte(col[0]);
    cImg.data[i + 1] = clampByte(col[1]);
    cImg.data[i + 2] = clampByte(col[2]);
    cImg.data[i + 3] = clampByte(alpha);
    if (bump !== undefined) {
      const bv = clampByte(bump);
      bImg.data[i] = bImg.data[i + 1] = bImg.data[i + 2] = bv;
    }
    if (rough !== undefined) {
      const rv = clampByte(rough);
      rImg.data[i] = rImg.data[i + 1] = rImg.data[i + 2] = rv;
    }
  };

  draw(px, mulberry32(seed));

  // Crisp 1-2px ambient-occlusion edge bevel so adjacent blocks separate cleanly
  if (aoRim) {
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const i = (y * SIZE + x) * 4;
        if (cImg.data[i + 3] < 200) continue;
        const dEdge = Math.min(x, y, SIZE - 1 - x, SIZE - 1 - y);
        let mult = 1;
        if (dEdge === 0) mult = 0.86;
        else if (dEdge === 1) mult = 0.93;
        else if (dEdge === 2 && (y === 2 || x === 2)) mult = 1.045;
        if (mult !== 1) {
          cImg.data[i] = clampByte(cImg.data[i] * mult);
          cImg.data[i + 1] = clampByte(cImg.data[i + 1] * mult);
          cImg.data[i + 2] = clampByte(cImg.data[i + 2] * mult);
        }
        if (dEdge === 0) {
          bImg.data[i] = bImg.data[i + 1] = bImg.data[i + 2] = Math.max(20, bImg.data[i] - 32);
        }
      }
    }
  }

  cg.putImageData(cImg, 0, 0);
  bg.putImageData(bImg, 0, 0);
  rg.putImageData(rImg, 0, 0);

  const color = new THREE.CanvasTexture(colorCanvas);
  color.magFilter = THREE.NearestFilter;
  color.minFilter = THREE.NearestFilter;
  color.generateMipmaps = false;
  color.colorSpace = THREE.SRGBColorSpace;

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.magFilter = THREE.NearestFilter;
  bump.minFilter = THREE.NearestFilter;
  bump.generateMipmaps = false;
  bump.colorSpace = THREE.NoColorSpace;

  const rough = new THREE.CanvasTexture(roughCanvas);
  rough.magFilter = THREE.NearestFilter;
  rough.minFilter = THREE.NearestFilter;
  rough.generateMipmaps = false;
  rough.colorSpace = THREE.NoColorSpace;

  return { colorCanvas, bumpCanvas, roughCanvas, color, bump, rough };
}

function drawDirt(px: PixelWriter, seedOffset = 0, heightStart = 0): void {
  const palette: RGB[] = [
    hex(0x6e4323),
    hex(0x7e4e2a),
    hex(0x8e5b34),
    hex(0x9a653c),
    hex(0x633b1e),
  ];
  for (let y = heightStart; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const n2 = hash2D(x >> 2, y >> 2, 11 + seedOffset);
      const n1 = hash2D(x >> 1, y >> 1, 29 + seedOffset);
      let col = palette[Math.floor(n2 * palette.length) % palette.length];
      col = shade(col, (n1 - 0.5) * 18);
      // Occasional tiny pebbles
      const pebble = hash2D(x >> 1, y >> 1, 97 + seedOffset);
      let bump = 112 + n1 * 42;
      if (pebble > 0.945) {
        col = hex(0x8b867d);
        bump = 178;
      } else if (pebble < 0.04) {
        col = hex(0x4e2e16);
        bump = 76;
      }
      px(x, y, col, 255, bump, 232);
    }
  }
}

function drawGrassTop(px: PixelWriter): void {
  const palette: RGB[] = [
    hex(0x4c912b),
    hex(0x579e33),
    hex(0x64ad3a),
    hex(0x70ba42),
    hex(0x468626),
  ];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const n4 = hash2D(x >> 2, y >> 2, 203);
      const n2 = hash2D(x >> 1, y >> 1, 211);
      const fine = hash2D(x, y, 223);
      const idx = Math.floor((n4 * 0.65 + n2 * 0.35) * palette.length) % palette.length;
      let col = shade(palette[idx], (fine - 0.5) * 14);
      // Subtle grass blades & clover flecks
      let bump = 115 + n2 * 52;
      if (fine > 0.955 && n2 > 0.6) {
        col = shade(hex(0x84cc4e), 10);
        bump = 165;
      } else if (n4 > 0.96 && (x % 4 < 2) && (y % 4 < 2)) {
        col = hex(0x9be05a);
      }
      px(x, y, col, 255, bump, 224);
    }
  }
}

function drawGrassSide(px: PixelWriter): void {
  drawDirt(px, 5, 0);
  const gPal: RGB[] = [hex(0x498e29), hex(0x59a134), hex(0x68b33c), hex(0x75c046)];
  for (let x = 0; x < SIZE; x++) {
    const cx = x >> 1;
    const wave =
      14 +
      Math.floor(hash2D(cx, 1, 307) * 9) +
      Math.floor(Math.sin(cx * 0.85) * 3);
    for (let y = 0; y < wave; y++) {
      const n2 = hash2D(x >> 1, y >> 1, 313);
      let col = gPal[Math.floor(n2 * gPal.length) % gPal.length];
      let bump = 148 + n2 * 28;
      if (y === wave - 1) {
        // Dark drop shadow under overhang
        px(x, y + 1, shade(hex(0x52311a), -12), 255, 70, 240);
        px(x, y + 2, shade(hex(0x633b1e), -6), 255, 86, 236);
        col = shade(col, -20);
        bump = 175;
      } else if (y < 3) {
        col = shade(col, 14);
      }
      px(x, y, col, 255, bump, 220);
    }
  }
}

function drawStone(px: PixelWriter, seedOffset = 0): void {
  const palette: RGB[] = [
    hex(0x6f7479),
    hex(0x7d8288),
    hex(0x8c9197),
    hex(0x9aa0a6),
    hex(0x64696e),
  ];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const strata = hash2D(x >> 3, y >> 2, 401 + seedOffset);
      const chip = hash2D(x >> 1, y >> 1, 419 + seedOffset);
      let col = palette[Math.floor((strata * 0.7 + chip * 0.3) * palette.length) % palette.length];
      col = shade(col, (hash2D(x, y, 431 + seedOffset) - 0.5) * 10);
      let bump = 112 + strata * 48 + chip * 22;
      // Subtle horizontal masonry seams
      if ((y === 16 || y === 34 || y === 50) && hash2D(x >> 2, y, 443 + seedOffset) > 0.35) {
        col = shade(col, -22);
        bump = 65;
      }
      px(x, y, col, 255, bump, 228);
    }
  }
}

function drawOre(
  px: PixelWriter,
  r: () => number,
  seedOffset: number,
  core: RGB,
  highlight: RGB,
  shadow: RGB,
  roughVal: number,
): void {
  drawStone(px, seedOffset);
  const clusters = [
    [12, 14], [38, 12], [24, 28], [48, 30],
    [14, 46], [34, 48], [46, 50],
  ];
  for (const [bx, by] of clusters) {
    const cx = bx + Math.floor((r() - 0.5) * 6);
    const cy = by + Math.floor((r() - 0.5) * 6);
    const radX = 3 + Math.floor(r() * 3);
    const radY = 2 + Math.floor(r() * 3);
    // Dark recessed pocket border
    for (let dy = -radY - 1; dy <= radY + 1; dy++) {
      for (let dx = -radX - 1; dx <= radX + 1; dx++) {
        const dist = (dx * dx) / ((radX + 1) * (radX + 1)) + (dy * dy) / ((radY + 1) * (radY + 1));
        if (dist <= 1.05) {
          const inner = (dx * dx) / (radX * radX) + (dy * dy) / (radY * radY);
          if (inner <= 0.92) {
            const isHi = dx + dy < -1;
            const isLo = dx + dy > 2;
            const c = isHi ? highlight : isLo ? shadow : core;
            px(cx + dx, cy + dy, c, 255, isHi ? 215 : 185, roughVal);
          } else {
            px(cx + dx, cy + dy, shade(hex(0x4c5055), -10), 255, 72, 232);
          }
        }
      }
    }
  }
}

function drawLogSide(px: PixelWriter): void {
  const barkPal: RGB[] = [hex(0x4e331b), hex(0x5f3f23), hex(0x6e4a2b), hex(0x7c5432), hex(0x3f2814)];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const colBand = x >> 2;
      const ridge = (x % 8 === 0 || x % 8 === 1) ? -18 : (x % 8 === 4 ? 10 : 0);
      const streak = hash2D(colBand, y >> 3, 503);
      const knot = Math.hypot((x - 22) * 1.2, (y - 34) * 0.7) < 4.5;
      let c = barkPal[Math.floor(streak * barkPal.length) % barkPal.length];
      c = shade(c, ridge + (hash2D(x >> 1, y >> 1, 509) - 0.5) * 16);
      let bump = 128 + ridge * 2.1 + streak * 30;
      if (knot) {
        c = shade(hex(0x3c2512), -8);
        bump = 70;
      }
      px(x, y, c, 255, bump, 224);
    }
  }
}

function drawLogTop(px: PixelWriter): void {
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = Math.abs(x - 31.5);
      const dy = Math.abs(y - 31.5);
      const dCheb = Math.max(dx, dy);
      const dMix = dCheb * 0.68 + Math.hypot(dx, dy) * 0.32;
      if (dCheb >= 27) {
        const bark = shade(hex(0x5a3c21), (hash2D(x >> 1, y >> 1, 557) - 0.5) * 28);
        px(x, y, bark, 255, 165, 228);
      } else {
        const ring = Math.floor(dMix / 4.2) % 2 === 0;
        const base = ring ? hex(0xc59b63) : hex(0xa97d48);
        const fine = (hash2D(x >> 1, y >> 1, 563) - 0.5) * 16;
        const crack = Math.abs(x - 32) < 1 && y > 32 && y < 52;
        px(x, y, crack ? hex(0x78522b) : shade(base, fine), 255, ring ? 138 : 112, 206);
      }
    }
  }
}

function drawLeaves(px: PixelWriter): void {
  const leafPal: RGB[] = [hex(0x2d6b1f), hex(0x3b8028), hex(0x4b9432), hex(0x5ca83d), hex(0x235818)];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      // Chunky 2x2 / 4x4 leaf clusters with clean alpha cutouts
      const bx = x >> 2;
      const by = y >> 2;
      const hole = hash2D(bx, by, 601);
      const edge = Math.min(x, y, SIZE - 1 - x, SIZE - 1 - y) < 3;
      if (!edge && hole < 0.14 && hash2D(x >> 1, y >> 1, 613) < 0.65) {
        px(x, y, [0, 0, 0], 0, 0, 220);
      } else {
        const n2 = hash2D(x >> 1, y >> 1, 619);
        const n4 = hash2D(bx, by, 631);
        let c = leafPal[Math.floor((n4 * 0.6 + n2 * 0.4) * leafPal.length) % leafPal.length];
        if (n2 > 0.86) c = shade(c, 22);
        else if (n2 < 0.12) c = shade(c, -22);
        px(x, y, c, 255, 110 + n2 * 70, 212);
      }
    }
  }
}

function drawSand(px: PixelWriter): void {
  const pal: RGB[] = [hex(0xd6be7d), hex(0xe1cc8d), hex(0xe9d79b), hex(0xcfb572)];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const ripple = Math.sin((y + Math.sin(x * 0.15) * 3) * 0.25) * 8;
      const n2 = hash2D(x >> 1, y >> 1, 701);
      const fine = hash2D(x, y, 709);
      let c = pal[Math.floor(n2 * pal.length) % pal.length];
      c = shade(c, ripple + (fine - 0.5) * 14);
      px(x, y, c, 255, 120 + ripple * 2 + n2 * 18, 240);
    }
  }
}

function drawPlanks(px: PixelWriter): void {
  const basePal: RGB[] = [hex(0xb0824a), hex(0xbc8e54), hex(0xa67740), hex(0xc6985e)];
  for (let y = 0; y < SIZE; y++) {
    const row = y >> 4; // 4 planks tall
    const localY = y % 16;
    const offset = row % 2 === 0 ? 0 : 28;
    for (let x = 0; x < SIZE; x++) {
      const seamH = localY === 15;
      const hiH = localY === 0;
      const seamV = (x + offset) % 64 === 0 || (x + offset) % 64 === 32;
      const grain = hash2D(x >> 3, y >> 1, 809 + row * 19);
      let c = basePal[row % basePal.length];
      c = shade(c, (grain - 0.5) * 22);
      let bump = 132 + (grain - 0.5) * 20;
      if (seamH || seamV) {
        c = shade(c, -48);
        bump = 56;
      } else if (hiH) {
        c = shade(c, 18);
        bump = 165;
      }
      // Small wooden nail pegs near vertical seams
      if ((localY === 3 || localY === 12) && ((x + offset) % 32 === 3 || (x + offset) % 32 === 29)) {
        c = hex(0x6b4b28);
        bump = 96;
      }
      px(x, y, c, 255, bump, 200);
    }
  }
}

function drawGlass(px: PixelWriter): void {
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const outer = x < 4 || y < 4 || x >= SIZE - 4 || y >= SIZE - 4;
      const bevel = x === 4 || y === 4 || x === SIZE - 5 || y === SIZE - 5;
      const shine1 = x + y >= 16 && x + y <= 21 && x > 7 && x < 24 && y > 7 && y < 24;
      const shine2 = x + y >= 26 && x + y <= 28 && x > 10 && x < 30 && y > 6 && y < 24;
      const glint = x + y >= 92 && x + y <= 96 && x > 38 && x < 56 && y > 38 && y < 56;
      if (outer) {
        const edgeShade = x < 2 || y < 2 ? 12 : -8;
        px(x, y, shade(hex(0xc8e4f0), edgeShade), 255, 195, 42);
      } else if (bevel) {
        px(x, y, hex(0x96bfd4), 215, 120, 48);
      } else if (shine1 || glint) {
        px(x, y, hex(0xffffff), 215, 132, 24);
      } else if (shine2) {
        px(x, y, hex(0xeaf8ff), 155, 130, 28);
      } else {
        px(x, y, hex(0xbce6f7), 72, 128, 30);
      }
    }
  }
}

function drawLantern(px: PixelWriter): void {
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const outer = x < 7 || x >= SIZE - 7 || y < 8 || y >= SIZE - 8;
      const bar = x >= 29 && x <= 34;
      const cross = y >= 29 && y <= 34;
      if (outer || bar || cross) {
        const hi = x === 7 || y === 8 || x === 29 || y === 29;
        const c = hi ? hex(0x5a524d) : hex(0x342f2c);
        px(x, y, c, 255, 195, 118);
      } else {
        const dx = (x - 31.5) / 24;
        const dy = (y - 31.5) / 24;
        const dist = Math.hypot(dx, dy);
        const core = mix(hex(0xfff7c4), hex(0xff9b28), Math.min(1, dist * 1.15));
        const flicker = (hash2D(x >> 2, y >> 2, 911) - 0.5) * 14;
        px(x, y, shade(core, flicker), 255, 120, 75);
      }
    }
  }
}

function drawTableTop(px: PixelWriter): void {
  drawPlanks(px);
  // Crisp inlaid 3x3 crafting grid framed with dark walnut border
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const border = x < 5 || x >= SIZE - 5 || y < 5 || y >= SIZE - 5;
      const inGrid = x >= 5 && x < SIZE - 5 && y >= 5 && y < SIZE - 5;
      const gx = x - 5;
      const gy = y - 5;
      const cellLine = inGrid && (gx % 18 === 0 || gx % 18 === 1 || gy % 18 === 0 || gy % 18 === 1);
      if (border) {
        px(x, y, shade(hex(0x6c4322), (x < 3 || y < 3) ? 14 : -12), 255, 178, 192);
      } else if (cellLine) {
        px(x, y, hex(0x4b2d15), 255, 68, 224);
      } else if (inGrid) {
        const n = (hash2D(x >> 2, y >> 2, 941) - 0.5) * 16;
        px(x, y, shade(hex(0xca965b), n), 255, 132, 184);
      }
    }
  }
}

function drawTableSide(px: PixelWriter): void {
  drawPlanks(px);
  // Dark mahogany top rim
  for (let y = 0; y < 9; y++) {
    for (let x = 0; x < SIZE; x++) {
      px(x, y, shade(hex(0x6e4422), y < 3 ? 14 : -8), 255, 176, 196);
    }
  }
  // Draw miniature iron saw (left) and hammer (right) mounted on side
  for (let y = 18; y < 48; y++) {
    for (let x = 14; x < 24; x++) {
      const blade = y >= 28 && x >= 15 && x <= 22;
      const tooth = blade && x === 22 && y % 4 < 2;
      const handle = y < 28 && x >= 16 && x <= 21;
      if (handle) px(x, y, hex(0x523118), 255, 170, 180);
      else if (blade || tooth) px(x, y, hex(0xb5bcc4), 255, 188, 96);
    }
  }
  // Hammer
  for (let y = 19; y < 48; y++) {
    for (let x = 35; x < 51; x++) {
      const head = y >= 19 && y <= 26 && x >= 36 && x <= 50;
      const shaft = y > 26 && x >= 42 && x <= 45;
      if (head) px(x, y, shade(hex(0x9ca4ad), y < 22 ? 22 : -14), 255, 198, 92);
      else if (shaft) px(x, y, hex(0x6b4523), 255, 170, 196);
    }
  }
}

function drawFurnaceSide(px: PixelWriter): void {
  drawStone(px, 27);
  for (let i = 0; i < SIZE; i++) {
    for (let b = 0; b < 4; b++) {
      px(i, b, hex(0x55595e), 255, 182, 215);
      px(i, SIZE - 1 - b, hex(0x4b4f54), 255, 165, 224);
      px(b, i, hex(0x50545a), 255, 172, 220);
      px(SIZE - 1 - b, i, hex(0x50545a), 255, 172, 220);
    }
  }
}

function drawFurnaceFront(px: PixelWriter, lit: boolean): void {
  drawFurnaceSide(px);
  // Upper vent slit
  for (let y = 16; y <= 23; y++) {
    for (let x = 14; x < 50; x++) {
      px(x, y, y < 19 ? hex(0x282a2e) : hex(0x43464b), 255, 64, 232);
    }
  }
  // Stone hearth frame
  for (let y = 31; y < 56; y++) {
    for (let x = 13; x < 51; x++) {
      const arch = x < 17 || x >= 47 || y < 35 || y >= 52;
      if (arch) {
        px(x, y, shade(hex(0x61656b), y < 34 ? 12 : -10), 255, 186, 215);
      } else if (!lit) {
        const coalBed = y >= 46 && hash2D(x >> 1, y >> 1, 967) > 0.35;
        px(x, y, coalBed ? hex(0x363434) : hex(0x1f2023), 255, 58, 240);
      } else {
        // Warm glowing embers & dancing flames
        const ny = (y - 35) / 17;
        const wave = Math.sin(x * 0.45) * 0.14;
        if (ny + wave > 0.62) {
          const c = hash2D(x >> 1, y >> 1, 977) > 0.45 ? hex(0xfff1a0) : hex(0xffa724);
          px(x, y, c, 255, 92, 80);
        } else if (ny + wave > 0.34) {
          px(x, y, hex(0xff6b14), 255, 80, 96);
        } else {
          px(x, y, hex(0x521d0c), 255, 64, 210);
        }
      }
    }
  }
}

function drawDoorFace(px: PixelWriter): void {
  const oak: RGB[] = [hex(0x9a6b38), hex(0xaa7842), hex(0x8e6030), hex(0xb5824a)];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const frame = x < 8 || x >= SIZE - 8 || y < 8 || y >= SIZE - 8 || (y >= 30 && y <= 35);
      // 4 crisp upper window panes (alpha cutout so light passes through!)
      const inUpperWinY = (y >= 11 && y <= 19) || (y >= 21 && y <= 28);
      const inUpperWinX = (x >= 13 && x <= 29) || (x >= 35 && x <= 51);
      if (inUpperWinY && inUpperWinX) {
        px(x, y, [0, 0, 0], 0, 0, 100);
        continue;
      }
      // Lower recessed panels
      const inLowerP = y >= 40 && y <= 52 && ((x >= 13 && x <= 28) || (x >= 36 && x <= 51));
      const grain = hash2D(x >> 3, y >> 1, 991);
      let c = oak[Math.floor(grain * oak.length) % oak.length];
      let bump = 136;
      if (frame) {
        c = shade(c, -18);
        bump = 178;
      } else if (inLowerP) {
        const edge = x === 13 || y === 40 || x === 28 || y === 52 || x === 36 || x === 51;
        c = shade(c, edge ? -34 : -8);
        bump = edge ? 78 : 108;
      }
      // Brass door handle
      if (x >= 47 && x <= 53 && y >= 33 && y <= 39) {
        c = (x < 50 && y < 36) ? hex(0xffe078) : hex(0xc7922e);
        px(x, y, c, 255, 224, 58);
        continue;
      }
      px(x, y, c, 255, bump, 198);
    }
  }
}

function drawDoorSide(px: PixelWriter): void {
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const grain = hash2D(x >> 2, y >> 1, 997);
      px(x, y, shade(hex(0x8a5d2f), (grain - 0.5) * 20), 255, 130 + grain * 20, 200);
    }
  }
}

// --------- 64x64 non-block pixel art item sprites ---------
function createItemSprite(draw: (px: PixelWriter) => void): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const g = canvas.getContext('2d')!;
  const img = g.createImageData(SIZE, SIZE);
  const px: PixelWriter = (x, y, col, alpha = 255) => {
    if (x < 0 || x >= SIZE || y < 0 || y >= SIZE) return;
    const i = (y * SIZE + x) * 4;
    img.data[i] = clampByte(col[0]);
    img.data[i + 1] = clampByte(col[1]);
    img.data[i + 2] = clampByte(col[2]);
    img.data[i + 3] = clampByte(alpha);
  };
  draw(px);

  // Add crisp 1px dark outline around sprite alpha silhouette
  const copy = new Uint8ClampedArray(img.data);
  const hasA = (x: number, y: number) =>
    x >= 0 && x < SIZE && y >= 0 && y < SIZE && copy[(y * SIZE + x) * 4 + 3] > 200;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      if (copy[i + 3] > 10) continue;
      if (hasA(x - 1, y) || hasA(x + 1, y) || hasA(x, y - 1) || hasA(x, y + 1)) {
        img.data[i] = 28;
        img.data[i + 1] = 24;
        img.data[i + 2] = 24;
        img.data[i + 3] = 215;
      }
    }
  }
  g.putImageData(img, 0, 0);
  return canvas;
}

function drawStickSprite(px: PixelWriter): void {
  for (let t = 12; t <= 51; t++) {
    const x = t;
    const y = SIZE - 1 - t;
    for (let w = -2; w <= 2; w++) {
      const edge = Math.abs(w) === 2;
      const band = (t >> 2) % 2 === 0;
      const c = edge ? hex(0x5e3c1c) : band ? hex(0xa8763e) : hex(0x8e6030);
      px(x + w, y, c);
      px(x + w, y - 1, c);
    }
  }
}

function drawCoalSprite(px: PixelWriter): void {
  for (let y = 12; y < 52; y++) {
    for (let x = 12; x < 52; x++) {
      const dx = (x - 32) / 18;
      const dy = (y - 33) / 16;
      const wobble = Math.sin(x * 0.25) * 0.08 + Math.cos(y * 0.3) * 0.08;
      if (dx * dx + dy * dy + wobble < 0.92) {
        const hi = dx + dy < -0.55;
        const spec = (x >= 22 && x <= 28 && y >= 22 && y <= 26) || (x >= 36 && x <= 39 && y >= 32 && y <= 35);
        const shadeV = hash2D(x >> 2, y >> 2, 1021);
        let c = spec ? hex(0x6e737c) : hi ? hex(0x474a52) : shadeV > 0.5 ? hex(0x282a30) : hex(0x1b1c20);
        px(x, y, c);
      }
    }
  }
}

function drawIronIngotSprite(px: PixelWriter): void {
  for (let y = 20; y < 46; y++) {
    const t = (y - 20) / 26;
    const xL = Math.round(16 - t * 6);
    const xR = Math.round(48 + t * 4);
    for (let x = xL; x <= xR; x++) {
      let c: RGB;
      if (y < 29) {
        c = mix(hex(0xf4f7fa), hex(0xcad2da), (x - xL) / (xR - xL));
      } else if (y < 32) {
        c = hex(0xffffff);
      } else {
        c = mix(hex(0x9ca5b0), hex(0x767f8a), (x - xL) / (xR - xL));
      }
      if (y === 20 || y === 45 || x === xL || x === xR) c = shade(c, -30);
      px(x, y, c);
    }
  }
}

function drawPickaxeSprite(headHi: number, headMid: number, headLo: number): (px: PixelWriter) => void {
  const hi = hex(headHi);
  const mid = hex(headMid);
  const lo = hex(headLo);
  return (px) => {
    // Diagonal wooden handle
    for (let t = 11; t <= 46; t++) {
      const x = t;
      const y = SIZE - 1 - t;
      for (let w = -2; w <= 2; w++) {
        px(x + w, y, Math.abs(w) === 2 ? hex(0x5e3c1c) : hex(0x9c6d38));
        px(x + w, y - 1, Math.abs(w) === 2 ? hex(0x5e3c1c) : hex(0x885b2c));
      }
    }
    // Curved pickaxe head at top-right
    for (let u = -18; u <= 18; u++) {
      const hx = Math.round(42 + u * 0.68);
      const hy = Math.round(19 + Math.abs(u) * 0.42 + u * 0.36);
      const thick = Math.abs(u) > 13 ? 2 : 3;
      for (let k = -thick; k <= thick; k++) {
        const pxX = hx + Math.round(k * 0.55);
        const pxY = hy - Math.round(k * 0.85);
        const c = k >= 2 ? hi : k <= -2 ? lo : mid;
        px(pxX, pxY, c);
        px(pxX + 1, pxY, c);
        px(pxX, pxY + 1, c);
      }
    }
  };
}

// --------- 96x96 Isometric Cube Thumbnail Renderer ---------
function drawFaceIso(
  ctx: CanvasRenderingContext2D,
  img: HTMLCanvasElement,
  ax: number, ay: number,
  bx: number, by: number,
  cx: number, cy: number,
  brightness: number,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.lineTo(bx + (cx - ax), by + (cy - ay));
  ctx.lineTo(cx, cy);
  ctx.closePath();
  ctx.clip();

  const m11 = (bx - ax) / SIZE;
  const m12 = (by - ay) / SIZE;
  const m21 = (cx - ax) / SIZE;
  const m22 = (cy - ay) / SIZE;
  ctx.setTransform(m11, m12, m21, m22, ax, ay);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0);

  if (brightness < 1) {
    ctx.fillStyle = `rgba(16, 22, 30, ${(1 - brightness).toFixed(2)})`;
    ctx.fillRect(0, 0, SIZE, SIZE);
  } else if (brightness > 1) {
    ctx.fillStyle = `rgba(255, 255, 255, ${(brightness - 1).toFixed(2)})`;
    ctx.fillRect(0, 0, SIZE, SIZE);
  }
  ctx.restore();
}

function renderIsoBlockIcon(top: HTMLCanvasElement, left: HTMLCanvasElement, right: HTMLCanvasElement): string {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const g = c.getContext('2d')!;
  const cx = 48;
  const topY = 8;
  const dx = 36;
  const dy = 18;
  const h = 42;

  // Top diamond
  drawFaceIso(g, top, cx, topY, cx + dx, topY + dy, cx - dx, topY + dy, 1.07);
  // Left face
  drawFaceIso(g, left, cx - dx, topY + dy, cx, topY + dy * 2, cx - dx, topY + dy + h, 0.90);
  // Right face
  drawFaceIso(g, right, cx, topY + dy * 2, cx + dx, topY + dy, cx, topY + dy * 2 + h, 0.72);

  // Subtle silhouette stroke
  g.save();
  g.strokeStyle = 'rgba(18, 22, 28, 0.65)';
  g.lineWidth = 2;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(cx, topY);
  g.lineTo(cx + dx, topY + dy);
  g.lineTo(cx + dx, topY + dy + h);
  g.lineTo(cx, topY + dy * 2 + h);
  g.lineTo(cx - dx, topY + dy + h);
  g.lineTo(cx - dx, topY + dy);
  g.closePath();
  g.stroke();
  g.restore();

  return c.toDataURL('image/png');
}

export const SHADE_LEVELS = [0.56, 0.66, 0.76, 0.86, 0.96, 1.05, 1.14] as const;

export function isOpaqueBlock(type: BlockId): boolean {
  return type !== 'leaves' && type !== 'glass' && type !== 'door';
}

function bakeShadedCanvases(
  source: HTMLCanvasElement,
  emissiveMode: 'none' | 'lantern' | 'furnace_lit',
): HTMLCanvasElement[] {
  const sg = source.getContext('2d')!;
  const srcData = sg.getImageData(0, 0, SIZE, SIZE).data;
  const out: HTMLCanvasElement[] = [];

  for (let li = 0; li < SHADE_LEVELS.length; li++) {
    const baseLevel = SHADE_LEVELS[li];
    const c = document.createElement('canvas');
    c.width = SIZE;
    c.height = SIZE;
    const g = c.getContext('2d')!;
    const img = g.createImageData(SIZE, SIZE);
    const dst = img.data;

    for (let i = 0; i < srcData.length; i += 4) {
      const a = srcData[i + 3];
      if (a === 0) {
        dst[i] = 0;
        dst[i + 1] = 0;
        dst[i + 2] = 0;
        dst[i + 3] = 0;
        continue;
      }
      const r = srcData[i];
      const gr = srcData[i + 1];
      const b = srcData[i + 2];
      let level: number = baseLevel;

      if (emissiveMode === 'lantern') {
        if (r > 180 && gr > 110) {
          level = Math.max(0.98, Math.min(1.08, baseLevel + 0.14));
        }
      } else if (emissiveMode === 'furnace_lit') {
        if (r > 150 && gr > 65 && r > b * 2) {
          level = Math.max(1.0, Math.min(1.12, baseLevel + 0.18));
        }
      }

      dst[i] = clampByte(r * level);
      dst[i + 1] = clampByte(gr * level);
      dst[i + 2] = clampByte(b * level);
      dst[i + 3] = a;
    }

    g.putImageData(img, 0, 0);
    out.push(c);
  }
  return out;
}

function nearestShadeIndex(brightness: number): number {
  let best = 0;
  let bestDist = Math.abs(brightness - SHADE_LEVELS[0]);
  for (let i = 1; i < SHADE_LEVELS.length; i++) {
    const d = Math.abs(brightness - SHADE_LEVELS[i]);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}

export interface AssetBank {
  materials: Record<BlockId | 'furnace_lit', THREE.Material | THREE.Material[]>;
  iconURL: Record<ItemId, string>;
  getFaceCanvas: (
    meshKey: BlockId | 'furnace_lit',
    boxFaceIdx: 0 | 1 | 2 | 3 | 4 | 5,
    brightness: number,
  ) => HTMLCanvasElement;
  isOpaqueBlock: (type: BlockId) => boolean;
  markNeedsUpdate: () => void;
  dispose: () => void;
}

export function createAssetBank(): AssetBank {
  const texSets: Record<string, TexSet> = {
    grass_top: createSurface(101, (px) => drawGrassTop(px), true, 224),
    grass_side: createSurface(102, (px) => drawGrassSide(px), true, 226),
    dirt: createSurface(103, (px) => drawDirt(px), true, 234),
    stone: createSurface(104, (px) => drawStone(px), true, 228),
    log_side: createSurface(105, (px) => drawLogSide(px), true, 224),
    log_top: createSurface(106, (px) => drawLogTop(px), true, 212),
    leaves: createSurface(107, (px) => drawLeaves(px), false, 214),
    coal_ore: createSurface(
      108,
      (px, r) => drawOre(px, r, 17, hex(0x282a2e), hex(0x4b5059), hex(0x16171a), 115),
      true,
      224,
    ),
    iron_ore: createSurface(
      109,
      (px, r) => drawOre(px, r, 23, hex(0xd19f75), hex(0xf0caa3), hex(0x9a6d4b), 88),
      true,
      220,
    ),
    sand: createSurface(110, (px) => drawSand(px), true, 240),
    planks: createSurface(111, (px) => drawPlanks(px), true, 200),
    glass: createSurface(112, (px) => drawGlass(px), false, 34),
    lantern: createSurface(113, (px) => drawLantern(px), true, 90),
    table_top: createSurface(114, (px) => drawTableTop(px), true, 192),
    table_side: createSurface(115, (px) => drawTableSide(px), true, 196),
    furnace_side: createSurface(116, (px) => drawFurnaceSide(px), true, 220),
    furnace_front: createSurface(117, (px) => drawFurnaceFront(px, false), true, 220),
    furnace_front_lit: createSurface(118, (px) => drawFurnaceFront(px, true), true, 195),
    door_front: createSurface(119, (px) => drawDoorFace(px), true, 198),
    door_side: createSurface(120, (px) => drawDoorSide(px), true, 200),
  };

  // Pre-bake 7 discrete lighting variants for each of the 20 procedural block surfaces
  const shadedSurfaces: Record<string, HTMLCanvasElement[]> = {};
  for (const [k, s] of Object.entries(texSets)) {
    const emissiveMode = k === 'lantern' ? 'lantern' : k === 'furnace_front_lit' ? 'furnace_lit' : 'none';
    shadedSurfaces[k] = bakeShadedCanvases(s.colorCanvas, emissiveMode);
  }

  // Matches Three.js BoxGeometry material order: 0:+X, 1:-X, 2:+Y, 3:-Y, 4:+Z (front), 5:-Z
  const faceTexMap: Record<BlockId | 'furnace_lit', [string, string, string, string, string, string]> = {
    grass: ['grass_side', 'grass_side', 'grass_top', 'dirt', 'grass_side', 'grass_side'],
    dirt: ['dirt', 'dirt', 'dirt', 'dirt', 'dirt', 'dirt'],
    stone: ['stone', 'stone', 'stone', 'stone', 'stone', 'stone'],
    log: ['log_side', 'log_side', 'log_top', 'log_top', 'log_side', 'log_side'],
    leaves: ['leaves', 'leaves', 'leaves', 'leaves', 'leaves', 'leaves'],
    coal_ore: ['coal_ore', 'coal_ore', 'coal_ore', 'coal_ore', 'coal_ore', 'coal_ore'],
    iron_ore: ['iron_ore', 'iron_ore', 'iron_ore', 'iron_ore', 'iron_ore', 'iron_ore'],
    sand: ['sand', 'sand', 'sand', 'sand', 'sand', 'sand'],
    planks: ['planks', 'planks', 'planks', 'planks', 'planks', 'planks'],
    glass: ['glass', 'glass', 'glass', 'glass', 'glass', 'glass'],
    lantern: ['lantern', 'lantern', 'lantern', 'lantern', 'lantern', 'lantern'],
    table: ['table_side', 'table_side', 'table_top', 'planks', 'table_side', 'table_side'],
    furnace: ['furnace_side', 'furnace_side', 'furnace_side', 'furnace_side', 'furnace_front', 'furnace_side'],
    furnace_lit: ['furnace_side', 'furnace_side', 'furnace_side', 'furnace_side', 'furnace_front_lit', 'furnace_side'],
    door: ['door_side', 'door_side', 'door_side', 'door_side', 'door_front', 'door_front'],
  };

  const getFaceCanvas = (
    meshKey: BlockId | 'furnace_lit',
    boxFaceIdx: 0 | 1 | 2 | 3 | 4 | 5,
    brightness: number,
  ): HTMLCanvasElement => {
    const texKey = faceTexMap[meshKey][boxFaceIdx];
    const variants = shadedSurfaces[texKey];
    return variants[nearestShadeIndex(brightness)];
  };

  const std = (key: string, opts?: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => {
    const s = texSets[key];
    return new THREE.MeshStandardMaterial({
      map: s.color,
      bumpMap: s.bump,
      bumpScale: 0.04,
      roughnessMap: s.rough,
      roughness: 1.0,
      metalness: 0.04,
      ...opts,
    });
  };

  const six = (
    side: string,
    top: string,
    bottom = top,
    front?: string,
    frontOpts?: THREE.MeshStandardMaterialParameters,
  ): THREE.Material[] => {
    const ms = std(side);
    const mt = std(top);
    const mb = bottom === top ? mt : std(bottom);
    const mf = front ? std(front, frontOpts) : ms;
    // BoxGeometry material order: +X, -X, +Y, -Y, +Z (front), -Z
    return [ms, ms, mt, mb, mf, ms];
  };

  const materials: Record<BlockId | 'furnace_lit', THREE.Material | THREE.Material[]> = {
    grass: six('grass_side', 'grass_top', 'dirt'),
    dirt: std('dirt'),
    stone: std('stone', { bumpScale: 0.055 }),
    log: six('log_side', 'log_top', 'log_top'),
    leaves: std('leaves', {
      alphaTest: 0.5,
      side: THREE.DoubleSide,
      bumpScale: 0.035,
    }),
    coal_ore: std('coal_ore', { bumpScale: 0.06, metalness: 0.12 }),
    iron_ore: std('iron_ore', { bumpScale: 0.06, metalness: 0.28 }),
    sand: std('sand', { bumpScale: 0.03 }),
    planks: std('planks', { bumpScale: 0.04 }),
    glass: std('glass', {
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      roughness: 0.14,
      metalness: 0.12,
      bumpScale: 0.015,
    }),
    lantern: std('lantern', {
      emissive: new THREE.Color(0xffaa36),
      emissiveMap: texSets.lantern.color,
      emissiveIntensity: 1.35,
      roughness: 0.4,
      metalness: 0.25,
    }),
    table: six('table_side', 'table_top', 'planks'),
    furnace: six('furnace_side', 'furnace_side', 'furnace_side', 'furnace_front'),
    furnace_lit: six('furnace_side', 'furnace_side', 'furnace_side', 'furnace_front_lit', {
      emissive: new THREE.Color(0xff6b1a),
      emissiveMap: texSets.furnace_front_lit.color,
      emissiveIntensity: 1.4,
    }),
    door: (() => {
      const side = std('door_side');
      const face = std('door_front', { alphaTest: 0.5, side: THREE.DoubleSide });
      return [side, side, side, side, face, face];
    })(),
  };

  // Isometric thumbnails for all 14 blocks
  const blockIconFaces: Record<BlockId, [string, string, string]> = {
    grass: ['grass_top', 'grass_side', 'grass_side'],
    dirt: ['dirt', 'dirt', 'dirt'],
    stone: ['stone', 'stone', 'stone'],
    log: ['log_top', 'log_side', 'log_side'],
    leaves: ['leaves', 'leaves', 'leaves'],
    coal_ore: ['coal_ore', 'coal_ore', 'coal_ore'],
    iron_ore: ['iron_ore', 'iron_ore', 'iron_ore'],
    sand: ['sand', 'sand', 'sand'],
    planks: ['planks', 'planks', 'planks'],
    glass: ['glass', 'glass', 'glass'],
    lantern: ['lantern', 'lantern', 'lantern'],
    table: ['table_top', 'table_side', 'table_side'],
    furnace: ['furnace_side', 'furnace_front', 'furnace_side'],
    door: ['door_side', 'door_front', 'door_side'],
  };

  const sprites: Record<string, HTMLCanvasElement> = {
    stick: createItemSprite(drawStickSprite),
    coal: createItemSprite(drawCoalSprite),
    iron_ingot: createItemSprite(drawIronIngotSprite),
    wpick: createItemSprite(drawPickaxeSprite(0xd6a66a, 0xb5854b, 0x7e572b)),
    spick: createItemSprite(drawPickaxeSprite(0xc4cbd4, 0x8f96a0, 0x5c626b)),
    ipick: createItemSprite(drawPickaxeSprite(0xffffff, 0xd4dbe4, 0x8b95a2)),
  };

  const iconURL = {} as Record<ItemId, string>;
  for (const id of ALL_ITEM_IDS) {
    if (id in blockIconFaces) {
      const [t, l, r] = blockIconFaces[id as BlockId];
      iconURL[id] = renderIsoBlockIcon(
        texSets[t].colorCanvas,
        texSets[l].colorCanvas,
        texSets[r].colorCanvas,
      );
    } else {
      iconURL[id] = sprites[id].toDataURL('image/png');
    }
  }

  const markNeedsUpdate = () => {
    for (const s of Object.values(texSets)) {
      s.color.needsUpdate = true;
      s.bump.needsUpdate = true;
      s.rough.needsUpdate = true;
    }
  };

  const dispose = () => {
    for (const s of Object.values(texSets)) {
      s.color.dispose();
      s.bump.dispose();
      s.rough.dispose();
    }
    for (const m of Object.values(materials)) {
      if (Array.isArray(m)) m.forEach((mm) => mm.dispose());
      else m.dispose();
    }
  };

  return { materials, iconURL, getFaceCanvas, isOpaqueBlock, markNeedsUpdate, dispose };
}
