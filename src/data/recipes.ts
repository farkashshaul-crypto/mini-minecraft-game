import type { ItemId, RecipeDef, SmeltRecipeDef } from '../types.ts';

function buildCost(pat: string[], key: Record<string, ItemId>): Partial<Record<ItemId, number>> {
  const cost: Partial<Record<ItemId, number>> = {};
  for (const row of pat) {
    for (const ch of row) {
      if (ch === ' ') continue;
      const id = key[ch];
      cost[id] = (cost[id] ?? 0) + 1;
    }
  }
  return cost;
}

const RAW_RECIPES: Array<Omit<RecipeDef, 'cost'>> = [
  {
    id: 'planks',
    out: 'planks',
    n: 4,
    tier: 2,
    pat: ['L'],
    key: { L: 'log' },
  },
  {
    id: 'stick',
    out: 'stick',
    n: 4,
    tier: 2,
    pat: ['P', 'P'],
    key: { P: 'planks' },
  },
  {
    id: 'table',
    out: 'table',
    n: 1,
    tier: 2,
    pat: ['PP', 'PP'],
    key: { P: 'planks' },
  },
  {
    id: 'wpick',
    out: 'wpick',
    n: 1,
    tier: 3,
    pat: ['PPP', ' S ', ' S '],
    key: { P: 'planks', S: 'stick' },
  },
  {
    id: 'spick',
    out: 'spick',
    n: 1,
    tier: 3,
    pat: ['CCC', ' S ', ' S '],
    key: { C: 'stone', S: 'stick' },
  },
  {
    id: 'furnace',
    out: 'furnace',
    n: 1,
    tier: 3,
    pat: ['CCC', 'C C', 'CCC'],
    key: { C: 'stone' },
  },
  {
    id: 'lantern',
    out: 'lantern',
    n: 4,
    tier: 2,
    pat: ['K', 'S'],
    key: { K: 'coal', S: 'stick' },
  },
  {
    id: 'ipick',
    out: 'ipick',
    n: 1,
    tier: 3,
    pat: ['III', ' S ', ' S '],
    key: { I: 'iron_ingot', S: 'stick' },
  },
  {
    id: 'door',
    out: 'door',
    n: 1,
    tier: 3,
    pat: ['PP', 'PP', 'PP'],
    key: { P: 'planks' },
  },
];

export const RECIPES: RecipeDef[] = RAW_RECIPES.map((r) => ({
  ...r,
  cost: buildCost(r.pat, r.key),
}));

export const SMELT_RECIPES: SmeltRecipeDef[] = [
  {
    id: 'smelt_iron',
    input: 'iron_ore',
    fuel: 'coal',
    output: 'iron_ingot',
    durationSec: 3.0,
    heName: 'התכת ברזל',
  },
  {
    id: 'smelt_glass',
    input: 'sand',
    fuel: 'coal',
    output: 'glass',
    durationSec: 3.0,
    heName: 'התכת זכוכית',
  },
];

export function findSmeltRecipe(input: ItemId | null, fuel: ItemId | null): SmeltRecipeDef | null {
  if (!input || !fuel) return null;
  return SMELT_RECIPES.find((r) => r.input === input && r.fuel === fuel) ?? null;
}

export function matchCraftingGrid(grid: Array<ItemId | null>): RecipeDef | null {
  let r0 = 3;
  let r1 = -1;
  let c0 = 3;
  let c1 = -1;
  for (let i = 0; i < 9; i++) {
    if (!grid[i]) continue;
    const r = Math.floor(i / 3);
    const c = i % 3;
    if (r < r0) r0 = r;
    if (r > r1) r1 = r;
    if (c < c0) c0 = c;
    if (c > c1) c1 = c;
  }
  if (r1 < 0) return null;

  const rows: Array<Array<ItemId | null>> = [];
  for (let r = r0; r <= r1; r++) {
    const row: Array<ItemId | null> = [];
    for (let c = c0; c <= c1; c++) {
      row.push(grid[r * 3 + c]);
    }
    rows.push(row);
  }

  for (const rc of RECIPES) {
    if (rc.pat.length !== rows.length || rc.pat[0].length !== rows[0].length) continue;
    const test = (mirror: boolean): boolean =>
      rc.pat.every((line, r) => {
        for (let c = 0; c < line.length; c++) {
          const ch = line[c];
          const cell = rows[r][mirror ? line.length - 1 - c : c];
          if (ch === ' ') {
            if (cell !== null) return false;
          } else if (cell !== rc.key[ch]) {
            return false;
          }
        }
        return true;
      });
    if (test(false) || test(true)) return rc;
  }
  return null;
}
