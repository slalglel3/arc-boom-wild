import type { CraterDTO } from '../entities/Crater.js';
import type { WolfPupDTO } from '../entities/WolfPup.js';
import type { TremorDisplacement } from '../traits/AnimalTrait.js';
import type {
  DamageOutcome,
  ImpactOutcome,
  ProjectileSeed,
  TankId,
  WeaponSlot,
} from '../weapons/WeaponBehavior.js';
import type { TurnResolution } from './MatchViews.js';

export type DomainEvent =
  | {
      readonly id: number;
      readonly kind: 'TankMoved';
      readonly slotIndex: number;
      readonly x: number;
      readonly y: number;
      readonly facing: 1 | -1;
      readonly fuel: number;
      readonly slopeDeg: number;
      readonly alive: boolean;
      readonly deathReason?: 'hp' | 'bungee' | 'drown';
      readonly vx?: number;
      readonly vy?: number;
      readonly airborne?: boolean;
      readonly burrowed?: boolean;
      readonly submerged?: boolean;
      readonly stealthed?: boolean;
      readonly defenseMode?: boolean;
      readonly hp?: number;
    }
  | {
      readonly id: number;
      readonly kind: 'TankAimed';
      readonly slotIndex: number;
      readonly facing: 1 | -1;
      readonly aimAngleDeg: number;
      readonly weaponSlot: WeaponSlot;
      readonly aimRevision: number;
    }
  | {
      readonly id: number;
      readonly kind: 'MuzzleFired';
      readonly shooterSlotIndex: number;
      readonly tankId: TankId;
      readonly weaponSlot: WeaponSlot;
      readonly waveIndex: number;
      readonly projectileIds: readonly string[];
      readonly x: number;
      readonly y: number;
      readonly angleRad: number;
    }
  | {
      readonly id: number;
      readonly kind: 'ProjectileImpacted';
      readonly seed: ProjectileSeed;
      readonly impact: ImpactOutcome;
    }
  | {
      readonly id: number;
      readonly kind: 'TankFell';
      readonly slotIndex: number;
      readonly x: number;
      readonly y: number;
      readonly killerSlotIndex: number | null;
      readonly reason?: 'bungee' | 'drown';
    }
  | {
      readonly id: number;
      readonly kind: 'HazardTicked';
      readonly ticks: ReadonlyArray<{
        readonly slotIndex: number;
        readonly damage: number;
        readonly killed: boolean;
      }>;
    }
  | {
      readonly id: number;
      readonly kind: 'TurnStarted';
      readonly turnNumber: number;
      readonly activeSlotIndex: number;
      readonly wind: number;
      readonly suddenDeath: boolean;
    }
  | {
      readonly id: number;
      readonly kind: 'TurnPassed';
      readonly slotIndex: number;
      readonly x: number;
      readonly y: number;
    }
  | {
      readonly id: number;
      readonly kind: 'TurnResolved';
      readonly resolution: TurnResolution;
    }
  | {
      readonly id: number;
      readonly kind: 'TraitActivated';
      readonly slotIndex: number;
      readonly traitId: TankId;
      readonly label: string;
    }
  | {
      readonly id: number;
      readonly kind: 'GroundTremor';
      readonly sourceSlotIndex: number;
      readonly centerX: number;
      readonly radius: number;
      readonly displacements: ReadonlyArray<TremorDisplacement>;
    }
  | {
      readonly id: number;
      readonly kind: 'WaterEntered';
      readonly projectileId: string;
      readonly x: number;
      readonly y: number;
    }
  | {
      readonly id: number;
      readonly kind: 'CritTriggered';
      readonly slotIndex: number;
    }
  | {
      readonly id: number;
      readonly kind: 'CrocodileThrow';
      readonly attackerSlotIndex: number;
      readonly victimSlotIndex: number;
      readonly toX: number;
      readonly toY: number;
      readonly damage: number;
    }
  | {
      readonly id: number;
      readonly kind: 'WolfPupSpawned';
      readonly pup: WolfPupDTO;
    }
  | {
      readonly id: number;
      readonly kind: 'WolfPupExploded';
      readonly pupId: string;
      readonly x: number;
      readonly y: number;
      readonly crater: CraterDTO;
      readonly damageEvents: readonly DamageOutcome[];
    }
  | {
      readonly id: number;
      readonly kind: 'StatusTicked';
      readonly slotIndex: number;
      readonly status: 'bleed' | 'suffocation' | 'fall';
      readonly damage: number;
      readonly killed: boolean;
    }
  | {
      readonly id: number;
      readonly kind: 'MatchEnded';
      readonly winnerTeam: number | null;
      readonly winnerLabel: string;
    };

export type DomainEventListener = (event: DomainEvent) => void;

/**
 * Synchronous typed domain event bus with safe listener iteration and unsubscribe handles.
 */
export class TypedEventBus {
  private readonly listeners = new Set<DomainEventListener>();

  public subscribe(listener: DomainEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public emit(event: DomainEvent): void {
    if (this.listeners.size === 0) {
      return;
    }
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }

  public clear(): void {
    this.listeners.clear();
  }
}
