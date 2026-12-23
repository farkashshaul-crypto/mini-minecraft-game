import type { BlockId, FurnaceState, ItemId, SavedGameState, WorldCell } from '../types.ts';

const STORAGE_KEY = 'mini_minecraft_he_v2';

export function emptyFurnaceState(): FurnaceState {
  return {
    input: null,
    inputCount: 0,
    fuel: null,
    fuelCount: 0,
    output: null,
    outputCount: 0,
    progress: 0,
    active: false,
    activeRecipeId: null,
  };
}

export function saveGameState(state: {
  world: Map<string, WorldCell>;
  inv: Partial<Record<ItemId, number>>;
  selected: ItemId | null;
  unlocked: Set<string>;
  craftedFurnace: boolean;
  muted: boolean;
  furnace: FurnaceState;
}): void {
  try {
    const blocks: Array<[string, BlockId, 0 | 1 | 2 | 3]> = [];
    state.world.forEach((cell, key) => {
      blocks.push([key, cell.type, cell.rot]);
    });
    const payload: SavedGameState = {
      version: 2,
      blocks,
      inv: { ...state.inv },
      selected: state.selected,
      unlocked: Array.from(state.unlocked),
      craftedFurnace: state.craftedFurnace,
      muted: state.muted,
      furnace: { ...state.furnace },
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private browsing errors gracefully
  }
}

export function loadGameState(): SavedGameState | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedGameState>;
    if (parsed.version !== 2 || !Array.isArray(parsed.blocks) || !parsed.inv) {
      return null;
    }
    return {
      version: 2,
      blocks: parsed.blocks,
      inv: parsed.inv,
      selected: parsed.selected ?? null,
      unlocked: Array.isArray(parsed.unlocked) ? parsed.unlocked : [],
      craftedFurnace: Boolean(parsed.craftedFurnace),
      muted: Boolean(parsed.muted),
      furnace: parsed.furnace ? { ...emptyFurnaceState(), ...parsed.furnace } : emptyFurnaceState(),
    };
  } catch {
    return null;
  }
}

export function clearGameState(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
