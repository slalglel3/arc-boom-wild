export interface ChargeState {
  readonly power: number;
  readonly charging: boolean;
}

export type ChargeListener = (state: ChargeState) => void;

export interface ChargeControllerOptions {
  readonly autoRaf?: boolean;
  readonly initialPower?: number;
}

const MIN_POWER = 1;
const MAX_POWER = 100;
const BASE_RATE = 8;
const RATE_SLOPE = 0.68;
const MAX_SUBSTEP_SEC = 1 / 60;

/**
 * Pure TypeScript 60fps hold-to-charge power controller with nonlinear acceleration.
 * Drives Canvas aim guides or DOM refs directly with zero UI framework dependencies.
 */
export class ChargeController {
  private readonly listeners = new Set<ChargeListener>();
  private readonly autoRaf: boolean;

  private power: number;
  private charging = false;
  private direction: 1 | -1 = 1;
  private rafId: number | null = null;
  private lastRafMs: number | null = null;
  private disposed = false;

  constructor(options: ChargeControllerOptions = {}) {
    this.autoRaf = options.autoRaf ?? typeof globalThis.requestAnimationFrame === 'function';
    this.power = this.clampPower(options.initialPower ?? MIN_POWER);
  }

  public startCharge(): void {
    if (this.disposed || this.charging) {
      return;
    }
    this.charging = true;
    this.power = MIN_POWER;
    this.direction = 1;
    this.notify();
    this.startRafLoop();
  }

  public cancelCharge(): void {
    this.stopRafLoop();
    if (!this.charging) {
      this.direction = 1;
      return;
    }
    this.charging = false;
    this.direction = 1;
    this.notify();
  }

  public releaseCharge(): number | null {
    if (!this.charging) {
      return null;
    }
    this.stopRafLoop();
    this.charging = false;
    this.direction = 1;
    const finalPower = this.clampIntPower(this.power);
    this.power = finalPower;
    this.notify();
    return finalPower;
  }

  public setPreviewPower(power: number): void {
    if (this.disposed || this.charging) {
      return;
    }
    const clamped = this.clampIntPower(power);
    if (clamped !== this.power) {
      this.power = clamped;
      this.notify();
    }
  }

  public getPower(): number {
    return this.power;
  }

  public isCharging(): boolean {
    return this.charging;
  }

  public step(dtSec: number): number {
    if (this.disposed || !this.charging || dtSec <= 0) {
      return this.power;
    }

    let remaining = dtSec;
    while (remaining > 0) {
      const subDt = Math.min(MAX_SUBSTEP_SEC, remaining);
      remaining -= subDt;

      const rate = BASE_RATE + RATE_SLOPE * this.power;
      this.power += this.direction * rate * subDt;

      if (this.power >= MAX_POWER) {
        const overshoot = this.power - MAX_POWER;
        this.power = Math.max(MIN_POWER, MAX_POWER - overshoot);
        this.direction = -1;
      } else if (this.power <= MIN_POWER) {
        const undershoot = MIN_POWER - this.power;
        this.power = Math.min(MAX_POWER, MIN_POWER + undershoot);
        this.direction = 1;
      }
    }

    this.notify();
    return this.power;
  }

  public subscribe(listener: ChargeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.stopRafLoop();
    this.charging = false;
    this.direction = 1;
    this.listeners.clear();
  }

  private clampPower(value: number): number {
    if (!Number.isFinite(value)) {
      return MIN_POWER;
    }
    return Math.max(MIN_POWER, Math.min(MAX_POWER, value));
  }

  private clampIntPower(value: number): number {
    return Math.max(MIN_POWER, Math.min(MAX_POWER, Math.round(this.clampPower(value))));
  }

  private notify(): void {
    if (this.listeners.size === 0) {
      return;
    }
    const snapshot: ChargeState = {
      power: this.power,
      charging: this.charging,
    };
    for (const listener of [...this.listeners]) {
      listener(snapshot);
    }
  }

  private startRafLoop(): void {
    if (!this.autoRaf || typeof globalThis.requestAnimationFrame !== 'function') {
      return;
    }
    this.stopRafLoop();
    this.lastRafMs = null;

    const tick = (nowMs: number): void => {
      if (!this.charging || this.disposed) {
        this.rafId = null;
        return;
      }
      if (this.lastRafMs !== null) {
        const dtSec = Math.min(0.05, Math.max(0, (nowMs - this.lastRafMs) / 1000));
        if (dtSec > 0) {
          this.step(dtSec);
        }
      }
      this.lastRafMs = nowMs;
      if (this.charging && !this.disposed) {
        this.rafId = globalThis.requestAnimationFrame(tick);
      }
    };

    this.rafId = globalThis.requestAnimationFrame(tick);
  }

  private stopRafLoop(): void {
    if (this.rafId !== null && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
    this.lastRafMs = null;
  }
}
