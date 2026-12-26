import type { DomainEvent } from '../engine/core/DomainEvents.js';
import type { IMatchSession } from '../net/MatchSession.js';
import { TankRegistry, tankRegistry } from '../registry/TankRegistry.js';
import type { SoundSynth } from './SoundSynth.js';

export interface SoundControllerOptions {
  readonly session: IMatchSession;
  readonly synth: SoundSynth;
  readonly tankRegistry?: TankRegistry;
}

/**
 * Subscribes to IMatchSession domain events and triggers polymorphic audio patches on SoundSynth.
 */
export class SoundController {
  private readonly session: IMatchSession;
  private readonly synth: SoundSynth;
  private readonly tankReg: TankRegistry;
  private unsubscribe: (() => void) | null = null;
  private disposed = false;

  constructor(options: SoundControllerOptions) {
    this.session = options.session;
    this.synth = options.synth;
    this.tankReg = options.tankRegistry ?? tankRegistry;
    this.attach();
  }

  public attach(): void {
    if (this.disposed || this.unsubscribe !== null) {
      return;
    }
    this.unsubscribe = this.session.subscribeEvents((ev) => {
      this.handleEvent(ev);
    });
  }

  public detach(): void {
    if (this.unsubscribe !== null) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.detach();
  }

  public getSynth(): SoundSynth {
    return this.synth;
  }

  private handleEvent(ev: DomainEvent): void {
    switch (ev.kind) {
      case 'MuzzleFired': {
        const mod = this.tankReg.get(ev.tankId);
        const weapon = mod.weapons[ev.weaponSlot - 1];
        if (weapon) {
          this.synth.playPatch(weapon.fireAudio);
        }
        return;
      }
      case 'ProjectileImpacted': {
        if (ev.impact.outOfBounds) {
          return;
        }
        const mod = this.tankReg.get(ev.seed.tankId);
        const weapon = mod.weapons[ev.seed.weaponSlot - 1];
        if (weapon) {
          const intensity = Math.max(0.8, Math.max(36, ev.seed.explosionRadius) / 42);
          this.synth.playPatch(weapon.impactAudio, {
            intensity,
            playCoreBoom: true,
          });
        }
        return;
      }
      case 'TankFell':
      case 'WaterEntered': {
        this.synth.playBungeeSplash();
        return;
      }
      case 'TraitActivated': {
        this.synth.playClick();
        return;
      }
      case 'TurnStarted': {
        const isMyTurn =
          this.session.mySlotIndex === null || this.session.mySlotIndex === ev.activeSlotIndex;
        this.synth.playTurnChime(isMyTurn);
        return;
      }
      case 'MatchEnded': {
        this.synth.playVictory();
        return;
      }
      default:
        return;
    }
  }
}
