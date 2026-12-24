export type BlockId =
  | 'grass'
  | 'dirt'
  | 'stone'
  | 'log'
  | 'leaves'
  | 'coal_ore'
  | 'iron_ore'
  | 'sand'
  | 'planks'
  | 'glass'
  | 'lantern'
  | 'table'
  | 'furnace'
  | 'door';

export type NonBlockItemId =
  | 'coal'
  | 'stick'
  | 'iron_ingot'
  | 'wpick'
  | 'spick'
  | 'ipick';

export type ItemId = BlockId | NonBlockItemId;

export type SoundKind =
  | 'wood'
  | 'stone'
  | 'grass'
  | 'sand'
  | 'glass'
  | 'iron'
  | 'furnace'
  | 'craft'
  | 'unlock'
  | 'place'
  | 'click'
  | 'deny';

export type AtmosphereTheme = 'morning' | 'workshop' | 'obsidian';

export type GameMode = 'mine' | 'place';

export interface ItemDef {
  id: ItemId;
  he: string;
  block: boolean;
  snd: SoundKind;
  need?: 1 | 2;
  drop?: ItemId;
  emitsLight?: boolean;
  chipColor: number;
  directional?: boolean;
  tier?: 1 | 2 | 3;
}

export interface RecipeDef {
  id: string;
  out: ItemId;
  n: number;
  tier: 2 | 3;
  pat: string[];
  key: Record<string, ItemId>;
  cost: Partial<Record<ItemId, number>>;
}

export interface SmeltRecipeDef {
  id: string;
  input: ItemId;
  fuel: ItemId;
  output: ItemId;
  durationSec: number;
  heName: string;
}

export interface WorldCoord {
  x: number;
  y: number;
  z: number;
}

export interface WorldCell {
  type: BlockId;
  /** Y rotation quarter-turns: 0, 1, 2, 3 -> 0, 90, 180, 270 deg */
  rot: 0 | 1 | 2 | 3;
}

export interface FurnaceState {
  input: ItemId | null;
  inputCount: number;
  fuel: ItemId | null;
  fuelCount: number;
  output: ItemId | null;
  outputCount: number;
  progress: number;
  active: boolean;
  activeRecipeId: string | null;
}

export interface SavedGameState {
  version: 2;
  blocks: Array<[string, BlockId, 0 | 1 | 2 | 3]>;
  inv: Partial<Record<ItemId, number>>;
  selected: ItemId | null;
  unlocked: string[];
  craftedFurnace: boolean;
  muted: boolean;
  furnace: FurnaceState;
}
