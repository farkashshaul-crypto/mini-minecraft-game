import type { FurnaceState, ItemId } from '../types.ts';
import { ITEMS } from '../data/items.ts';
import { SMELT_RECIPES, findSmeltRecipe } from '../data/recipes.ts';
import { SVG_ICONS } from './hud.ts';

export interface FurnaceCallbacks {
  getState: () => FurnaceState;
  getInv: () => Partial<Record<ItemId, number>>;
  setInvDelta: (id: ItemId, delta: number) => void;
  hasPlacedFurnace: () => boolean;
  onPickupPlacedFurnace: () => void;
  onStateChanged: () => void;
  onSound: (kind: 'click' | 'craft' | 'deny' | 'furnace') => void;
  onToast: (msg: string, tone?: 'info' | 'unlock' | 'warn') => void;
  onVisibilityChange: (open: boolean) => void;
}

export interface FurnaceController {
  isOpen: () => boolean;
  open: () => void;
  close: () => void;
  render: () => void;
  tick: (dt: number) => boolean; // returns true if lit/active state changed
}

const SMELTABLE_INPUTS = new Set<ItemId>(['iron_ore', 'sand']);

export function createFurnaceUI(
  iconURL: Record<ItemId, string>,
  cb: FurnaceCallbacks,
): FurnaceController {
  const wrap = document.getElementById('furnace-modal') as HTMLDivElement;
  const slotIn = document.getElementById('f-in') as HTMLButtonElement;
  const slotFuel = document.getElementById('f-fuel') as HTMLButtonElement;
  const slotOut = document.getElementById('f-out') as HTMLButtonElement;
  const flameEl = document.getElementById('f-flame') as HTMLDivElement;
  const barFill = document.getElementById('f-bar') as HTMLDivElement;
  const statusEl = document.getElementById('f-status') as HTMLDivElement;
  const quickIron = document.getElementById('f-quick-iron') as HTMLButtonElement;
  const quickGlass = document.getElementById('f-quick-glass') as HTMLButtonElement;
  const invEl = document.getElementById('furnace-inv') as HTMLDivElement;
  const btnClose = document.getElementById('btn-furnace-close') as HTMLButtonElement;
  const btnPickup = document.getElementById('btn-furnace-pickup') as HTMLButtonElement;

  flameEl.innerHTML = SVG_ICONS.flame;

  const setSlotUI = (btn: HTMLButtonElement, item: ItemId | null, count: number, emptyHint: string) => {
    if (item && count > 0) {
      btn.innerHTML = `<img alt="" src="${iconURL[item]}"><span class="cnt">${count}</span>`;
      btn.classList.add('has-item');
      btn.setAttribute('aria-label', `${ITEMS[item].he} ${count}`);
    } else {
      btn.innerHTML = `<span class="slot-hint">${emptyHint}</span>`;
      btn.classList.remove('has-item');
      btn.setAttribute('aria-label', emptyHint);
    }
  };

  const render = () => {
    if (wrap.hidden) return;
    const st = cb.getState();
    const inv = cb.getInv();
    btnPickup.hidden = !cb.hasPlacedFurnace();

    setSlotUI(slotIn, st.input, st.inputCount, 'חומר');
    setSlotUI(slotFuel, st.fuel, st.fuelCount, 'פחם');
    setSlotUI(slotOut, st.output, st.outputCount, 'תוצר');
    slotOut.classList.toggle('ready', st.output !== null && st.outputCount > 0);
    flameEl.classList.toggle('lit', st.active);
    barFill.style.width = `${Math.round(Math.max(0, Math.min(1, st.progress)) * 100)}%`;

    if (st.active && st.activeRecipeId) {
      const rec = SMELT_RECIPES.find((r) => r.id === st.activeRecipeId);
      const pct = Math.round(st.progress * 100);
      statusEl.textContent = rec ? `מתיך ${ITEMS[rec.output].he}… ${pct}%` : `מתיך… ${pct}%`;
    } else if (st.output && st.outputCount > 0) {
      statusEl.textContent = `מוכן לאיסוף: ${ITEMS[st.output].he} ×${st.outputCount}`;
    } else {
      statusEl.textContent = 'הכניסו עפרת ברזל או חול יחד עם פחם להתכה';
    }

    const canQuickIron =
      ((inv.iron_ore ?? 0) > 0 || (st.input === 'iron_ore' && st.inputCount > 0)) &&
      ((inv.coal ?? 0) > 0 || (st.fuel === 'coal' && st.fuelCount > 0));
    const canQuickGlass =
      ((inv.sand ?? 0) > 0 || (st.input === 'sand' && st.inputCount > 0)) &&
      ((inv.coal ?? 0) > 0 || (st.fuel === 'coal' && st.fuelCount > 0));
    quickIron.disabled = !canQuickIron;
    quickGlass.disabled = !canQuickGlass;

    // Show smeltable ingredients & coal from player inventory
    invEl.innerHTML = '';
    const relevant: ItemId[] = ['iron_ore', 'sand', 'coal'];
    let any = false;
    for (const id of relevant) {
      const c = inv[id] ?? 0;
      if (c <= 0) continue;
      any = true;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'slot';
      b.dataset.item = id;
      b.title = ITEMS[id].he;
      b.setAttribute('aria-label', `${ITEMS[id].he} ${c}`);
      b.innerHTML = `<img alt="" src="${iconURL[id]}"><span class="cnt">${c}</span>`;
      invEl.appendChild(b);
    }
    if (!any) {
      const note = document.createElement('span');
      note.className = 'muted-note';
      note.textContent = 'חצבו עפרת ברזל, חול ופחם כדי להתיך';
      invEl.appendChild(note);
    }
  };

  const loadQuick = (inputId: 'iron_ore' | 'sand') => {
    const st = cb.getState();
    const inv = cb.getInv();

    // Return conflicting input if needed
    if (st.input && st.input !== inputId && st.inputCount > 0) {
      cb.setInvDelta(st.input, st.inputCount);
      st.input = null;
      st.inputCount = 0;
      st.progress = 0;
      st.active = false;
      st.activeRecipeId = null;
    }

    let moved = false;
    if ((inv[inputId] ?? 0) > 0) {
      st.input = inputId;
      st.inputCount += 1;
      cb.setInvDelta(inputId, -1);
      moved = true;
    }
    if ((inv.coal ?? 0) > 0) {
      st.fuel = 'coal';
      st.fuelCount += 1;
      cb.setInvDelta('coal', -1);
      moved = true;
    }
    if (!moved && !(st.input === inputId && st.inputCount > 0 && st.fuel === 'coal' && st.fuelCount > 0)) {
      cb.onSound('deny');
      cb.onToast(`חסר ${ITEMS[inputId].he} או פחם בתרמיל`, 'warn');
      return;
    }
    cb.onSound('furnace');
    cb.onStateChanged();
    render();
  };

  const open = () => {
    wrap.hidden = false;
    cb.onVisibilityChange(true);
    cb.onSound('click');
    render();
  };

  const close = () => {
    if (wrap.hidden) return;
    wrap.hidden = true;
    cb.onVisibilityChange(false);
    cb.onSound('click');
  };

  // Returns true if lit state changed (so 3D furnace blocks rebuild)
  const tick = (dt: number): boolean => {
    const st = cb.getState();
    const wasActive = st.active;
    const rec = findSmeltRecipe(st.input, st.fuel);

    const canAcceptOutput =
      rec !== null &&
      st.inputCount > 0 &&
      st.fuelCount > 0 &&
      (st.output === null || st.outputCount === 0 || st.output === rec.output);

    if (!canAcceptOutput || !rec) {
      st.active = false;
      st.activeRecipeId = null;
      st.progress = 0;
      if (!wrap.hidden && wasActive) render();
      return wasActive !== st.active;
    }

    st.active = true;
    st.activeRecipeId = rec.id;
    st.progress += dt / rec.durationSec;

    if (st.progress >= 1) {
      st.progress = 0;
      st.inputCount -= 1;
      if (st.inputCount <= 0) {
        st.inputCount = 0;
        st.input = null;
      }
      st.fuelCount -= 1;
      if (st.fuelCount <= 0) {
        st.fuelCount = 0;
        st.fuel = null;
      }
      st.output = rec.output;
      st.outputCount += 1;
      st.active = false;
      st.activeRecipeId = null;

      cb.onSound('craft');
      cb.onToast(`🔥 התכה הושלמה: ${ITEMS[rec.output].he}`, 'info');
      cb.onStateChanged();
      if (!wrap.hidden) render();
      return true;
    }

    if (!wrap.hidden) {
      barFill.style.width = `${Math.round(st.progress * 100)}%`;
      statusEl.textContent = `מתיך ${ITEMS[rec.output].he}… ${Math.round(st.progress * 100)}%`;
      flameEl.classList.add('lit');
    }

    return wasActive !== st.active;
  };

  // Click bindings
  quickIron.addEventListener('click', () => loadQuick('iron_ore'));
  quickGlass.addEventListener('click', () => loadQuick('sand'));

  invEl.addEventListener('click', (e) => {
    const slot = (e.target as HTMLElement).closest<HTMLButtonElement>('.slot');
    if (!slot || !slot.dataset.item) return;
    const id = slot.dataset.item as ItemId;
    const st = cb.getState();
    if ((cb.getInv()[id] ?? 0) <= 0) return;

    if (id === 'coal') {
      st.fuel = 'coal';
      st.fuelCount += 1;
      cb.setInvDelta('coal', -1);
      cb.onSound('click');
    } else if (SMELTABLE_INPUTS.has(id)) {
      if (st.input && st.input !== id && st.inputCount > 0) {
        cb.setInvDelta(st.input, st.inputCount);
        st.inputCount = 0;
        st.progress = 0;
      }
      st.input = id;
      st.inputCount += 1;
      cb.setInvDelta(id, -1);
      cb.onSound('click');
    }
    cb.onStateChanged();
    render();
  });

  slotIn.addEventListener('click', () => {
    const st = cb.getState();
    if (!st.input || st.inputCount <= 0) return;
    cb.setInvDelta(st.input, 1);
    st.inputCount -= 1;
    if (st.inputCount <= 0) {
      st.input = null;
      st.inputCount = 0;
      st.progress = 0;
      st.active = false;
      st.activeRecipeId = null;
    }
    cb.onSound('click');
    cb.onStateChanged();
    render();
  });

  slotFuel.addEventListener('click', () => {
    const st = cb.getState();
    if (!st.fuel || st.fuelCount <= 0) return;
    cb.setInvDelta(st.fuel, 1);
    st.fuelCount -= 1;
    if (st.fuelCount <= 0) {
      st.fuel = null;
      st.fuelCount = 0;
      st.progress = 0;
      st.active = false;
      st.activeRecipeId = null;
    }
    cb.onSound('click');
    cb.onStateChanged();
    render();
  });

  slotOut.addEventListener('click', () => {
    const st = cb.getState();
    if (!st.output || st.outputCount <= 0) {
      cb.onSound('deny');
      return;
    }
    const item = st.output;
    const count = st.outputCount;
    st.output = null;
    st.outputCount = 0;
    cb.setInvDelta(item, count);
    cb.onSound('craft');
    cb.onToast(`✨ נאסף: ${ITEMS[item].he} ×${count}`, 'info');
    cb.onStateChanged();
    render();
  });

  btnClose.addEventListener('click', close);

  btnPickup.addEventListener('click', () => {
    cb.onPickupPlacedFurnace();
    render();
  });

  return {
    isOpen: () => !wrap.hidden,
    open,
    close,
    render,
    tick,
  };
}
