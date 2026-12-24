import { diagnostics } from '../state/diagnostics.ts';

let installed = false;

function extractReason(err: unknown): string {
  if (!err) return 'שגיאה לא ידועה';
  if (typeof err === 'string') return err;
  if (err instanceof Error) {
    return err.message ? `${err.name}: ${err.message}` : err.name;
  }
  if (typeof err === 'object') {
    const maybe = err as { message?: unknown; reason?: unknown };
    if (typeof maybe.message === 'string' && maybe.message.trim()) {
      return maybe.message.trim();
    }
    if (maybe.reason !== undefined) {
      return extractReason(maybe.reason);
    }
  }
  try {
    return String(err);
  } catch {
    return 'שגיאה פנימית בדפדפן';
  }
}

export function reportDiagnosticError(err: unknown, contextHe?: string): void {
  const rawReason = extractReason(err);
  const fullReason = contextHe ? `${contextHe} (${rawReason})` : rawReason;
  diagnostics.add('error', fullReason);

  let banner = document.getElementById('diag-banner') as HTMLDivElement | null;
  let reasonEl = document.getElementById('diag-reason') as HTMLSpanElement | null;

  if (!banner || !reasonEl) {
    const host = document.body || document.documentElement;
    if (!host) return;
    banner = document.createElement('div');
    banner.id = 'diag-banner';
    banner.className = 'diag-banner';
    banner.setAttribute('role', 'alert');
    banner.style.cssText =
      'position:fixed;top:8px;right:8px;left:8px;z-index:9999;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;border-radius:12px;background:rgba(124,29,29,0.96);border:2px solid #fca5a5;color:#fff;font-family:sans-serif;font-size:14px;font-weight:700;direction:rtl;pointer-events:auto;';

    const textWrap = document.createElement('div');
    textWrap.className = 'diag-text';
    const title = document.createElement('strong');
    title.textContent = 'שגיאה במשחק: ';
    reasonEl = document.createElement('span');
    reasonEl.id = 'diag-reason';
    textWrap.appendChild(title);
    textWrap.appendChild(reasonEl);

    const reloadBtn = document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.className = 'diag-reload';
    reloadBtn.textContent = 'רענון';
    reloadBtn.style.cssText =
      'min-width:64px;min-height:48px;padding:0 14px;border:0;border-radius:10px;background:#ffffff;color:#7c1d1d;font-weight:800;font-size:14px;cursor:pointer;';
    reloadBtn.addEventListener('click', () => window.location.reload());

    banner.appendChild(textWrap);
    banner.appendChild(reloadBtn);
    host.appendChild(banner);
  }

  reasonEl.textContent = fullReason;
  banner.hidden = false;
}

export function installGlobalDiagnostics(): void {
  if (installed) return;
  installed = true;

  const wireBannerButtons = () => {
    const reloadBtn = document.getElementById('btn-diag-reload');
    const closeBtn = document.getElementById('btn-diag-close');
    const banner = document.getElementById('diag-banner') as HTMLDivElement | null;
    if (reloadBtn && !reloadBtn.dataset.wired) {
      reloadBtn.dataset.wired = '1';
      reloadBtn.addEventListener('click', () => window.location.reload());
    }
    if (closeBtn && banner && !closeBtn.dataset.wired) {
      closeBtn.dataset.wired = '1';
      closeBtn.addEventListener('click', () => {
        banner.hidden = true;
      });
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireBannerButtons, { once: true });
  } else {
    wireBannerButtons();
  }

  window.addEventListener('error', (event: ErrorEvent) => {
    const rawMsg = event.message || (event.error instanceof Error ? event.error.message : '');
    if (/ResizeObserver loop/i.test(rawMsg)) return;
    wireBannerButtons();
    const detail = event.error ?? (event.message || 'כשל בלתי צפוי בזמן הריצה');
    const loc = event.lineno ? ` [שורה ${event.lineno}]` : '';
    reportDiagnosticError(`${extractReason(detail)}${loc}`);
  });

  window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    wireBannerButtons();
    reportDiagnosticError(event.reason, 'שגיאה בפעולה אסינכרונית');
  });
}
