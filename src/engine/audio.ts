import type { AtmosphereTheme, SoundKind } from '../types.ts';
import type { AudioStatusSnapshot } from '../state/diagnostics.ts';

export const MAX_SAFARI_VOICES = 14;

type WebkitWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

const AMBIENT_SCALES: Record<AtmosphereTheme, readonly number[]> = {
  morning: [0, 2, 4, 7, 9, 12, 14, 16, 19],
  obsidian: [-3, 0, 2, 4, 7, 9, 12, 16],
  workshop: [-5, 0, 2, 4, 7, 9, 12, 14],
};

export class GameAudio {
  private ctx: AudioContext | null = null;
  private muted = false;
  private activeVoices = 0;
  private atmosphere: AtmosphereTheme = 'morning';
  private musicPlaying = false;
  private musicTimer: number | null = null;
  private musicStep = 0;
  private noiseCache: AudioBuffer | null = null;

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted && this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    } else if (!muted && this.musicPlaying && this.musicTimer === null) {
      this.startAmbientLoop();
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setAtmosphere(theme: AtmosphereTheme): void {
    this.atmosphere = theme;
  }

  public isMusicPlaying(): boolean {
    return this.musicPlaying;
  }

  public toggleMusic(): boolean {
    this.musicPlaying = !this.musicPlaying;
    if (this.musicPlaying) {
      if (this.muted) this.muted = false;
      this.unlock();
      this.startAmbientLoop();
    } else if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    return this.musicPlaying;
  }

  public getStatus(): AudioStatusSnapshot {
    const AC =
      typeof window !== 'undefined'
        ? window.AudioContext ?? (window as WebkitWindow).webkitAudioContext
        : undefined;
    return {
      supported: Boolean(AC),
      state: this.ctx ? this.ctx.state : 'not-created',
      voices: this.activeVoices,
      max: MAX_SAFARI_VOICES,
      enabled: !this.muted,
      musicPlaying: this.musicPlaying,
    };
  }

  /**
   * Lazily create/resume AudioContext ONLY inside user gestures
   * so Safari & Chrome on iPadOS never emit autoplay warnings.
   */
  public unlock(): void {
    if (this.muted) return;
    try {
      if (!this.ctx) {
        const AC = window.AudioContext ?? (window as WebkitWindow).webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
    } catch {
      // Ignore unavailable audio environments
    }
  }

  private getContext(): AudioContext | null {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') {
      return null;
    }
    return this.ctx;
  }

  private reserveVoice(durationSec: number, headroom = 0): boolean {
    if (this.activeVoices >= MAX_SAFARI_VOICES - headroom) return false;
    this.activeVoices++;
    window.setTimeout(() => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
    }, Math.ceil(durationSec * 1000) + 25);
    return true;
  }

  private getNoiseBuffer(a: AudioContext): AudioBuffer {
    if (this.noiseCache && this.noiseCache.sampleRate === a.sampleRate) {
      return this.noiseCache;
    }
    const len = Math.max(1, Math.floor(a.sampleRate * 0.18));
    const buf = a.createBuffer(1, len, a.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseCache = buf;
    return buf;
  }

  private noiseBurst(
    a: AudioContext,
    dur: number,
    freq: number,
    q: number,
    type: BiquadFilterType,
    gainLevel: number,
    delay = 0,
  ): void {
    const start = a.currentTime + delay;
    const src = a.createBufferSource();
    src.buffer = this.getNoiseBuffer(a);

    const filter = a.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, start);
    filter.Q.setValueAtTime(q, start);

    const gain = a.createGain();
    gain.gain.setValueAtTime(gainLevel, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(a.destination);
    src.start(start, 0, Math.min(dur, 0.18));
  }

  private tone(
    a: AudioContext,
    f0: number,
    f1: number,
    dur: number,
    type: OscillatorType,
    gainLevel: number,
    delay = 0,
  ): void {
    const start = a.currentTime + delay;
    const osc = a.createOscillator();
    const gain = a.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), start + dur);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(gainLevel, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    osc.connect(gain);
    gain.connect(a.destination);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }

  private playKalimbaNote(semitone: number, vel = 0.052, hold = 0.95, headroom = 0): void {
    const a = this.getContext();
    if (!a || !this.reserveVoice(hold + 0.04, headroom)) return;
    try {
      const now = a.currentTime;
      const freq = 261.63 * Math.pow(2, semitone / 12);
      const osc = a.createOscillator();
      const gain = a.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq * 1.004, now);
      osc.frequency.exponentialRampToValueAtTime(freq, now + 0.04);
      gain.gain.setValueAtTime(0.0005, now);
      gain.gain.linearRampToValueAtTime(vel, now + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0007, now + hold);
      osc.connect(gain);
      gain.connect(a.destination);
      osc.start(now);
      osc.stop(now + hold + 0.03);
    } catch {
      // Ignore synthesis error
    }
  }

  private startAmbientLoop(): void {
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    const pattern = [0, 2, 4, -1, 3, 5, 2, -1, 1, 4, 6, -1, 5, 3, 0, -1];
    const tick = () => {
      if (!this.musicPlaying || this.muted) return;
      const scale = AMBIENT_SCALES[this.atmosphere] ?? AMBIENT_SCALES.morning;
      const slot = pattern[this.musicStep % pattern.length];
      this.musicStep++;
      if (slot >= 0) {
        this.playKalimbaNote(scale[slot % scale.length], 0.048, 1.05, 4);
        if (this.musicStep % 4 === 1) {
          this.playKalimbaNote(scale[0] - 12, 0.032, 1.45, 4);
        }
      }
    };
    tick();
    this.musicTimer = window.setInterval(tick, 680);
  }

  /** Soft mid-hold feedback tap while mining */
  public mineTick(kind: SoundKind): void {
    if (this.muted) return;
    const a = this.getContext();
    if (!a || !this.reserveVoice(0.07)) return;
    try {
      const f = kind === 'stone' || kind === 'iron' ? 760 : kind === 'glass' ? 1480 : 280;
      this.tone(a, f, f * 0.65, 0.055, kind === 'stone' ? 'sine' : 'triangle', 0.09);
    } catch {
      // Ignore
    }
  }

  public chimeUnlock(): void {
    if (this.muted) return;
    [0, 4, 7, 12].forEach((semi, idx) => {
      window.setTimeout(() => this.playKalimbaNote(semi, 0.11, 0.28), idx * 58);
    });
  }

  public craftComplete(): void {
    if (this.muted) return;
    this.play('wood');
    window.setTimeout(() => this.playKalimbaNote(7, 0.12, 0.26), 65);
    window.setTimeout(() => this.playKalimbaNote(12, 0.13, 0.34), 130);
  }

  public play(kind: SoundKind): void {
    if (this.muted) return;
    if (!this.ctx) {
      this.unlock();
    }
    const a = this.getContext();
    if (!a || !this.reserveVoice(0.22)) return;

    try {
      switch (kind) {
        case 'wood':
          this.noiseBurst(a, 0.11, 520, 2.8, 'bandpass', 0.38);
          this.tone(a, 240, 105, 0.1, 'triangle', 0.22);
          this.tone(a, 145, 78, 0.08, 'sine', 0.14, 0.015);
          break;
        case 'stone':
          this.noiseBurst(a, 0.09, 1750, 1.8, 'bandpass', 0.36);
          this.tone(a, 980, 270, 0.072, 'sine', 0.14);
          this.tone(a, 128, 66, 0.07, 'triangle', 0.2);
          break;
        case 'grass':
          this.noiseBurst(a, 0.12, 1350, 0.9, 'lowpass', 0.28);
          this.noiseBurst(a, 0.1, 680, 1.2, 'bandpass', 0.2, 0.02);
          break;
        case 'sand':
          this.noiseBurst(a, 0.13, 2150, 1.6, 'bandpass', 0.24);
          break;
        case 'glass':
          this.tone(a, 1568, 1600, 0.18, 'sine', 0.12);
          this.tone(a, 2349, 1760, 0.16, 'sine', 0.08, 0.025);
          break;
        case 'iron':
          this.tone(a, 1174, 1060, 0.22, 'triangle', 0.16);
          this.tone(a, 1760, 1640, 0.18, 'sine', 0.1, 0.015);
          break;
        case 'furnace':
          this.noiseBurst(a, 0.18, 900, 0.9, 'bandpass', 0.14);
          this.tone(a, 440, 620, 0.11, 'sine', 0.09, 0.04);
          break;
        case 'craft':
          this.craftComplete();
          break;
        case 'unlock':
          this.chimeUnlock();
          break;
        case 'place':
          this.tone(a, 185, 295, 0.07, 'triangle', 0.18);
          this.noiseBurst(a, 0.05, 860, 1.4, 'lowpass', 0.16);
          break;
        case 'click':
          this.tone(a, 620, 340, 0.045, 'triangle', 0.08);
          break;
        case 'deny':
          this.tone(a, 195, 140, 0.14, 'square', 0.06);
          this.tone(a, 150, 110, 0.12, 'triangle', 0.08, 0.07);
          break;
      }
    } catch {
      // Ignore synthesis errors
    }
  }

  public dispose(): void {
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }
}
