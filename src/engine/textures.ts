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
  color.minFilter = THREE.NearestMipmapLinearFilter;
  color.generateMipmaps = true;
  color.anisotropy = 4;
  color.wrapS = THREE.RepeatWrapping;
  color.wrapT = THREE.RepeatWrapping;
  color.colorSpace = THREE.SRGBColorSpace;
  color.needsUpdate = true;

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.magFilter = THREE.NearestFilter;
  bump.minFilter = THREE.NearestMipmapLinearFilter;
  bump.generateMipmaps = true;
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.colorSpace = THREE.NoColorSpace;
  bump.needsUpdate = true;

  const rough = new THREE.CanvasTexture(roughCanvas);
  rough.magFilter = THREE.NearestFilter;
  rough.minFilter = THREE.NearestMipmapLinearFilter;
  rough.generateMipmaps = true;
  rough.wrapS = THREE.RepeatWrapping;
  rough.wrapT = THREE.RepeatWrapping;
  rough.colorSpace = THREE.NoColorSpace;
  rough.needsUpdate = true;

  return { colorCanvas, bumpCanvas, roughCanvas, color, bump, rough };
}

function drawDirt(px: PixelWriter, seedOffset = 0, heightStart = 0): void {
  const palette: RGB[] = [
    hex(0x5e412a),
    hex(0x6b4a30),
    hex(0x795538),
    hex(0x866040),
    hex(0x936c4a),
  ];
  for (let y = heightStart; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const n2 = hash2D(x >> 2, y >> 2, 11 + seedOffset);
      const n1 = hash2D(x >> 1, y >> 1, 29 + seedOffset);
      let col = palette[Math.floor((n2 * 0.72 + n1 * 0.28) * palette.length) % palette.length];
      col = shade(col, (n1 - 0.5) * 14);
      const pebble = hash2D(x >> 1, y >> 1, 97 + seedOffset);
      let bump = 116 + n1 * 40;
      if (pebble > 0.945) {
        col = hex(0xa58566);
        bump = 182;
      } else if (pebble < 0.045) {
        col = hex(0x4c3220);
        bump = 76;
      }
      px(x, y, col, 255, bump, 236);
    }
  }
}

function drawGrassTop(px: PixelWriter): void {
  const palette: RGB[] = [
    hex(0x4f7f35),
    hex(0x5e8f3c),
    hex(0x6c9e45),
    hex(0x7aac4f),
    hex(0x8aba5a),
    hex(0x9cc766),
  ];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const n4 = hash2D(x >> 2, y >> 2, 203);
      const n2 = hash2D(x >> 1, y >> 1, 211);
      const fine = hash2D(x, y, 223);
      const idx = Math.floor((n4 * 0.62 + n2 * 0.38) * palette.length) % palette.length;
      let col = shade(palette[idx], (fine - 0.5) * 12);
      let bump = 118 + n2 * 48;
      if (fine > 0.955 && n2 > 0.52) {
        col = hex(0xa9d06e);
        bump = 166;
      } else if (fine < 0.04 && n2 < 0.45) {
        col = hex(0x4a7531);
        bump = 92;
      }
      px(x, y, col, 255, bump, 224);
    }
  }
}

function drawGrassSide(px: PixelWriter): void {
  drawDirt(px, 5, 0);
  const gPal: RGB[] = [
    hex(0x4f7f35),
    hex(0x5e8f3c),
    hex(0x6c9e45),
    hex(0x7aac4f),
    hex(0x8aba5a),
    hex(0x9cc766),
  ];
  for (let x = 0; x < SIZE; x++) {
    const cx = x >> 1;
    const wave =
      12 +
      Math.floor(hash2D(cx, 1, 307) * 10) +
      Math.floor(Math.sin(cx * 0.85) * 3);
    for (let y = 0; y < wave; y++) {
      const t = y / Math.max(1, wave);
      const n2 = hash2D(x >> 1, y >> 1, 313);
      const pIdx = Math.max(0, Math.min(gPal.length - 1, Math.floor((1 - t * 0.6) * 4 + n2 * 2)));
      let col = gPal[pIdx];
      let bump = 152 + n2 * 26;
      if (y === wave - 1) {
        px(x, y + 1, hex(0x4a7331), 255, 130, 228);
        px(x, y + 2, shade(hex(0x4c3220), -8), 255, 76, 238);
        col = hex(0x4a7331);
        bump = 178;
      } else if (y < 3) {
        col = shade(col, 14);
      }
      px(x, y, col, 255, bump, 226);
    }
  }
}

// Architectural cut stone masonry courses (studio-sync signature stone)
function drawStone(px: PixelWriter, seedOffset = 0): void {
  const palette: RGB[] = [
    hex(0x9c968b),
    hex(0xaba59a),
    hex(0xb8b2a7),
    hex(0xc4beb3),
    hex(0xcfc9be),
  ];
  const mortar = hex(0x7d776d);
  const rowH = 16;
  for (let y = 0; y < SIZE; y++) {
    const row = Math.floor(y / rowH);
    const localY = y % rowH;
    const offset = row % 2 === 0 ? 0 : 16;
    for (let x = 0; x < SIZE; x++) {
      const sx = (x + offset) % SIZE;
      const colBlock = Math.floor(sx / 32);
      const localX = sx % 32;
      const n2 = hash2D(x >> 2, y >> 2, 401 + seedOffset);
      const fine = hash2D(x >> 1, y >> 1, 419 + seedOffset);
      const blockTone = (hash2D(colBlock + row * 7, row, 433 + seedOffset) - 0.5) * 20;
      let col = shade(palette[Math.floor((n2 * 0.7 + fine * 0.3) * palette.length) % palette.length], blockTone);
      let bump = 132 + n2 * 28;
      if (localY === 0 || localY === 1 || localX === 0 || localX === 1) {
        col = mortar;
        bump = 64;
      } else if (localY === 2 || localY === 3) {
        col = shade(col, 18);
        bump = 176;
      } else if (localY === rowH - 1 || localY === rowH - 2) {
        col = shade(col, -20);
        bump = 96;
      }
      px(x, y, col, 255, bump, 222);
    }
  }
}

function drawRoughStone(px: PixelWriter, seedOffset = 0): void {
  const palette: RGB[] = [
    hex(0x868077),
    hex(0x958f85),
    hex(0xa39d92),
    hex(0xb0aa9f),
    hex(0xbcb6ab),
  ];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const strata = hash2D(x >> 3, y >> 2, 451 + seedOffset);
      const chip = hash2D(x >> 1, y >> 1, 463 + seedOffset);
      let col = palette[Math.floor((strata * 0.65 + chip * 0.35) * palette.length) % palette.length];
      col = shade(col, (hash2D(x, y, 479 + seedOffset) - 0.5) * 10);
      px(x, y, col, 255, 118 + strata * 44 + chip * 22, 224);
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
  drawRoughStone(px, seedOffset);
  const clusters = [
    [12, 14], [38, 12], [24, 28], [48, 30],
    [14, 46], [34, 48], [48, 50],
  ];
  for (const [bx, by] of clusters) {
    const cx = bx + Math.floor((r() - 0.5) * 5);
    const cy = by + Math.floor((r() - 0.5) * 5);
    const radX = 3 + Math.floor(r() * 3);
    const radY = 2 + Math.floor(r() * 3);
    for (let dy = -radY - 1; dy <= radY + 1; dy++) {
      for (let dx = -radX - 1; dx <= radX + 1; dx++) {
        const dist = (dx * dx) / ((radX + 1) * (radX + 1)) + (dy * dy) / ((radY + 1) * (radY + 1));
        if (dist <= 1.05) {
          const inner = (dx * dx) / (radX * radX) + (dy * dy) / (radY * radY);
          if (inner <= 0.92) {
            const isHi = dx + dy < -1;
            const isLo = dx + dy > 2;
            const c = isHi ? highlight : isLo ? shadow : core;
            px(cx + dx, cy + dy, c, 255, isHi ? 218 : 186, roughVal);
          } else {
            px(cx + dx, cy + dy, shade(hex(0x635e56), -8), 255, 74, 232);
          }
        }
      }
    }
  }
}

function drawLogSide(px: PixelWriter): void {
  const barkPal: RGB[] = [
    hex(0x4a321e),
    hex(0x5a3d25),
    hex(0x6a4a2d),
    hex(0x7a5636),
    hex(0x8a6340),
  ];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const colBand = x >> 2;
      const ridge = x % 8 === 0 || x % 8 === 1 ? -18 : x % 8 === 4 ? 10 : 0;
      const streak = hash2D(colBand, y >> 3, 503);
      let c = barkPal[Math.floor(streak * barkPal.length) % barkPal.length];
      c = shade(c, ridge + (hash2D(x >> 1, y >> 1, 509) - 0.5) * 14);
      let bump = 128 + ridge * 2.1 + streak * 28;
      if ((x === 14 || x === 34 || x === 50) && y % 20 > 3 && y % 20 < 17) {
        c = hex(0x3a2515);
        bump = 64;
      }
      px(x, y, c, 255, bump, 228);
    }
  }
}

function drawLogTop(px: PixelWriter): void {
  const ringPal: RGB[] = [hex(0xb48450), hex(0xc49561), hex(0xd2a671), hex(0xc08c58)];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = Math.abs(x - 31.5);
      const dy = Math.abs(y - 31.5);
      const dCheb = Math.max(dx, dy);
      if (dCheb >= 26) {
        const bark = shade(hex(0x5a3d25), (hash2D(x >> 1, y >> 1, 557) - 0.5) * 26);
        px(x, y, bark, 255, 165, 228);
      } else {
        const dist = Math.hypot(x - 31.5, y - 31.5) + (hash2D(x >> 1, y >> 1, 563) - 0.5) * 1.4;
        const ring = Math.floor(dist / 5.2);
        let c = ringPal[ring % ringPal.length];
        if (ring % 2 === 1) c = shade(c, -16);
        px(x, y, c, 255, ring % 2 === 0 ? 138 : 114, 214);
      }
    }
  }
}

// Solid rich 6-tone oak foliage (studio-sync depth without transparent holes)
function drawLeaves(px: PixelWriter): void {
  const leafPal: RGB[] = [
    hex(0x2f5a23),
    hex(0x3e6e2c),
    hex(0x4f8236),
    hex(0x619641),
    hex(0x77aa4f),
    hex(0x93bf5f),
  ];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const bx = x >> 2;
      const by = y >> 2;
      const n2 = hash2D(x >> 1, y >> 1, 619);
      const n4 = hash2D(bx, by, 631);
      const fine = hash2D(x, y, 647);
      let c = leafPal[Math.floor((n4 * 0.55 + n2 * 0.45) * leafPal.length) % leafPal.length];
      let bump = 128 + n2 * 52;
      if (n4 < 0.14 && n2 < 0.48) {
        c = hex(0x1f3d18);
        bump = 76;
      } else if (fine > 0.94 && n2 > 0.55) {
        c = hex(0xb9d77a);
        bump = 186;
      }
      px(x, y, c, 255, bump, 224);
    }
  }
}

function drawSand(px: PixelWriter): void {
  const pal: RGB[] = [hex(0xd4bd8a), hex(0xdcc795), hex(0xe3d0a2), hex(0xeadaae), hex(0xf1e4bd)];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const ripple = Math.sin((y + Math.sin(x * 0.15) * 3) * 0.25) * 6;
      const n2 = hash2D(x >> 1, y >> 1, 701);
      const fine = hash2D(x, y, 709);
      let c = pal[Math.floor(n2 * pal.length) % pal.length];
      if (fine > 0.96) c = hex(0xf8eecf);
      else if (fine < 0.04) c = hex(0xc3a774);
      else c = shade(c, ripple);
      px(x, y, c, 255, 120 + ripple * 2 + n2 * 18, 240);
    }
  }
}

function drawPlanks(px: PixelWriter): void {
  const basePal: RGB[] = [hex(0xb07f4a), hex(0xbf8d55), hex(0xcd9b61), hex(0xd8a96d)];
  for (let y = 0; y < SIZE; y++) {
    const row = y >> 4;
    const localY = y % 16;
    const offset = (row * 26 + 14) % 64;
    for (let x = 0; x < SIZE; x++) {
      const seamH = localY === 15;
      const hiH = localY === 0;
      const seamV = (x + offset) % 64 === 0;
      const grainWave = Math.sin((x + row * 18) * 0.22 + y * 0.9) * 0.5 + 0.5;
      const fine = hash2D(x >> 2, y >> 1, 809 + row * 19);
      let c = basePal[Math.floor((grainWave * 0.58 + fine * 0.42) * basePal.length) % basePal.length];
      let bump = 132 + (grainWave - 0.5) * 20;
      if (seamH || seamV) {
        c = hex(0x6e4825);
        bump = 56;
      } else if (hiH) {
        c = shade(c, 18);
        bump = 166;
      }
      if ((localY === 5 || localY === 6) && ((x + offset) % 64 === 6 || (x + offset) % 64 === 58)) {
        c = hex(0x5b4632);
        bump = 96;
      }
      px(x, y, c, 255, bump, 204);
    }
  }
}

function drawGlass(px: PixelWriter): void {
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const outer = x < 4 || y < 4 || x >= SIZE - 4 || y >= SIZE - 4;
      const topLeft = x < 4 || y < 4;
      const shine1 = x + y >= 18 && x + y <= 23 && x > 8 && x < 26 && y > 6 && y < 24;
      const shine2 = x + y >= 28 && x + y <= 31 && x > 12 && x < 34 && y > 8 && y < 28;
      if (outer) {
        px(x, y, topLeft ? hex(0xf4fbff) : hex(0xb9d6e2), 232, 198, 22);
      } else if (shine1) {
        px(x, y, hex(0xffffff), 178, 132, 18);
      } else if (shine2) {
        px(x, y, hex(0xffffff), 124, 130, 20);
      } else {
        px(x, y, hex(0xdff6ff), 54, 128, 18);
      }
    }
  }
}

function drawLantern(px: PixelWriter): void {
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const outer = x < 6 || x >= SIZE - 6 || y < 6 || y >= SIZE - 6;
      const bar = x >= 30 && x <= 33;
      const cross = y >= 30 && y <= 33;
      if (outer || bar || cross) {
        const hi = x === 6 || y === 6 || x === 30 || y === 30;
        const c = hi ? hex(0x5a4a3d) : hex(0x3a3029);
        px(x, y, c, 255, 195, 108);
      } else {
        const dx = Math.abs(x - 31.5) / 26;
        const dy = Math.abs(y - 31.5) / 26;
        const glow = Math.max(0, 1 - Math.hypot(dx, dy));
        const c: RGB = [
          255,
          clampByte(190 + glow * 60),
          clampByte(110 + glow * 115),
        ];
        px(x, y, c, 255, 120, 72);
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

function drawWater(px: PixelWriter): void {
  const wPal: RGB[] = [
    hex(0x2f8fb3),
    hex(0x3aa0c4),
    hex(0x46b1d3),
    hex(0x55c0de),
    hex(0x6fd0e8),
  ];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const wave =
        Math.sin((x + y * 0.5) * 0.22) * 0.25 +
        hash2D(x >> 2, y >> 2, 1301) * 0.55 +
        hash2D(x >> 1, y >> 1, 1307) * 0.14;
      const idx = Math.max(0, Math.min(wPal.length - 1, Math.floor(wave * wPal.length)));
      px(x, y, wPal[idx], 255, 118 + Math.round(wave * 24), 48);
    }
  }
  // Caustic light ribbons
  for (let i = 0; i < 10; i++) {
    const y0 = Math.floor(hash2D(i, 1, 1319) * SIZE);
    const x0 = Math.floor(hash2D(i, 2, 1327) * SIZE);
    const len = 8 + Math.floor(hash2D(i, 3, 1361) * 10);
    for (let k = 0; k < len; k++) {
      const wx = (x0 + k) % SIZE;
      const wy = (y0 + (k % 3 === 0 ? 1 : 0)) % SIZE;
      px(wx, wy, hex(0xb6ecf7), 255, 148, 32);
    }
  }
}

export interface AssetHealthStatus {
  totalTextures: number;
  verifiedTextures: number;
  iconCount: number;
  allReady: boolean;
}

export interface AssetBank {
  materials: Record<BlockId | 'furnace_lit', THREE.Material | THREE.Material[]>;
  faceCanvases: Record<
    BlockId | 'furnace_lit',
    [HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement]
  >;
  waterCanvas: HTMLCanvasElement;
  isOpaqueBlock: (id: BlockId) => boolean;
  waterMat: THREE.MeshStandardMaterial;
  flowerGoldMat: THREE.MeshStandardMaterial;
  iconURL: Record<ItemId, string>;
  update: (timeSec: number, lanternBoost?: number) => void;
  getHealthStatus: () => AssetHealthStatus;
  markNeedsUpdate: () => void;
  dispose: () => void;
}

export function createAssetBank(): AssetBank {
  const texSets: Record<string, TexSet> = {
    grass_top: createSurface(101, (px) => drawGrassTop(px), true, 224),
    grass_side: createSurface(102, (px) => drawGrassSide(px), true, 226),
    dirt: createSurface(103, (px) => drawDirt(px), true, 236),
    stone: createSurface(104, (px) => drawStone(px), true, 222),
    log_side: createSurface(105, (px) => drawLogSide(px), true, 228),
    log_top: createSurface(106, (px) => drawLogTop(px), true, 214),
    leaves: createSurface(107, (px) => drawLeaves(px), false, 224),
    coal_ore: createSurface(
      108,
      (px, r) => drawOre(px, r, 17, hex(0x282a2e), hex(0x4b5059), hex(0x16171a), 115),
      true,
      224,
    ),
    iron_ore: createSurface(
      109,
      (px, r) => drawOre(px, r, 23, hex(0xc99470), hex(0xf3d2b4), hex(0x9a6d4b), 88),
      true,
      220,
    ),
    sand: createSurface(110, (px) => drawSand(px), true, 240),
    planks: createSurface(111, (px) => drawPlanks(px), true, 204),
    glass: createSurface(112, (px) => drawGlass(px), false, 20),
    lantern: createSurface(113, (px) => drawLantern(px), true, 76),
    table_top: createSurface(114, (px) => drawTableTop(px), true, 192),
    table_side: createSurface(115, (px) => drawTableSide(px), true, 196),
    furnace_side: createSurface(116, (px) => drawFurnaceSide(px), true, 220),
    furnace_front: createSurface(117, (px) => drawFurnaceFront(px, false), true, 220),
    furnace_front_lit: createSurface(118, (px) => drawFurnaceFront(px, true), true, 195),
    door_front: createSurface(119, (px) => drawDoorFace(px), true, 198),
    door_side: createSurface(120, (px) => drawDoorSide(px), true, 200),
    water: createSurface(121, (px) => drawWater(px), false, 36),
  };

  const std = (key: string, opts?: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => {
    const s = texSets[key];
    return new THREE.MeshStandardMaterial({
      map: s.color,
      bumpMap: s.bump,
      bumpScale: 0.04,
      roughnessMap: s.rough,
      roughness: 1.0,
      metalness: 0.03,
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
    return [ms, ms, mt, mb, mf, ms];
  };

  const lanternMat = std('lantern', {
    emissive: new THREE.Color(0xffb24a),
    emissiveMap: texSets.lantern.color,
    emissiveIntensity: 1.32,
    roughness: 0.3,
    metalness: 0.15,
  });

  const waterMat = new THREE.MeshStandardMaterial({
    map: texSets.water.color,
    color: '#ffffff',
    transparent: true,
    opacity: 0.78,
    roughness: 0.12,
    metalness: 0.1,
    emissive: new THREE.Color('#1d6f8c'),
    emissiveIntensity: 0.18,
    depthWrite: false,
  });

  const flowerGoldMat = new THREE.MeshStandardMaterial({
    color: '#f2c95a',
    emissive: new THREE.Color('#b87c1e'),
    emissiveIntensity: 0.22,
    roughness: 0.65,
    metalness: 0.05,
  });

  const materials: Record<BlockId | 'furnace_lit', THREE.Material | THREE.Material[]> = {
    grass: six('grass_side', 'grass_top', 'dirt'),
    dirt: std('dirt'),
    stone: std('stone', { bumpScale: 0.06, metalness: 0.04 }),
    log: six('log_side', 'log_top', 'log_top'),
    leaves: std('leaves', { bumpScale: 0.045, roughness: 0.88 }),
    coal_ore: std('coal_ore', { bumpScale: 0.06, metalness: 0.12 }),
    iron_ore: std('iron_ore', { bumpScale: 0.06, metalness: 0.28 }),
    sand: std('sand', { bumpScale: 0.03 }),
    planks: std('planks', { bumpScale: 0.04 }),
    glass: std('glass', {
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      roughness: 0.06,
      metalness: 0.1,
      emissive: new THREE.Color('#bfe9ff'),
      emissiveIntensity: 0.08,
      bumpScale: 0.015,
    }),
    lantern: lanternMat,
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

  const update = (timeSec: number, lanternBoost = 1) => {
    const wt = texSets.water.color;
    wt.offset.set((timeSec * 0.018) % 1, (timeSec * 0.032) % 1);
    waterMat.emissiveIntensity = 0.16 + Math.sin(timeSec * 1.6) * 0.04;
    lanternMat.emissiveIntensity =
      (1.3 + Math.sin(timeSec * 7.1) * 0.12 + Math.sin(timeSec * 12.7) * 0.06) * lanternBoost;
  };

  const getHealthStatus = (): AssetHealthStatus => {
    const list = Object.values(texSets);
    let verified = 0;
    for (const s of list) {
      if (
        s.colorCanvas.width > 0 &&
        s.colorCanvas.height > 0 &&
        s.bumpCanvas.width > 0 &&
        s.roughCanvas.width > 0
      ) {
        verified++;
      }
    }
    const iconCount = Object.values(iconURL).filter((u) => u.startsWith('data:image/png;base64,') && u.length > 80).length;
    return {
      totalTextures: list.length,
      verifiedTextures: verified,
      iconCount,
      allReady: verified === list.length && iconCount === ALL_ITEM_IDS.length,
    };
  };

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
    waterMat.dispose();
    flowerGoldMat.dispose();
  };

  // Raw 64x64 face canvases matching Three.js BoxGeometry order: [+X, -X, +Y, -Y, +Z, -Z]
  const same6 = (k: string): [HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement] => {
    const c = texSets[k].colorCanvas;
    return [c, c, c, c, c, c];
  };
  const face6 = (
    side: string,
    top: string,
    bottom: string,
    front?: string,
  ): [HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement] => {
    const s = texSets[side].colorCanvas;
    const t = texSets[top].colorCanvas;
    const b = texSets[bottom].colorCanvas;
    const f = front ? texSets[front].colorCanvas : s;
    return [s, s, t, b, f, s];
  };

  const faceCanvases: Record<
    BlockId | 'furnace_lit',
    [HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement]
  > = {
    grass: face6('grass_side', 'grass_top', 'dirt'),
    dirt: same6('dirt'),
    stone: same6('stone'),
    log: face6('log_side', 'log_top', 'log_top'),
    leaves: same6('leaves'),
    coal_ore: same6('coal_ore'),
    iron_ore: same6('iron_ore'),
    sand: same6('sand'),
    planks: same6('planks'),
    glass: same6('glass'),
    lantern: same6('lantern'),
    table: face6('table_side', 'table_top', 'planks'),
    furnace: face6('furnace_side', 'furnace_side', 'furnace_side', 'furnace_front'),
    furnace_lit: face6('furnace_side', 'furnace_side', 'furnace_side', 'furnace_front_lit'),
    door: [
      texSets.door_side.colorCanvas,
      texSets.door_side.colorCanvas,
      texSets.door_side.colorCanvas,
      texSets.door_side.colorCanvas,
      texSets.door_front.colorCanvas,
      texSets.door_front.colorCanvas,
    ],
  };

  const isOpaqueBlock = (id: BlockId): boolean => id !== 'glass' && id !== 'leaves';

  return {
    materials,
    faceCanvases,
    waterCanvas: texSets.water.colorCanvas,
    isOpaqueBlock,
    waterMat,
    flowerGoldMat,
    iconURL,
    update,
    getHealthStatus,
    markNeedsUpdate,
    dispose,
  };
}

