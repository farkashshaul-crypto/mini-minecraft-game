import type { BlockId, ItemDef, ItemId } from '../types.ts';

export const ITEMS: Record<ItemId, ItemDef> = {
  grass: {
    id: 'grass',
    he: 'דשא',
    block: true,
    snd: 'grass',
    drop: 'dirt',
    chipColor: 0x5ca636,
  },
  dirt: {
    id: 'dirt',
    he: 'עפר',
    block: true,
    snd: 'grass',
    chipColor: 0x8b5a33,
  },
  stone: {
    id: 'stone',
    he: 'אבן',
    block: true,
    snd: 'stone',
    need: 1,
    chipColor: 0x898c90,
  },
  log: {
    id: 'log',
    he: 'גזע אלון',
    block: true,
    snd: 'wood',
    chipColor: 0x734f2d,
  },
  leaves: {
    id: 'leaves',
    he: 'עלים',
    block: true,
    snd: 'grass',
    chipColor: 0x428a2c,
  },
  coal_ore: {
    id: 'coal_ore',
    he: 'עפרת פחם',
    block: true,
    snd: 'stone',
    need: 1,
    drop: 'coal',
    chipColor: 0x35373c,
  },
  iron_ore: {
    id: 'iron_ore',
    he: 'עפרת ברזל',
    block: true,
    snd: 'iron',
    need: 2,
    chipColor: 0xd4a47e,
  },
  sand: {
    id: 'sand',
    he: 'חול',
    block: true,
    snd: 'sand',
    chipColor: 0xe3cf8d,
  },
  planks: {
    id: 'planks',
    he: 'קרשי אלון',
    block: true,
    snd: 'wood',
    chipColor: 0xba8d52,
  },
  glass: {
    id: 'glass',
    he: 'זכוכית',
    block: true,
    snd: 'glass',
    chipColor: 0xdbf4ff,
  },
  lantern: {
    id: 'lantern',
    he: 'פנס',
    block: true,
    snd: 'glass',
    emitsLight: true,
    chipColor: 0xffc055,
  },
  table: {
    id: 'table',
    he: 'שולחן יצירה',
    block: true,
    snd: 'wood',
    directional: true,
    chipColor: 0xa47440,
  },
  furnace: {
    id: 'furnace',
    he: 'תנור',
    block: true,
    snd: 'stone',
    need: 1,
    directional: true,
    chipColor: 0x767a80,
  },
  door: {
    id: 'door',
    he: 'דלת עץ',
    block: true,
    snd: 'wood',
    directional: true,
    chipColor: 0x9b6d3c,
  },
  coal: {
    id: 'coal',
    he: 'פחם',
    block: false,
    snd: 'stone',
    chipColor: 0x26282c,
  },
  stick: {
    id: 'stick',
    he: 'מקל',
    block: false,
    snd: 'wood',
    chipColor: 0x8f6234,
  },
  iron_ingot: {
    id: 'iron_ingot',
    he: 'מטיל ברזל',
    block: false,
    snd: 'iron',
    chipColor: 0xd8dce0,
  },
  wpick: {
    id: 'wpick',
    he: 'מכוש עץ',
    block: false,
    snd: 'wood',
    tier: 1,
    chipColor: 0xba8d52,
  },
  spick: {
    id: 'spick',
    he: 'מכוש אבן',
    block: false,
    snd: 'stone',
    tier: 2,
    chipColor: 0x969aa0,
  },
  ipick: {
    id: 'ipick',
    he: 'מכוש ברזל',
    block: false,
    snd: 'iron',
    tier: 3,
    chipColor: 0xe6eaf0,
  },
};

export const ALL_ITEM_IDS = Object.keys(ITEMS) as ItemId[];
export const BLOCK_IDS = ALL_ITEM_IDS.filter((id) => ITEMS[id].block) as BlockId[];

export function getPickaxeTier(inv: Partial<Record<ItemId, number>>): 0 | 1 | 2 | 3 {
  if ((inv.ipick ?? 0) > 0) return 3;
  if ((inv.spick ?? 0) > 0) return 2;
  if ((inv.wpick ?? 0) > 0) return 1;
  return 0;
}

export function requiredPickaxeName(need: 1 | 2): string {
  return need === 2 ? ITEMS.spick.he : ITEMS.wpick.he;
}
