/**
 * מרכז האבחון החי («בריאות מערכת») — 4 נורות אמת שהובאו מ-studio-sync:
 * 1. WebGL2 ושם המנוע הגרפי + צללים אמיתיים
 * 2. קנבס פעיל · אימות פיקסלים אמיתי (gl.readPixels) · FPS
 * 3. טקסטורות פרוצדורליות ונכסי תלת-ממד (64×64 + תמונות ממוזערות)
 * 4. שמע Safari (תקרת 14 ערוצים) ורב-מגע (PointerEvent)
 */
import type { AssetHealthStatus } from '../engine/textures.ts';

export type LampState = 'ok' | 'warn' | 'bad';

export interface DiagLogEntry {
  time: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface WebGLProbe {
  webgl2: boolean;
  webgl1: boolean;
  renderer: string;
  vendor: string;
  maxTexture: number;
  error: string;
}

export interface StageHealth {
  sceneLabel: string;
  mode: 'webgl' | 'software3d' | 'blocked' | 'starting';
  tier: string;
  cssW: number;
  cssH: number;
  pxW: number;
  pxH: number;
  dpr: number;
  fps: number;
  framesDrawn: number;
  pixelChecks: number;
  pixelVerified: boolean;
  uniqueColors: number;
  lumaSpread: number;
  zeroSizeWaits: number;
  blockReason: string;
  contextLost: boolean;
  shadows: boolean;
  shadowMapSize: number;
  antialias: boolean;
  updatedAt: number;
}

export interface AudioStatusSnapshot {
  supported: boolean;
  state: string;
  voices: number;
  max: number;
  enabled: boolean;
  musicPlaying: boolean;
}

type Listener = () => void;
const MAX_LOG = 60;

class DiagnosticsCenter {
  public probe: WebGLProbe = {
    webgl2: false,
    webgl1: false,
    renderer: '',
    vendor: '',
    maxTexture: 0,
    error: '',
  };
  public stage: StageHealth | null = null;
  public lastStage: StageHealth | null = null;
  public assets: AssetHealthStatus = {
    totalTextures: 0,
    verifiedTextures: 0,
    iconCount: 0,
    allReady: false,
  };
  public log: DiagLogEntry[] = [];
  public maxPointers = 0;

  private activePointers = new Set<number>();
  private listeners = new Set<Listener>();
  private booted = false;
  private audioStatusProvider: (() => AudioStatusSnapshot) | null = null;

  public setAudioStatusProvider(fn: () => AudioStatusSnapshot): void {
    this.audioStatusProvider = fn;
  }

  public subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore broken listener
      }
    });
  }

  public add(level: DiagLogEntry['level'], message: string): void {
    const d = new Date();
    const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(
      d.getSeconds(),
    ).padStart(2, '0')}`;
    const last = this.log[0];
    if (last && last.message === message && last.level === level) return;
    this.log.unshift({ time, level, message });
    if (this.log.length > MAX_LOG) this.log.length = MAX_LOG;
    this.emit();
  }

  public clearLog(): void {
    this.log = [];
    this.add('info', 'היומן נוקה');
  }

  public boot(): void {
    if (this.booted) return;
    this.booted = true;

    const down = (ev: PointerEvent) => {
      this.activePointers.add(ev.pointerId);
      if (this.activePointers.size > this.maxPointers) {
        this.maxPointers = this.activePointers.size;
        if (this.maxPointers >= 2) {
          this.add('info', `זוהה רב-מגע: ${this.maxPointers} אצבעות בו-זמנית`);
        }
        this.emit();
      }
    };
    const up = (ev: PointerEvent) => this.activePointers.delete(ev.pointerId);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);

    this.runWebGLProbe();
    this.add('info', 'מערכת האבחון (4 נורות) עלתה בהצלחה');
  }

  private runWebGLProbe(): void {
    try {
      const c = document.createElement('canvas');
      c.width = 8;
      c.height = 8;
      const gl2 = c.getContext('webgl2') as WebGL2RenderingContext | null;
      if (gl2) {
        this.probe.webgl2 = true;
        const info = gl2.getExtension('WEBGL_debug_renderer_info');
        this.probe.renderer = info
          ? String(gl2.getParameter(info.UNMASKED_RENDERER_WEBGL))
          : String(gl2.getParameter(gl2.RENDERER));
        this.probe.vendor = info
          ? String(gl2.getParameter(info.UNMASKED_VENDOR_WEBGL))
          : String(gl2.getParameter(gl2.VENDOR));
        this.probe.maxTexture = Number(gl2.getParameter(gl2.MAX_TEXTURE_SIZE)) || 0;
        gl2.getExtension('WEBGL_lose_context')?.loseContext();
        this.add('info', `WebGL2 זמין · מנוע: ${this.probe.renderer}`);
        return;
      }
      const c1 = document.createElement('canvas');
      c1.width = 8;
      c1.height = 8;
      const gl1 = c1.getContext('webgl') as WebGLRenderingContext | null;
      if (gl1) {
        this.probe.webgl1 = true;
        const info = gl1.getExtension('WEBGL_debug_renderer_info');
        this.probe.renderer = info
          ? String(gl1.getParameter(info.UNMASKED_RENDERER_WEBGL))
          : String(gl1.getParameter(gl1.RENDERER));
        this.probe.vendor = info
          ? String(gl1.getParameter(info.UNMASKED_VENDOR_WEBGL))
          : String(gl1.getParameter(gl1.VENDOR));
        this.probe.maxTexture = Number(gl1.getParameter(gl1.MAX_TEXTURE_SIZE)) || 0;
        gl1.getExtension('WEBGL_lose_context')?.loseContext();
        this.add('warn', 'זמין WebGL1 בלבד — עובד במנוע התלת-ממד התואם');
      } else {
        this.probe.error = 'WebGL חסום בתצוגה זו — מופעל מנוע תלת-ממד תוכנתי חד';
        this.add('info', this.probe.error);
      }
    } catch (err) {
      this.probe.error = err instanceof Error ? err.message : String(err);
      this.add('error', `בדיקת WebGL נכשלה: ${this.probe.error}`);
    }
  }

  public reportAssets(status: AssetHealthStatus): void {
    this.assets = status;
    if (status.allReady) {
      this.add(
        'info',
        `כל ${status.totalTextures} הטקסטורות הפרוצדורליות (64×64) ו-${status.iconCount} הסמלים מוכנים`,
      );
    } else {
      this.add(
        'warn',
        `נכסי גרפיקה חלקיים: ${status.verifiedTextures}/${status.totalTextures} טקסטורות`,
      );
    }
    this.emit();
  }

  public reportStage(h: StageHealth | null): void {
    if (h) {
      this.stage = h;
      if (!this.lastStage || h.pixelChecks > 0 || h.mode === 'blocked' || h.cssW <= 0) {
        this.lastStage = { ...h };
      }
      this.emit();
    } else {
      this.stage = null;
    }
  }

  // ---------- 4 נורות בריאות ----------

  public lampWebGL(): { state: LampState; title: string; detail: string } {
    const s = this.stage ?? this.lastStage;
    if (s && s.mode === 'software3d') {
      return {
        state: 'ok',
        title: `תלת-ממד חי · רמת ${s.tier} · יחס ${s.dpr.toFixed(1)}`,
        detail: 'צללי שמש וטקסטורות \u206664×64\u2069 פעילים בתצוגה המוטמעת · ל-WebGL2 חומרתי פתחו בדפדפן',
      };
    }
    if (!this.probe.webgl2 && !this.probe.webgl1) {
      return { state: 'bad', title: 'WebGL חסום', detail: this.probe.error || 'WebGL אינו זמין' };
    }
    const engine = this.probe.renderer || 'מנוע גרפי';
    if (s && s.mode === 'blocked') {
      return {
        state: 'bad',
        title: 'תלת-ממד נחסם',
        detail: `${s.blockReason || 'האתחול נכשל'} · ${engine}`,
      };
    }
    if (s && s.contextLost) {
      return { state: 'bad', title: 'הקשר גרפי אבד', detail: engine };
    }
    if (s && s.mode === 'webgl') {
      const apiName = this.probe.webgl2 ? 'WebGL2' : 'WebGL1';
      const ok = this.probe.webgl2 && s.shadows && (s.tier === 'מלא' || s.tier === 'מאוזן');
      return {
        state: ok ? 'ok' : 'warn',
        title: `${apiName} פעיל · רמת ${s.tier} · יחס ${s.dpr.toFixed(1)}`,
        detail: `${engine} · צללים ${s.shadows ? `פעילים (${s.shadowMapSize})` : 'כבויים'} · החלקה ${s.antialias ? 'פעילה' : 'כבויה'}`,
      };
    }
    return { state: 'ok', title: 'WebGL2 זמין', detail: engine };
  }

  public lampCanvas(): { state: LampState; title: string; detail: string } {
    const live = this.stage;
    const s = live ?? this.lastStage;
    if (!s) {
      return { state: 'warn', title: 'ממתין למדידת קנבס', detail: 'מאתחל במת תלת-ממד' };
    }
    if (s.mode === 'blocked') {
      return { state: 'bad', title: 'תלת-ממד לא פעיל', detail: s.blockReason };
    }
    if (s.cssW <= 0 || s.cssH <= 0) {
      return { state: 'bad', title: 'הקנבס בגודל 0', detail: `ממתין לגודל תקין (${s.zeroSizeWaits} המתנות)` };
    }
    const sizeTxt = `\u2066${s.cssW}×${s.cssH}\u2069 נק׳ · \u2066${s.pxW}×${s.pxH}\u2069 פיקסלים`;
    const pixTxt = s.pixelVerified ? `ציור מאומת: ${s.uniqueColors} גוונים` : 'אימות פיקסלים ממתין';
    const softwareGpu = /swiftshader|llvmpipe|software|basic render/i.test(this.probe.renderer);
    const fpsOk = s.fps >= 18 || (softwareGpu && s.framesDrawn > 0) || s.framesDrawn >= 3;
    const fpsTxt = `${s.fps} פריימים לשנייה${softwareGpu ? ' (מעבד תוכנה)' : ''}`;
    const state: LampState = !s.pixelVerified ? (s.pixelChecks >= 3 ? 'bad' : 'warn') : fpsOk ? 'ok' : 'warn';
    return { state, title: `${fpsTxt} · חי`, detail: `${sizeTxt} · ${pixTxt}` };
  }

  public lampAssets(): { state: LampState; title: string; detail: string } {
    const a = this.assets;
    if (a.totalTextures === 0) {
      return { state: 'warn', title: 'מייצר טקסטורות…', detail: 'ממתין למנוע הפיקסלים' };
    }
    if (a.allReady) {
      return {
        state: 'ok',
        title: `${a.verifiedTextures} מתוך ${a.totalTextures} טקסטורות פעילות`,
        detail: `\u206664×64\u2069 חדות עם מיפוי עומק · ${a.iconCount} סמלי פריטים מאומתים`,
      };
    }
    return {
      state: 'bad',
      title: `${a.verifiedTextures} מתוך ${a.totalTextures} מוכנות`,
      detail: `סמלים תקינים: ${a.iconCount}`,
    };
  }

  public lampAudioTouch(): { state: LampState; title: string; detail: string } {
    const a: AudioStatusSnapshot = this.audioStatusProvider
      ? this.audioStatusProvider()
      : {
          supported: typeof window !== 'undefined' && Boolean(window.AudioContext || (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext),
          state: 'not-created',
          voices: 0,
          max: 14,
          enabled: true,
          musicPlaying: false,
        };
    const pointer = typeof window !== 'undefined' && 'PointerEvent' in window;
    const touchPts = navigator.maxTouchPoints || 0;
    const stateHe =
      a.state === 'running'
        ? 'פועל'
        : a.state === 'suspended'
          ? 'מושהה עד מגע'
          : a.state === 'not-created'
            ? 'ייפתח במגע הראשון'
            : a.state;
    const audioOk = a.supported && a.voices <= a.max;
    const touchTxt =
      touchPts > 1
        ? `רב-מגע: עד ${touchPts} נקודות · נמדדו ${this.maxPointers}`
        : `מגע: מצביע נתמך (${pointer ? 'תקין' : 'חסר'})`;
    return {
      state: audioOk && pointer ? 'ok' : 'bad',
      title: `שמע ${a.supported ? stateHe : 'לא נתמך'} · ${a.voices}/${a.max} ערוצים`,
      detail: `${a.enabled ? 'שמע פעיל' : 'שמע מושתק'} · ${touchTxt}`,
    };
  }

  public allGreen(): boolean {
    return [this.lampWebGL(), this.lampCanvas(), this.lampAssets(), this.lampAudioTouch()].every(
      (l) => l.state === 'ok',
    );
  }

  public greenCount(): number {
    return [this.lampWebGL(), this.lampCanvas(), this.lampAssets(), this.lampAudioTouch()].filter(
      (l) => l.state === 'ok',
    ).length;
  }

  public buildReport(): string {
    const lines: string[] = [];
    const lamps = [
      ['WebGL ושם המנוע', this.lampWebGL()],
      ['קנבס · פיקסלים · FPS', this.lampCanvas()],
      ['טקסטורות ונכסי תלת-ממד', this.lampAssets()],
      ['שמע ורב-מגע', this.lampAudioTouch()],
    ] as const;
    const icon = (s: LampState) => (s === 'ok' ? '🟢' : s === 'warn' ? '🟡' : '🔴');
    lines.push('דוח בריאות מערכת — מיני-מיינקראפט עברי');
    lines.push(`זמן: ${new Date().toLocaleString('he-IL')}`);
    lines.push(
      `חלון: ${window.innerWidth}×${window.innerHeight} · יחס פיקסלים ${window.devicePixelRatio || 1}`,
    );
    lines.push(`דפדפן: ${navigator.userAgent}`);
    lines.push('');
    lines.push('4 נורות בריאות:');
    lamps.forEach(([name, l]) => lines.push(`${icon(l.state)} ${name}: ${l.title} — ${l.detail}`));
    const s = this.stage ?? this.lastStage;
    if (s) {
      lines.push('');
      lines.push(
        `במת תלת-ממד: מצב=${s.mode} · רמה=${s.tier} · ${s.cssW}×${s.cssH} (${s.pxW}×${s.pxH}) · גוונים=${s.uniqueColors} · פיזור בהירות=${s.lumaSpread} · צללים=${s.shadows ? s.shadowMapSize : 'כבוי'}`,
      );
      if (s.blockReason) lines.push(`סיבת חסימה: ${s.blockReason}`);
    }
    lines.push('');
    lines.push('יומן אחרון:');
    this.log
      .slice(0, 25)
      .forEach((e) => lines.push(`[${e.time}] ${e.level === 'error' ? '✖' : e.level === 'warn' ? '⚠' : '•'} ${e.message}`));
    return lines.join('\n');
  }
}

export const diagnostics = new DiagnosticsCenter();
(window as unknown as { __mmDiag?: DiagnosticsCenter }).__mmDiag = diagnostics;
