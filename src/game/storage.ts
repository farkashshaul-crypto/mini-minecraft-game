import type { BlockId, FurnaceState, ItemId, SavedGameState, WorldCell } from '../types.ts';

const STORAGE_KEY = 'mini_minecraft_he_v2';

let memoryStore: string | null = null;
let storageMode: 'localStorage' | 'memory' = 'localStorage';

function getSafeLocalStorage(): Storage | null {
  try {
    const ls = window.localStorage;
    // Probe access in case WKWebView/sandboxed iframe throws SecurityError
    void ls.length;
    storageMode = 'localStorage';
    return ls;
  } catch {
    storageMode = 'memory';
    return null;
  }
}

export function getStorageMode(): 'localStorage' | 'memory' {
  return storageMode;
}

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
  const serialized = JSON.stringify(payload);
  memoryStore = serialized;

  try {
    const ls = getSafeLocalStorage();
    if (ls) {
      ls.setItem(STORAGE_KEY, serialized);
    }
  } catch {
    storageMode = 'memory';
  }
}

export function loadGameState(): SavedGameState | null {
  let raw: string | null = null;
  try {
    const ls = getSafeLocalStorage();
    if (ls) {
      raw = ls.getItem(STORAGE_KEY);
    }
  } catch {
    storageMode = 'memory';
  }
  if (raw === null) raw = memoryStore;
  if (!raw) return null;

  try {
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
  memoryStore = null;
  try {
    const ls = getSafeLocalStorage();
    if (ls) {
      ls.removeItem(STORAGE_KEY);
    }
  } catch {
    storageMode = 'memory';
  }
}
