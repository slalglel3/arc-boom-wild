import type { CraterDTO } from '../entities/Crater.js';
import type { HazardZoneDTO } from '../entities/HazardZone.js';

export type DamageCause =
  | 'projectile'
  | 'hazard'
  | 'wolf_pup'
  | 'rhino_ram'
  | 'crocodile_bite'
  | 'fall'
  | 'bleed'
  | 'suffocation';

/**
 * Pure damage request emitted by weapons, traits, summons, or hazards
 * before defense modifiers, incoming-damage hooks, or kill checks are applied.
 */
export interface DamageIntent {
  readonly targetSlotIndex: number;
  readonly rawDamage: number;
  readonly knockbackX: number;
  readonly knockbackY: number;
  readonly delayPenalty?: number;
  readonly cause: DamageCause;
  /** When true, persistent ground effects do not force airborne targets to drop. */
  readonly bypassAirDrop?: boolean;
  /** Defaults to true for hostile hits; false for fall, self, bleed, or suffocation. */
  readonly triggerOnDamageDealt?: boolean;
}

/**
 * Pre-pipeline impact payload returned by WeaponBehavior.resolveImpact().
 * Contains raw DamageIntent entries awaiting DamagePipeline resolution.
 */
export interface ImpactIntent {
  readonly projectileId: string;
  readonly x: number;
  readonly y: number;
  readonly outOfBounds: boolean;
  readonly craters: readonly CraterDTO[];
  readonly damageIntents: readonly DamageIntent[];
  readonly hazardCreated?: HazardZoneDTO;
}

/**
 * Finalized post-pipeline damage result matching the existing event/resolution contract.
 */
export interface DamageOutcome {
  readonly targetSlotIndex: number;
  readonly damage: number;
  readonly knockbackX: number;
  readonly knockbackY: number;
  readonly delayPenalty?: number;
  readonly killed: boolean;
}
