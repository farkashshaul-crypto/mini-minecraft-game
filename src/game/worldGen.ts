import type { BlockId, WorldCell } from '../types.ts';

export const ISLAND_SIZE = 11;
export const ISLAND_HALF = 5;
export const ISLAND_MAX_H = 12;

export function coordKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

export function parseCoordKey(key: string): [number, number, number] {
  const parts = key.split(',');
  return [Number(parts[0]), Number(parts[1]), Number(parts[2])];
}

/**
 * Center the 11x11x12 island vertically around y=-0.4 so at exact Blender zoom 48
 * the entire island, tree crowns, and tapered underside sit cleanly above the bottom bar.
 */
export function toWorldPos(gx: number, gy: number, gz: number): [number, number, number] {
  return [gx, gy - 2.4, gz];
}

export function inBounds(gx: number, gy: number, gz: number): boolean {
  return (
    gx >= -ISLAND_HALF &&
    gx <= ISLAND_HALF &&
    gz >= -ISLAND_HALF &&
    gz <= ISLAND_HALF &&
    gy >= 0 &&
    gy < ISLAND_MAX_H
  );
}

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateStarterIsland(): Map<string, WorldCell> {
  const world = new Map<string, WorldCell>();
  const r = mulberry32(20261223);

  const set = (x: number, y: number, z: number, type: BlockId, rot: 0 | 1 | 2 | 3 = 0) => {
    if (inBounds(x, y, z)) world.set(coordKey(x, y, z), { type, rot });
  };

  // Core 11x11 layered foundation (gy 0..3)
  for (let x = -ISLAND_HALF; x <= ISLAND_HALF; x++) {
    for (let z = -ISLAND_HALF; z <= ISLAND_HALF; z++) {
      const sandyCorner = x >= 2 && z <= -2 && x + -z >= 5;
      for (let y = 0; y <= 3; y++) {
        let type: BlockId;
        if (y === 3) {
          type = sandyCorner ? 'sand' : 'grass';
        } else if (y === 2) {
          type = sandyCorner ? 'sand' : 'dirt';
        } else {
          type = 'stone';
          const v = r();
          if (v < 0.14) type = 'coal_ore';
          else if (v < 0.21) type = 'iron_ore';
        }
        set(x, y, z, type);
      }
    }
  }

  // Exposed ore veins along the front cliff edges for visual richness
  set(-2, 1, 5, 'coal_ore');
  set(-1, 0, 5, 'iron_ore');
  set(2, 1, 5, 'coal_ore');
  set(5, 1, 2, 'iron_ore');
  set(5, 0, 3, 'coal_ore');
  set(5, 1, -1, 'coal_ore');
  set(0, 1, 5, 'stone');

  // Stepped rocky hill in back-left quadrant (visible & directly tappable from [20,19,20])
  const hill: Array<[number, number, number, BlockId]> = [
    [-5, 4, -5, 'stone'],
    [-4, 4, -5, 'stone'],
    [-3, 4, -5, 'coal_ore'],
    [-2, 4, -5, 'stone'],
    [-5, 4, -4, 'stone'],
    [-4, 4, -4, 'coal_ore'],
    [-3, 4, -4, 'stone'],
    [-2, 4, -4, 'iron_ore'],
    [-5, 4, -3, 'coal_ore'],
    [-4, 4, -3, 'stone'],
    [-3, 4, -3, 'stone'],
    [-2, 4, -3, 'stone'],
    [-5, 4, -2, 'stone'],
    [-4, 4, -2, 'stone'],
    [-3, 4, -2, 'coal_ore'],
    // Second tier of rocky hill
    [-5, 5, -5, 'stone'],
    [-4, 5, -5, 'iron_ore'],
    [-3, 5, -5, 'stone'],
    [-5, 5, -4, 'coal_ore'],
    [-4, 5, -4, 'stone'],
    [-3, 5, -4, 'iron_ore'],
    [-5, 5, -3, 'stone'],
    [-4, 5, -3, 'stone'],
    // Peak cap
    [-4, 6, -4, 'stone'],
    [-3, 6, -4, 'coal_ore'],
    [-4, 6, -5, 'iron_ore'],
  ];
  for (const [x, y, z, t] of hill) set(x, y, z, t);

  // Subtle grassy meadow mound near the hill base
  set(-1, 4, -3, 'grass');
  set(-2, 4, -2, 'grass');
  set(-3, 4, -1, 'grass');

  // Grand Oak Tree at (2, 4..7, -1) — front trunk unobstructed from [20,19,20]
  const tx = 2;
  const tz = -1;
  for (let y = 4; y <= 7; y++) set(tx, y, tz, 'log');
  for (let dx = -2; dx <= 2; dx++) {
    for (let dz = -2; dz <= 2; dz++) {
      for (let y = 7; y <= 9; y++) {
        const manhattan = Math.abs(dx) + Math.abs(dz);
        const isCorner = Math.abs(dx) === 2 && Math.abs(dz) === 2;
        if (y === 7 && !isCorner && !(dx === 0 && dz === 0)) {
          // Leave bottom-front corner open for clear view of the trunk
          if (dx === 1 && dz === 1) continue;
          if (dx === 2 && dz === 1) continue;
          if (dx === 1 && dz === 2) continue;
          set(tx + dx, y, tz + dz, 'leaves');
        } else if (y === 8 && manhattan <= 2) {
          set(tx + dx, y, tz + dz, 'leaves');
        } else if (y === 9 && manhattan <= 1) {
          set(tx + dx, y, tz + dz, 'leaves');
        }
      }
    }
  }
  set(tx, 10, tz, 'leaves');

  // Young Oak Tree at (-3, 4..6, 3) — dappled asymmetric crown
  const bx = -3;
  const bz = 3;
  for (let y = 4; y <= 6; y++) set(bx, y, bz, 'log');
  const smallCrown: Array<[number, number, number]> = [
    [-4, 6, 3], [-3, 6, 2], [-4, 6, 2], [-2, 6, 3], [-3, 6, 4], [-2, 6, 2],
    [-4, 7, 3], [-3, 7, 3], [-2, 7, 3], [-3, 7, 2], [-3, 7, 4],
    [-3, 8, 3],
  ];
  // Note: (-2, 6, 4) intentionally omitted so trunk at (-3,4..5,3) is super easy to tap
  for (const [x, y, z] of smallCrown) set(x, y, z, 'leaves');

  // Convenient stacked oak logs in the sunny clearing for effortless first-tap wood harvesting
  set(0, 4, 2, 'log');
  set(0, 5, 2, 'log');
  set(-1, 4, 3, 'log');

  // Starter architectural vignette: oak planks deck, crisp glass window, warm glowing lantern
  set(3, 4, -2, 'planks');
  set(4, 4, -1, 'planks');
  set(4, 4, -2, 'glass');
  set(1, 4, 1, 'lantern');

  // Extra sandy patch detail near beach corner
  set(4, 4, -4, 'sand');
  set(3, 4, -4, 'sand');

  return world;
}

export interface UnderCluster {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  kind: 'dirt' | 'stone';
}

/**
 * Generates an organic voxel-stepped underside tapering below gy=0 (wy=-2.5) down to wy=-5.2.
 */
export function generateUndersideClusters(): UnderCluster[] {
  const r = mulberry32(991122);
  const clusters: UnderCluster[] = [];
  // Tier 1 directly under stone layer (wy ~ -3.2)
  for (let x = -4; x <= 4; x += 2) {
    for (let z = -4; z <= 4; z += 2) {
      if (Math.abs(x) + Math.abs(z) > 6) continue;
      clusters.push({
        x: x + (r() - 0.5) * 0.35,
        y: -3.2 - r() * 0.2,
        z: z + (r() - 0.5) * 0.35,
        sx: 1.85 + r() * 0.4,
        sy: 0.95 + r() * 0.25,
        sz: 1.85 + r() * 0.4,
        kind: r() > 0.35 ? 'stone' : 'dirt',
      });
    }
  }
  // Tier 2 mid taper (wy ~ -3.9)
  for (let x = -2; x <= 2; x += 2) {
    for (let z = -2; z <= 2; z += 2) {
      if (Math.abs(x) === 2 && Math.abs(z) === 2 && r() > 0.45) continue;
      clusters.push({
        x: x + (r() - 0.5) * 0.3,
        y: -3.9 - r() * 0.18,
        z: z + (r() - 0.5) * 0.3,
        sx: 1.5 + r() * 0.3,
        sy: 0.85 + r() * 0.22,
        sz: 1.5 + r() * 0.3,
        kind: r() > 0.25 ? 'stone' : 'dirt',
      });
    }
  }
  // Tier 3 central deep anchor root (wy ~ -4.5)
  clusters.push({ x: 0, y: -4.45, z: 0, sx: 1.65, sy: 0.78, sz: 1.65, kind: 'stone' });
  clusters.push({ x: 0.35, y: -4.75, z: -0.25, sx: 0.85, sy: 0.55, sz: 0.85, kind: 'stone' });
  return clusters;
}

export interface DecorBox {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
}

/** Decorative animated spring pool + waterfall streaming down the sandy cliff edge (+X side) */
export const WATER_CASCADE_SEGMENTS: readonly DecorBox[] = [
  { x: 4.5, y: 1.05, z: -3.0, sx: 1.85, sy: 0.14, sz: 1.02 },
  { x: 5.56, y: 0.05, z: -3.0, sx: 0.24, sy: 2.1, sz: 0.84 },
  { x: 5.62, y: -1.65, z: -3.0, sx: 0.2, sy: 1.6, sz: 0.66 },
  { x: 5.66, y: -2.95, z: -3.0, sx: 0.16, sy: 1.25, sz: 0.48 },
];

/** Golden meadow wildflowers resting on gy=3 grass tiles (auto-hidden if tile is mined or covered) */
export const FLOWER_SPOTS: ReadonlyArray<[number, number, number]> = [
  [-2, 3, 1],
  [-1, 3, 0],
  [2, 3, 3],
];

