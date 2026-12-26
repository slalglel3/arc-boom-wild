import type { SoundPatchDescriptor } from '../registry/TankModule.js';

export interface OscSweepParams {
  readonly wave: 'sine' | 'triangle' | 'sawtooth' | 'square';
  readonly startHz: number;
  readonly endHz: number;
  readonly durSec: number;
  readonly peakGain: number;
  readonly offsetSec?: number;
}

export interface FilteredNoiseParams {
  readonly filter: 'lowpass' | 'bandpass' | 'highpass';
  readonly startHz: number;
  readonly endHz: number;
  readonly durSec: number;
  readonly peakGain: number;
  readonly q?: number;
  readonly offsetSec?: number;
}

export interface ISoundBackend {
  playOscSweep(params: OscSweepParams): void;
  playFilteredNoise(params: FilteredNoiseParams): void;
  dispose(): void;
}

export interface SoundSynthOptions {
  readonly backend?: ISoundBackend;
  readonly enabled?: boolean;
}

interface WebAudioWindowLike {
  readonly AudioContext?: typeof AudioContext;
  readonly webkitAudioContext?: typeof AudioContext;
}

/**
 * Default WebAudio backend with safe headless no-op fallback when AudioContext is absent.
 */
class WebAudioSoundBackend implements ISoundBackend {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private disposed = false;

  public playOscSweep(params: OscSweepParams): void {
    const ctx = this.ensureContext();
    if (!ctx) {
      return;
    }

    const startTime = ctx.currentTime + Math.max(0, params.offsetSec ?? 0);
    const dur = Math.max(0.01, params.durSec);
    const startHz = Math.max(20, params.startHz);
    const endHz = Math.max(20, params.endHz);
    const peakGain = Math.max(0.001, Math.min(0.8, params.peakGain));

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = params.wave;
    osc.frequency.setValueAtTime(startHz, startTime);
    osc.frequency.exponentialRampToValueAtTime(endHz, startTime + dur);

    const attackSec = Math.min(0.015, dur * 0.25);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + attackSec);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.01);
  }

  public playFilteredNoise(params: FilteredNoiseParams): void {
    const ctx = this.ensureContext();
    if (!ctx) {
      return;
    }

    const buffer = this.ensureNoiseBuffer(ctx);
    const startTime = ctx.currentTime + Math.max(0, params.offsetSec ?? 0);
    const dur = Math.max(0.01, params.durSec);
    const startHz = Math.max(20, params.startHz);
    const endHz = Math.max(20, params.endHz);
    const peakGain = Math.max(0.001, Math.min(0.8, params.peakGain));

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = params.filter;
    filter.Q.setValueAtTime(Math.max(0.1, params.q ?? 1), startTime);
    filter.frequency.setValueAtTime(startHz, startTime);
    filter.frequency.exponentialRampToValueAtTime(endHz, startTime + dur);

    const gain = ctx.createGain();
    const attackSec = Math.min(0.012, dur * 0.2);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + attackSec);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    source.start(startTime);
    source.stop(startTime + dur + 0.01);
  }

  public dispose(): void {
    this.disposed = true;
    this.noiseBuffer = null;
    if (this.ctx) {
      const activeCtx = this.ctx;
      this.ctx = null;
      if (activeCtx.state !== 'closed') {
        void activeCtx.close().catch(() => {});
      }
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.disposed) {
      return null;
    }
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    if (typeof globalThis.window === 'undefined') {
      return null;
    }

    const win = globalThis.window as unknown as WebAudioWindowLike;
    const AudioCtx = win.AudioContext ?? win.webkitAudioContext;
    if (!AudioCtx) {
      return null;
    }

    try {
      this.ctx = new AudioCtx();
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      this.ctx = null;
      return null;
    }
  }

  private ensureNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer) {
      return this.noiseBuffer;
    }
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      channel[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }
}

/**
 * Data-driven procedural sound synthesizer interpreting SoundPatchDescriptor polymorphically.
 */
export class SoundSynth {
  private readonly backend: ISoundBackend;
  private enabled: boolean;
  private disposed = false;

  constructor(options: SoundSynthOptions = {}) {
    this.backend = options.backend ?? new WebAudioSoundBackend();
    this.enabled = options.enabled ?? true;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(val: boolean): void {
    this.enabled = val;
  }

  public toggle(): boolean {
    this.enabled = !this.enabled;
    return this.enabled;
  }

  public playClick(): void {
    if (!this.canPlay()) {
      return;
    }
    this.playOscSweep({
      wave: 'triangle',
      startHz: 880,
      endHz: 420,
      durSec: 0.045,
      peakGain: 0.08,
      offsetSec: 0,
    });
  }

  public playTurnChime(isMyTurn: boolean): void {
    if (!this.canPlay()) {
      return;
    }
    if (isMyTurn) {
      this.playOscSweep({
        wave: 'sine',
        startHz: 523.25,
        endHz: 523.25,
        durSec: 0.11,
        peakGain: 0.12,
        offsetSec: 0,
      });
      this.playOscSweep({
        wave: 'sine',
        startHz: 659.25,
        endHz: 659.25,
        durSec: 0.18,
        peakGain: 0.14,
        offsetSec: 0.09,
      });
      return;
    }

    this.playOscSweep({
      wave: 'triangle',
      startHz: 392,
      endHz: 329.63,
      durSec: 0.14,
      peakGain: 0.08,
      offsetSec: 0,
    });
  }

  public playVictory(): void {
    if (!this.canPlay()) {
      return;
    }
    const notes: ReadonlyArray<{ readonly hz: number; readonly offsetSec: number; readonly durSec: number }> = [
      { hz: 523.25, offsetSec: 0, durSec: 0.14 },
      { hz: 659.25, offsetSec: 0.11, durSec: 0.14 },
      { hz: 783.99, offsetSec: 0.22, durSec: 0.14 },
      { hz: 1046.5, offsetSec: 0.34, durSec: 0.32 },
    ];
    for (const note of notes) {
      this.playOscSweep({
        wave: 'triangle',
        startHz: note.hz,
        endHz: note.hz,
        durSec: note.durSec,
        peakGain: 0.14,
        offsetSec: note.offsetSec,
      });
    }
  }

  public playPatch(
    patch: SoundPatchDescriptor,
    options?: { readonly intensity?: number; readonly playCoreBoom?: boolean },
  ): void {
    if (!this.canPlay()) {
      return;
    }

    const intensity = Math.max(0.1, options?.intensity ?? 1);

    if (options?.playCoreBoom) {
      const lowpassHz = patch.coreBoomLowpassHz ?? 520;
      const boomDur = patch.coreBoomDurSec ?? Math.min(0.55, 0.24 + intensity * 0.12);
      this.playFilteredNoise({
        filter: 'lowpass',
        startHz: lowpassHz,
        endHz: Math.max(60, lowpassHz * 0.2),
        durSec: boomDur,
        peakGain: Math.min(0.42, 0.24 * intensity),
        offsetSec: 0,
      });
    }

    for (const layer of patch.layers) {
      const scaledGain = Math.min(0.5, layer.peakGain * intensity);
      if (layer.kind === 'osc') {
        this.playOscSweep({
          offsetSec: layer.offsetSec,
          wave: layer.wave,
          startHz: layer.startHz,
          endHz: layer.endHz,
          durSec: layer.durSec,
          peakGain: scaledGain,
        });
      } else {
        this.playFilteredNoise({
          offsetSec: layer.offsetSec,
          filter: layer.filter,
          startHz: layer.startHz,
          endHz: layer.endHz,
          durSec: layer.durSec,
          peakGain: scaledGain,
          q: layer.q,
        });
      }
    }
  }

  public playBungeeSplash(): void {
    if (!this.canPlay()) {
      return;
    }
    this.playOscSweep({
      wave: 'sine',
      startHz: 760,
      endHz: 140,
      durSec: 0.28,
      peakGain: 0.13,
      offsetSec: 0,
    });
    this.playFilteredNoise({
      filter: 'bandpass',
      startHz: 1400,
      endHz: 320,
      durSec: 0.32,
      peakGain: 0.2,
      q: 1.2,
      offsetSec: 0.14,
    });
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.backend.dispose();
  }

  private canPlay(): boolean {
    return this.enabled && !this.disposed;
  }

  private playOscSweep(params: OscSweepParams): void {
    this.backend.playOscSweep(params);
  }

  private playFilteredNoise(params: FilteredNoiseParams): void {
    this.backend.playFilteredNoise(params);
  }
}
