import type { SoundKind } from '../types.ts';

type WebkitWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

export class GameAudio {
  private ctx: AudioContext | null = null;
  private muted = false;

  public setMuted(muted: boolean): void {
    this.muted = muted;
  }

  public isMuted(): boolean {
    return this.muted;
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
    const len = Math.max(1, Math.floor(a.sampleRate * dur));
    const buf = a.createBuffer(1, len, a.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.85);
    }
    const src = a.createBufferSource();
    src.buffer = buf;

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
    src.start(start);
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
    gain.gain.exponentialRampToValueAtTime(gainLevel, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    osc.connect(gain);
    gain.connect(a.destination);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }

  public play(kind: SoundKind): void {
    if (this.muted) return;
    // Try unlocking on gesture if not ready yet
    if (!this.ctx) {
      this.unlock();
    }
    const a = this.getContext();
    if (!a) return;

    try {
      switch (kind) {
        case 'wood':
          this.noiseBurst(a, 0.11, 520, 2.8, 'bandpass', 0.48);
          this.tone(a, 240, 105, 0.1, 'triangle', 0.24);
          this.tone(a, 145, 78, 0.08, 'sine', 0.16, 0.015);
          break;
        case 'stone':
          this.noiseBurst(a, 0.09, 1750, 1.8, 'bandpass', 0.45);
          this.tone(a, 340, 130, 0.06, 'square', 0.07);
          this.tone(a, 128, 66, 0.07, 'triangle', 0.22);
          break;
        case 'grass':
          this.noiseBurst(a, 0.14, 2100, 0.9, 'highpass', 0.32);
          this.noiseBurst(a, 0.1, 680, 1.2, 'bandpass', 0.22, 0.02);
          break;
        case 'sand':
          this.noiseBurst(a, 0.16, 3600, 1.1, 'bandpass', 0.28);
          this.noiseBurst(a, 0.12, 1850, 0.8, 'highpass', 0.16, 0.03);
          break;
        case 'glass':
          this.tone(a, 1950, 2750, 0.18, 'sine', 0.14);
          this.tone(a, 2900, 1650, 0.21, 'sine', 0.1, 0.03);
          this.noiseBurst(a, 0.1, 5200, 1.2, 'highpass', 0.22);
          break;
        case 'iron':
          this.tone(a, 1080, 960, 0.26, 'triangle', 0.18);
          this.tone(a, 1620, 1480, 0.22, 'sine', 0.11, 0.015);
          this.noiseBurst(a, 0.07, 2800, 2.2, 'bandpass', 0.25);
          break;
        case 'furnace':
          this.noiseBurst(a, 0.22, 900, 0.9, 'bandpass', 0.16);
          this.tone(a, 440, 620, 0.11, 'sine', 0.1, 0.04);
          break;
        case 'craft':
          this.tone(a, 523.25, 523.25, 0.09, 'triangle', 0.18, 0);
          this.tone(a, 659.25, 659.25, 0.1, 'triangle', 0.18, 0.075);
          this.tone(a, 783.99, 783.99, 0.16, 'triangle', 0.2, 0.15);
          break;
        case 'unlock':
          this.tone(a, 587.33, 587.33, 0.09, 'sine', 0.14, 0);
          this.tone(a, 880, 880, 0.18, 'sine', 0.16, 0.08);
          break;
        case 'place':
          this.tone(a, 190, 270, 0.065, 'triangle', 0.19);
          this.noiseBurst(a, 0.055, 860, 1.4, 'lowpass', 0.18);
          break;
        case 'click':
          this.tone(a, 820, 660, 0.04, 'sine', 0.085);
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
}
