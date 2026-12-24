import type { ItemId, RecipeDef } from '../types.ts';
import { ITEMS } from '../data/items.ts';
import { RECIPES, matchCraftingGrid } from '../data/recipes.ts';

const CELLS_2X2 = [0, 1, 3, 4] as const;
const CELLS_3X3 = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

export interface CraftingCallbacks {
  getInv: () => Partial<Record<ItemId, number>>;
  setInvDelta: (id: ItemId, delta: number) => void;
  hasPlacedTable: () => boolean;
  onPickupPlacedTable: () => void;
  onCrafted: (item: ItemId, amount: number, recipeId: string) => void;
  onSound: (kind: 'click' | 'craft' | 'deny') => void;
  onToast: (msg: string, tone?: 'info' | 'unlock' | 'warn') => void;
  onVisibilityChange: (open: boolean) => void;
}

export interface CraftingController {
  readonly grid: Array<ItemId | null>;
  isOpen: () => boolean;
  open: () => void;
  close: () => void;
  toggle: () => void;
  render: () => void;
  clearGridToInv: () => void;
  canCraftRecipe: (r: RecipeDef, includeGrid?: boolean) => boolean;
}

export function createCraftingUI(
  iconURL: Record<ItemId, string>,
  cb: CraftingCallbacks,
): CraftingController {
  const wrap = document.getElementById('craft-modal') as HTMLDivElement;
  const titleEl = document.getElementById('craft-title') as HTMLHeadingElement;
  const bannerEl = document.getElementById('craft-tier-banner') as HTMLDivElement;
  const gridEl = document.getElementById('grid') as HTMLDivElement;
  const outBtn = document.getElementById('out') as HTMLButtonElement;
  const outName = document.getElementById('out-name') as HTMLDivElement;
  const invEl = document.getElementById('craft-inv') as HTMLDivElement;
  const bookEl = document.getElementById('book-list') as HTMLDivElement;
  const btnClear = document.getElementById('btn-craft-clear') as HTMLButtonElement;
  const btnClose = document.getElementById('btn-craft-close') as HTMLButtonElement;
  const btnPickup = document.getElementById('btn-table-pickup') as HTMLButtonElement;

  const grid: Array<ItemId | null> = new Array(9).fill(null);
  let hand: ItemId | null = null;
  let animatePattern = false;

  const totalAvail = (id: ItemId, includeGrid: boolean): number => {
    const inInv = cb.getInv()[id] ?? 0;
    if (!includeGrid) return inInv;
    let inGrid = 0;
    for (const g of grid) if (g === id) inGrid++;
    return inInv + inGrid;
  };

  const canCraftRecipe = (r: RecipeDef, includeGrid = true): boolean => {
    for (const [id, need] of Object.entries(r.cost)) {
      if (totalAvail(id as ItemId, includeGrid) < (need ?? 0)) return false;
    }
    return true;
  };

  const returnDisallowedCells = (isTableMode: boolean) => {
    if (isTableMode) return;
    for (let i = 0; i < 9; i++) {
      if (CELLS_2X2.includes(i as (typeof CELLS_2X2)[number])) continue;
      if (grid[i]) {
        const g = grid[i]!;
        grid[i] = null;
        cb.setInvDelta(g, 1);
      }
    }
  };

  const clearGridToInv = () => {
    let returned = false;
    for (let i = 0; i < 9; i++) {
      const g = grid[i];
      if (g) {
        cb.setInvDelta(g, 1);
        grid[i] = null;
        returned = true;
      }
    }
    if (returned) render();
  };

  const fillRecipe = (r: RecipeDef) => {
    const isTableMode = cb.hasPlacedTable();
    if (r.tier === 3 && !isTableMode) {
      cb.onSound('deny');
      cb.onToast(`כדי להכין ${ITEMS[r.out].he} — צרו שולחן יצירה והניחו אותו באי`, 'warn');
      return;
    }
    clearGridToInv();
    const h = r.pat.length;
    const w = r.pat[0].length;
    const ro = isTableMode ? (h === 3 ? 0 : h === 1 ? 1 : 0) : 0;
    const co = isTableMode ? (w === 3 ? 0 : w === 1 ? 1 : 0) : 0;
    for (let row = 0; row < h; row++) {
      const line = r.pat[row];
      for (let col = 0; col < line.length; col++) {
        const ch = line[col];
        if (ch === ' ') continue;
        const id = r.key[ch];
        const idx = (row + ro) * 3 + (col + co);
        if ((cb.getInv()[id] ?? 0) > 0) {
          grid[idx] = id;
          cb.setInvDelta(id, -1);
        }
      }
    }
    animatePattern = true;
    cb.onSound('click');
    render();
    animatePattern = false;
  };

  const missingText = (r: RecipeDef): string => {
    const parts: string[] = [];
    for (const [id, need] of Object.entries(r.cost)) {
      const have = totalAvail(id as ItemId, true);
      const diff = (need ?? 0) - have;
      if (diff > 0) {
        parts.push(`${diff} ${ITEMS[id as ItemId].he}`);
      }
    }
    return parts.length ? `חסר: ${parts.join(' · ')}` : '';
  };

  const render = () => {
    if (wrap.hidden) return;
    const isTableMode = cb.hasPlacedTable();
    returnDisallowedCells(isTableMode);

    const inv = cb.getInv();
    if (hand && (inv[hand] ?? 0) <= 0) hand = null;

    titleEl.textContent = isTableMode ? 'שולחן יצירה' : 'יצירה אישית (2×2)';
    bannerEl.hidden = isTableMode;
    btnPickup.hidden = !isTableMode;

    // 2×2 personal crafting grid vs authentic 3×3 placed table
    gridEl.classList.toggle('grid-2x2', !isTableMode);
    gridEl.innerHTML = '';
    const activeCells = isTableMode ? CELLS_3X3 : CELLS_2X2;
    for (let pos = 0; pos < activeCells.length; pos++) {
      const i = activeCells[pos];
      const item = grid[i];
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'cell';
      cell.dataset.i = String(i);
      cell.setAttribute('aria-label', item ? ITEMS[item].he : 'תא ריק');
      if (item) {
        cell.innerHTML = `<img alt="" src="${iconURL[item]}">`;
        if (animatePattern) {
          cell.classList.add('pop');
          cell.style.animationDelay = `${(i % 3 + Math.floor(i / 3)) * 45}ms`;
        }
      }
      gridEl.appendChild(cell);
    }

    // Output slot
    const rawMatch = matchCraftingGrid(grid);
    const match = rawMatch && (rawMatch.tier === 2 || isTableMode) ? rawMatch : null;
    if (match) {
      outBtn.classList.add('ready');
      outBtn.innerHTML = `<img alt="" src="${iconURL[match.out]}"><span class="cnt">${match.n}</span>`;
      outBtn.setAttribute('aria-label', `יצירת ${ITEMS[match.out].he}`);
      outName.innerHTML = `${ITEMS[match.out].he} <span dir="ltr">×${match.n}</span>`;
    } else {
      outBtn.classList.remove('ready');
      outBtn.innerHTML = '';
      outBtn.setAttribute('aria-label', 'אין תוצר');
      outName.textContent = isTableMode ? 'סדרו חומרים ברשת 3×3' : 'סדרו חומרים ברשת 2×2';
    }

    // Player inventory inside crafting panel
    invEl.innerHTML = '';
    const keys = (Object.keys(inv) as ItemId[]).filter((k) => (inv[k] ?? 0) > 0);
    if (!keys.length) {
      const muted = document.createElement('span');
      muted.className = 'muted-note';
      muted.textContent = 'אין חומרים זמינים בתרמיל';
      invEl.appendChild(muted);
    } else {
      for (const id of keys) {
        const count = inv[id] ?? 0;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `slot${hand === id ? ' sel' : ''}`;
        btn.dataset.item = id;
        btn.title = ITEMS[id].he;
        btn.setAttribute('aria-label', `${ITEMS[id].he} ${count}`);
        btn.innerHTML = `<img alt="" src="${iconURL[id]}"><span class="cnt">${count}</span>`;
        invEl.appendChild(btn);
      }
    }

    // Smart Green Recipe Book with authentic 2×2 -> 3×3 table gating
    bookEl.innerHTML = '';
    const readyList = RECIPES.filter((r) => (r.tier === 2 || isTableMode) && canCraftRecipe(r, true));
    const missingList = RECIPES.filter((r) => (r.tier === 2 || isTableMode) && !canCraftRecipe(r, true));
    const tierLockedList = !isTableMode ? RECIPES.filter((r) => r.tier === 3) : [];

    if (!readyList.length) {
      const hint = document.createElement('div');
      hint.className = 'book-empty';
      hint.textContent = isTableMode
        ? 'חצבו גזע אלון או אבן כדי לפתוח מתכונים'
        : 'חצבו גזע אלון ליצירת קרשים ושולחן יצירה';
      bookEl.appendChild(hint);
    }

    for (const r of readyList) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'recipe ready';
      b.dataset.r = r.id;
      const yieldStr = r.n > 1 ? ` <span dir="ltr">×${r.n}</span>` : '';
      b.innerHTML = `<img alt="" src="${iconURL[r.out]}"><span class="r-text"><span class="r-title">${ITEMS[r.out].he}${yieldStr}</span></span>`;
      bookEl.appendChild(b);
    }

    for (const r of missingList) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'recipe locked';
      b.disabled = true;
      b.dataset.r = r.id;
      b.innerHTML = `<img alt="" src="${iconURL[r.out]}"><span class="r-text"><span class="r-title">${ITEMS[r.out].he}</span><span class="r-miss">${missingText(r)}</span></span>`;
      bookEl.appendChild(b);
    }

    for (const r of tierLockedList) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'recipe locked tier-locked';
      b.dataset.r = r.id;
      b.dataset.tierLock = '1';
      b.setAttribute('aria-disabled', 'true');
      b.innerHTML = `<img alt="" src="${iconURL[r.out]}"><span class="r-text"><span class="r-title">${ITEMS[r.out].he}</span><span class="r-miss">נדרש להניח שולחן יצירה באי 🔒</span></span>`;
      bookEl.appendChild(b);
    }
  };

  const open = () => {
    wrap.hidden = false;
    hand = null;
    cb.onVisibilityChange(true);
    cb.onSound('click');
    render();
  };

  const close = () => {
    if (wrap.hidden) return;
    clearGridToInv();
    wrap.hidden = true;
    hand = null;
    cb.onVisibilityChange(false);
    cb.onSound('click');
  };

  const toggle = () => (wrap.hidden ? open() : close());

  gridEl.addEventListener('click', (e) => {
    const cell = (e.target as HTMLElement).closest<HTMLButtonElement>('.cell');
    if (!cell) return;
    const idx = Number(cell.dataset.i);
    if (grid[idx]) {
      cb.setInvDelta(grid[idx]!, 1);
      grid[idx] = null;
      cb.onSound('click');
      render();
      return;
    }
    if (hand && (cb.getInv()[hand] ?? 0) > 0) {
      grid[idx] = hand;
      cb.setInvDelta(hand, -1);
      if ((cb.getInv()[hand] ?? 0) <= 0) hand = null;
      cb.onSound('click');
      render();
    } else {
      cb.onSound('deny');
      cb.onToast('בחרו חומר מהתרמיל ואז הקישו על תא ברשת', 'warn');
    }
  });

  invEl.addEventListener('click', (e) => {
    const slot = (e.target as HTMLElement).closest<HTMLButtonElement>('.slot');
    if (!slot || !slot.dataset.item) return;
    const id = slot.dataset.item as ItemId;
    hand = hand === id ? null : id;
    cb.onSound('click');
    render();
  });

  bookEl.addEventListener('click', (e) => {
    const tierBtn = (e.target as HTMLElement).closest<HTMLButtonElement>('.recipe[data-tier-lock]');
    if (tierBtn && tierBtn.dataset.r) {
      const recipe = RECIPES.find((r) => r.id === tierBtn.dataset.r);
      if (recipe) {
        cb.onSound('deny');
        cb.onToast(`כדי להכין ${ITEMS[recipe.out].he} — צרו שולחן יצירה מ-4 קרשים והניחו אותו באי`, 'warn');
      }
      return;
    }
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.recipe.ready');
    if (!btn || !btn.dataset.r) return;
    const recipe = RECIPES.find((r) => r.id === btn.dataset.r);
    if (!recipe) return;
    fillRecipe(recipe);
  });

  outBtn.addEventListener('click', () => {
    const isTableMode = cb.hasPlacedTable();
    const match = matchCraftingGrid(grid);
    if (!match || (match.tier === 3 && !isTableMode)) {
      cb.onSound('deny');
      return;
    }
    grid.fill(null);
    cb.onSound('craft');
    cb.onCrafted(match.out, match.n, match.id);
    if (match.id !== 'table' && match.id !== 'furnace') {
      cb.onToast(`✨ נוצר: ${ITEMS[match.out].he} ×${match.n}`, 'info');
    }
    render();
  });

  btnClear.addEventListener('click', () => {
    clearGridToInv();
    cb.onSound('click');
  });

  btnClose.addEventListener('click', close);

  btnPickup.addEventListener('click', () => {
    cb.onPickupPlacedTable();
    render();
  });

  return {
    grid,
    isOpen: () => !wrap.hidden,
    open,
    close,
    toggle,
    render,
    clearGridToInv,
    canCraftRecipe,
  };
}
