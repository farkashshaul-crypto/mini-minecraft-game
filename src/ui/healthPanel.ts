/**
 * לוח הבקרה המתכנס («בריאות מערכת — 4 נורות» + בחירת ערכת תאורה חיה)
 * מבוסס על studio-sync/src/components/controlPanel.ts בעיצוב Obsidian & Amber.
 */
import type { AtmosphereTheme } from '../types.ts';
import { diagnostics, type LampState } from '../state/diagnostics.ts';

export interface HealthPanelCallbacks {
  getTheme: () => AtmosphereTheme;
  onThemeChange: (theme: AtmosphereTheme) => void;
  onToast: (msg: string, tone?: 'info' | 'unlock' | 'warn') => void;
  onClickSound: () => void;
}

export interface HealthPanelController {
  isOpen: () => boolean;
  open: () => void;
  close: () => void;
  toggle: () => void;
  syncTheme: (theme: AtmosphereTheme) => void;
  refresh: () => void;
  dispose: () => void;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;',
  );
}

const lampLabel = (s: LampState) => (s === 'ok' ? 'תקין' : s === 'warn' ? 'שים לב' : 'תקלה');

async function copyText(txt: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(txt);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = txt;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:17px;';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, txt.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function createHealthPanel(cb: HealthPanelCallbacks): HealthPanelController {
  const toggleBtn = document.getElementById('btn-health') as HTMLButtonElement;
  const toggleDot = document.getElementById('cp-toggle-dot') as HTMLSpanElement;
  const panel = document.getElementById('cp-panel') as HTMLElement;
  const closeBtn = document.getElementById('cp-close') as HTMLButtonElement;
  const summaryEl = document.getElementById('cp-summary') as HTMLDivElement;
  const lampsEl = document.getElementById('cp-lamps') as HTMLDivElement;
  const logEl = document.getElementById('cp-log') as HTMLDivElement;
  const copyBtn = document.getElementById('cp-copy-report') as HTMLButtonElement;
  const clearBtn = document.getElementById('cp-clear-log') as HTMLButtonElement;
  const manualBox = document.getElementById('cp-manual-copy') as HTMLDivElement;
  const manualText = document.getElementById('cp-manual-text') as HTMLTextAreaElement;
  const manualClose = document.getElementById('cp-manual-close') as HTMLButtonElement;
  const themeBtns = Array.from(panel.querySelectorAll<HTMLButtonElement>('[data-theme-pick]'));

  let isOpenFlag = false;
  let intervalId = 0;

  const updateToggleDot = () => {
    const states: LampState[] = [
      diagnostics.lampWebGL().state,
      diagnostics.lampCanvas().state,
      diagnostics.lampAssets().state,
      diagnostics.lampAudioTouch().state,
    ];
    const worst: LampState = states.includes('bad') ? 'bad' : states.includes('warn') ? 'warn' : 'ok';
    toggleDot.className = `cp-toggle-dot ${worst}`;
    toggleBtn.setAttribute('data-health', worst);
  };

  const syncTheme = (theme: AtmosphereTheme) => {
    for (const b of themeBtns) {
      const active = b.dataset.themePick === theme;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    }
  };

  const refresh = () => {
    updateToggleDot();
    if (!isOpenFlag) return;

    const lamps = [
      { name: 'WebGL ומנוע תלת-ממד', ...diagnostics.lampWebGL() },
      { name: 'קנבס · פיקסלים · קצב', ...diagnostics.lampCanvas() },
      { name: 'טקסטורות ונכסים', ...diagnostics.lampAssets() },
      { name: 'שמע ורב-מגע', ...diagnostics.lampAudioTouch() },
    ];
    const greens = lamps.filter((l) => l.state === 'ok').length;
    summaryEl.className = `cp-summary ${greens === 4 ? 'all-ok' : 'needs-care'}`;
    summaryEl.textContent =
      greens === 4
        ? 'כל 4 הנורות ירוקות — המערכת תקינה'
        : `${greens} מתוך 4 נורות ירוקות — בדקו פרטים למטה`;

    lampsEl.innerHTML = lamps
      .map(
        (l) => `
      <div class="cp-lamp-row" data-state="${l.state}">
        <span class="cp-lamp ${l.state}" aria-label="${lampLabel(l.state)}"></span>
        <div class="cp-lamp-text">
          <span class="cp-lamp-name">${escapeHtml(l.name)}</span>
          <strong>${escapeHtml(l.title)}</strong>
          <span class="cp-lamp-detail">${escapeHtml(l.detail)}</span>
        </div>
      </div>`,
      )
      .join('');

    logEl.innerHTML = diagnostics.log.length
      ? diagnostics.log
          .slice(0, 24)
          .map(
            (e) =>
              `<div class="cp-log-row ${e.level}"><span class="cp-log-time" dir="ltr">${e.time}</span><span>${escapeHtml(e.message)}</span></div>`,
          )
          .join('')
      : '<div class="cp-log-row info"><span>אין רשומות עדיין</span></div>';

    syncTheme(cb.getTheme());
  };

  const open = () => {
    isOpenFlag = true;
    panel.hidden = false;
    panel.classList.add('open');
    toggleBtn.setAttribute('aria-expanded', 'true');
    toggleBtn.classList.add('active');
    manualBox.hidden = true;
    refresh();
    window.clearInterval(intervalId);
    intervalId = window.setInterval(refresh, 600);
  };

  const close = () => {
    isOpenFlag = false;
    panel.classList.remove('open');
    panel.hidden = true;
    toggleBtn.setAttribute('aria-expanded', 'false');
    toggleBtn.classList.remove('active');
    window.clearInterval(intervalId);
  };

  const toggle = () => {
    cb.onClickSound();
    if (isOpenFlag) close();
    else open();
  };

  toggleBtn.addEventListener('click', toggle);
  closeBtn.addEventListener('click', () => {
    cb.onClickSound();
    close();
  });

  copyBtn.addEventListener('click', async () => {
    const txt = diagnostics.buildReport();
    const ok = await copyText(txt);
    if (ok) {
      cb.onToast('דוח הבריאות הועתק בהצלחה', 'info');
      cb.onClickSound();
    } else {
      manualText.value = txt;
      manualBox.hidden = false;
      manualText.focus();
      manualText.select();
      cb.onToast('ההעתקה האוטומטית חסומה — סמנו והעתיקו ידנית', 'warn');
    }
  });

  clearBtn.addEventListener('click', () => {
    diagnostics.clearLog();
    cb.onClickSound();
    refresh();
  });

  manualClose.addEventListener('click', () => {
    manualBox.hidden = true;
  });

  for (const b of themeBtns) {
    b.addEventListener('click', () => {
      const next = b.dataset.themePick as AtmosphereTheme;
      cb.onThemeChange(next);
      syncTheme(next);
      cb.onClickSound();
    });
  }

  const unsub = diagnostics.subscribe(() => {
    updateToggleDot();
    if (isOpenFlag) refresh();
  });
  const dotTimer = window.setInterval(updateToggleDot, 1200);
  updateToggleDot();
  syncTheme(cb.getTheme());

  return {
    isOpen: () => isOpenFlag,
    open,
    close,
    toggle,
    syncTheme,
    refresh,
    dispose: () => {
      unsub();
      window.clearInterval(intervalId);
      window.clearInterval(dotTimer);
    },
  };
}
