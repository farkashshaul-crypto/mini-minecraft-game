import type { GameMode, ItemId } from '../types.ts';
import { ITEMS } from '../data/items.ts';

export const SVG_ICONS = {
  mine: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19l8-8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M9.5 4.8c4.2-.8 7.8 2.8 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M13 7l4-3.5 3.2 3.2L17 11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" opacity=".65"/></svg>`,
  place: `<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="12,3 20,7.5 12,12 4,7.5" fill="currentColor" opacity=".95"/><polygon points="4,7.5 12,12 12,21 4,16.5" fill="currentColor" opacity=".65"/><polygon points="20,7.5 12,12 12,21 20,16.5" fill="currentColor" opacity=".4"/></svg>`,
  craft: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18" stroke="currentColor" stroke-width="1.6" opacity=".85"/></svg>`,
  furnace: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7.5 8h9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M12 11.5c1.9 1.9 3 3.2 3 4.8a3 3 0 01-6 0c0-1.6 1.1-2.9 3-4.8z" fill="currentColor"/></svg>`,
  peel: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 4.5L12 12 3 7.5 12 3z" fill="currentColor" opacity=".95"/><path d="M3 12l9 4.5 9-4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity=".75"/><path d="M3 16.5L12 21l9-4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity=".45"/></svg>`,
  rotL: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 8H4V5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 8A8.2 8.2 0 1112 20.2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  rotR: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 8h3V5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M19.5 8A8.2 8.2 0 1012 20.2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  reset: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  soundOn: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4V9z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 010 7M19 6a8.5 8.5 0 010 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  soundOff: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4V9z" fill="currentColor"/><path d="M16.5 9l5 6M21.5 9l-5 6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  music: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 17.5V6.5l10-2v11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6.5" cy="17.5" r="2.5" fill="currentColor"/><circle cx="16.5" cy="15.5" r="2.5" fill="currentColor"/></svg>`,
  newWorld: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 10-2.3 5.6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M20 6v6h-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  expand: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  collapse: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  flame: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.5 2.5C14 6 18 8.5 18 14a6 6 0 11-12 0c0-2.9 1.6-5.2 3.3-6.8-.1 1.6.6 2.7 1.7 3-.3-2.5.4-5.4 1.5-7.7z" fill="#ff7b1c"/><path d="M12 11.2c1.1 1.4 2.5 2.8 2.5 4.9a2.5 2.5 0 01-5 0c0-1.9 1.2-3.4 2.5-4.9z" fill="#ffe478"/></svg>`,
} as const;

const RING_CIRCUMFERENCE = 2 * Math.PI * 30;
const HOTBAR_MIN_SLOTS = 6;

export interface HudCallbacks {
  onMode: (mode: GameMode) => void;
  onToggleCraft: () => void;
  onToggleFurnace: () => void;
  onPeelStep: () => void;
  onPeelReset: () => void;
  onRotate: (dir: -1 | 1) => void;
  onResetView: () => void;
  onSelectItem: (id: ItemId) => void;
  onToggleMute: () => void;
  onToggleMusic: () => void;
  onConfirmNewWorld: () => void;
}

export interface HudController {
  setMode: (mode: GameMode) => void;
  setMuted: (muted: boolean) => void;
  setMusicPlaying: (playing: boolean) => void;
  setCraftLabel: (hasPlacedTable: boolean) => void;
  setCraftOpen: (open: boolean) => void;
  setFurnaceOpen: (open: boolean) => void;
  setFurnaceActive: (active: boolean) => void;
  setPeelLevel: (level: number) => void;
  setMineRing: (visible: boolean, x?: number, y?: number, progress?: number, label?: string) => void;
  renderHotbar: (inv: Partial<Record<ItemId, number>>, selected: ItemId | null) => void;
  showToast: (msg: string, tone?: 'info' | 'unlock' | 'warn') => void;
  spawnPickup: (x: number, y: number, item: ItemId, amount: number) => void;
  closeResetModal: () => void;
}

export function createHud(
  iconURL: Record<ItemId, string>,
  callbacks: HudCallbacks,
): HudController {
  const uiRoot = document.getElementById('ui')!;
  const btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
  const btnMusic = document.getElementById('btn-music') as HTMLButtonElement | null;
  const btnNewWorld = document.getElementById('btn-new-world') as HTMLButtonElement;
  const btnFullscreen = document.getElementById('btn-fullscreen') as HTMLButtonElement | null;
  const appEl = document.getElementById('app') as HTMLElement;
  const peelBadge = document.getElementById('peel-badge') as HTMLButtonElement;
  const toastEl = document.getElementById('toast') as HTMLDivElement;
  const floatLayer = document.getElementById('float-layer') as HTMLDivElement;

  const mineRing = document.getElementById('mine-ring') as HTMLDivElement;
  const mineRingArc = document.getElementById('mine-ring-arc') as unknown as SVGCircleElement;
  const mineRingLabel = document.getElementById('mine-ring-label') as HTMLSpanElement;

  const btnMine = document.getElementById('btn-mine') as HTMLButtonElement;
  const btnPlace = document.getElementById('btn-place') as HTMLButtonElement;
  const btnCraft = document.getElementById('btn-craft') as HTMLButtonElement;
  const btnCraftTx = btnCraft.querySelector('.tx') as HTMLSpanElement;
  const btnFurnace = document.getElementById('btn-furnace') as HTMLButtonElement;
  const btnPeel = document.getElementById('btn-peel') as HTMLButtonElement;
  const btnRotL = document.getElementById('btn-rotl') as HTMLButtonElement;
  const btnRotR = document.getElementById('btn-rotr') as HTMLButtonElement;
  const btnReset = document.getElementById('btn-reset') as HTMLButtonElement;

  const hotbar = document.getElementById('hotbar') as HTMLDivElement;
  const selLabel = document.getElementById('sel-label') as HTMLSpanElement;

  const resetModal = document.getElementById('reset-modal') as HTMLDivElement;
  const btnConfirmReset = document.getElementById('btn-confirm-reset') as HTMLButtonElement;
  const btnCancelReset = document.getElementById('btn-cancel-reset') as HTMLButtonElement;

  // Populate crisp SVG icons
  btnMine.querySelector('.ic')!.innerHTML = SVG_ICONS.mine;
  btnPlace.querySelector('.ic')!.innerHTML = SVG_ICONS.place;
  btnCraft.querySelector('.ic')!.innerHTML = SVG_ICONS.craft;
  btnFurnace.querySelector('.ic')!.innerHTML = SVG_ICONS.furnace;
  btnPeel.querySelector('.ic')!.innerHTML = SVG_ICONS.peel;
  btnRotL.querySelector('.ic')!.innerHTML = SVG_ICONS.rotL;
  btnRotR.querySelector('.ic')!.innerHTML = SVG_ICONS.rotR;
  btnReset.querySelector('.ic')!.innerHTML = SVG_ICONS.reset;
  btnMute.innerHTML = SVG_ICONS.soundOn;
  if (btnMusic) btnMusic.innerHTML = SVG_ICONS.music;
  btnNewWorld.innerHTML = SVG_ICONS.newWorld;
  if (btnFullscreen) btnFullscreen.innerHTML = SVG_ICONS.expand;

  let toastTimer: number | null = null;

  const showToast = (msg: string, tone: 'info' | 'unlock' | 'warn' = 'info') => {
    toastEl.textContent = msg;
    toastEl.dataset.tone = tone;
    toastEl.classList.add('show');
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.classList.remove('show');
    }, 2600);
  };

  const spawnPickup = (x: number, y: number, item: ItemId, amount: number) => {
    const el = document.createElement('div');
    el.className = 'pickup-float';
    el.innerHTML = `<img alt="" src="${iconURL[item]}"><span>+${amount} ${ITEMS[item].he}</span>`;
    el.style.left = `${Math.max(56, Math.min(window.innerWidth - 56, x))}px`;
    el.style.top = `${Math.max(76, Math.min(window.innerHeight - 175, y))}px`;
    floatLayer.appendChild(el);
    window.setTimeout(() => el.remove(), 950);
  };

  const setMode = (mode: GameMode) => {
    btnMine.classList.toggle('on', mode === 'mine');
    btnPlace.classList.toggle('on', mode === 'place');
    btnMine.setAttribute('aria-pressed', String(mode === 'mine'));
    btnPlace.setAttribute('aria-pressed', String(mode === 'place'));
  };

  const setMuted = (muted: boolean) => {
    btnMute.innerHTML = muted ? SVG_ICONS.soundOff : SVG_ICONS.soundOn;
    btnMute.setAttribute('aria-label', muted ? 'הפעלת שמע' : 'השתקת שמע');
    btnMute.classList.toggle('muted', muted);
  };

  const setMusicPlaying = (playing: boolean) => {
    if (!btnMusic) return;
    btnMusic.classList.toggle('music-on', playing);
    btnMusic.setAttribute('aria-pressed', String(playing));
    btnMusic.setAttribute('aria-label', playing ? 'כיבוי מוזיקת רקע' : 'הפעלת מוזיקת רקע');
  };

  const setCraftLabel = (hasPlacedTable: boolean) => {
    btnCraftTx.textContent = hasPlacedTable ? 'שולחן יצירה' : 'יצירה 2×2';
  };

  const setCraftOpen = (open: boolean) => {
    btnCraft.classList.toggle('on-tool', open);
    btnCraft.setAttribute('aria-expanded', String(open));
  };

  const setFurnaceOpen = (open: boolean) => {
    btnFurnace.classList.toggle('on-tool', open);
    btnFurnace.setAttribute('aria-expanded', String(open));
  };

  const setFurnaceActive = (active: boolean) => {
    btnFurnace.classList.toggle('smelting', active);
  };

  const setPeelLevel = (level: number) => {
    btnPeel.classList.toggle('on-peel', level > 0);
    if (level > 0) {
      peelBadge.hidden = false;
      peelBadge.textContent = `שכבה −${level} · הצג הכל`;
    } else {
      peelBadge.hidden = true;
    }
  };

  const setMineRing = (visible: boolean, x = 0, y = 0, progress = 0, label = '') => {
    if (!visible) {
      mineRing.hidden = true;
      return;
    }
    const clamped = Math.max(0, Math.min(1, progress));
    mineRing.hidden = false;
    mineRing.style.left = `${x}px`;
    mineRing.style.top = `${y}px`;
    mineRingArc.style.strokeDasharray = String(RING_CIRCUMFERENCE);
    mineRingArc.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - clamped));
    mineRingLabel.textContent = label;
  };

  const renderHotbar = (inv: Partial<Record<ItemId, number>>, selected: ItemId | null) => {
    hotbar.innerHTML = '';
    const keys = (Object.keys(inv) as ItemId[]).filter((k) => (inv[k] ?? 0) > 0);
    for (const id of keys) {
      const count = inv[id] ?? 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `slot${id === selected ? ' sel' : ''}`;
      btn.dataset.item = id;
      btn.setAttribute('aria-label', `${ITEMS[id].he} ${count}`);
      btn.title = ITEMS[id].he;
      btn.innerHTML = `<img alt="" src="${iconURL[id]}"><span class="cnt">${count}</span>`;
      hotbar.appendChild(btn);
    }
    // Render crisp Minecraft-style empty hotbar frames up to 6 slots
    for (let i = keys.length; i < HOTBAR_MIN_SLOTS; i++) {
      const frame = document.createElement('div');
      frame.className = 'slot empty-slot';
      frame.setAttribute('aria-hidden', 'true');
      hotbar.appendChild(frame);
    }
    selLabel.textContent = selected && (inv[selected] ?? 0) > 0 ? ITEMS[selected].he : '';
  };

  const closeResetModal = () => {
    resetModal.hidden = true;
  };

  const getFullscreenEl = (): Element | null => {
    const d = document as Document & { webkitFullscreenElement?: Element | null };
    return document.fullscreenElement ?? d.webkitFullscreenElement ?? null;
  };

  const syncFullscreenIcon = () => {
    if (!btnFullscreen) return;
    const isFs = Boolean(getFullscreenEl());
    btnFullscreen.innerHTML = isFs ? SVG_ICONS.collapse : SVG_ICONS.expand;
    btnFullscreen.setAttribute('aria-label', isFs ? 'יציאה ממסך מלא' : 'מסך מלא');
    btnFullscreen.setAttribute('title', isFs ? 'יציאה ממסך מלא' : 'מסך מלא');
  };

  if (btnFullscreen) {
    btnFullscreen.addEventListener('click', () => {
      const d = document as Document & { webkitExitFullscreen?: () => Promise<void> | void };
      const el = appEl as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
      try {
        const op = getFullscreenEl()
          ? (document.exitFullscreen?.() ?? d.webkitExitFullscreen?.())
          : (el.requestFullscreen?.() ?? el.webkitRequestFullscreen?.());
        if (op && typeof op.then === 'function') {
          void op.catch(() => {
            showToast('להגדלה למסך מלא, פתחו את כרטיס התצוגה של המשחק', 'info');
          });
        } else if (!op && !getFullscreenEl()) {
          showToast('להגדלה למסך מלא, פתחו את כרטיס התצוגה של המשחק', 'info');
        }
      } catch {
        showToast('להגדלה למסך מלא, פתחו את כרטיס התצוגה של המשחק', 'info');
      }
    });
    document.addEventListener('fullscreenchange', syncFullscreenIcon);
    document.addEventListener('webkitfullscreenchange', syncFullscreenIcon);
  }

  btnMine.addEventListener('click', () => callbacks.onMode('mine'));
  btnPlace.addEventListener('click', () => callbacks.onMode('place'));
  btnCraft.addEventListener('click', () => callbacks.onToggleCraft());
  btnFurnace.addEventListener('click', () => callbacks.onToggleFurnace());
  btnPeel.addEventListener('click', () => callbacks.onPeelStep());
  peelBadge.addEventListener('click', () => callbacks.onPeelReset());
  btnRotL.addEventListener('click', () => callbacks.onRotate(-1));
  btnRotR.addEventListener('click', () => callbacks.onRotate(1));
  btnReset.addEventListener('click', () => callbacks.onResetView());
  btnMute.addEventListener('click', () => callbacks.onToggleMute());
  btnMusic?.addEventListener('click', () => callbacks.onToggleMusic());

  btnNewWorld.addEventListener('click', () => {
    resetModal.hidden = false;
  });
  btnCancelReset.addEventListener('click', () => {
    closeResetModal();
  });
  btnConfirmReset.addEventListener('click', () => {
    closeResetModal();
    callbacks.onConfirmNewWorld();
  });

  hotbar.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLButtonElement>('.slot[data-item]');
    if (!target || !target.dataset.item) return;
    callbacks.onSelectItem(target.dataset.item as ItemId);
  });

  uiRoot.addEventListener('contextmenu', (e) => e.preventDefault());

  return {
    setMode,
    setMuted,
    setMusicPlaying,
    setCraftLabel,
    setCraftOpen,
    setFurnaceOpen,
    setFurnaceActive,
    setPeelLevel,
    setMineRing,
    renderHotbar,
    showToast,
    spawnPickup,
    closeResetModal,
  };
}
