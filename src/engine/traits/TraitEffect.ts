import type { ActiveWorldEffectDTO } from '../core/ActiveWorldEffect.js';
import type { DamageIntent } from '../core/DamageIntent.js';
import type { TankId } from '../weapons/WeaponBehavior.js';

export interface TremorDisplacement {
  readonly slotIndex: number;
  readonly dx: number;
  readonly fell: boolean;
}

export type TraitFlag = 'defenseMode' | 'stealthed' | 'airborne' | 'burrowed' | 'submerged';

export type TraitStatusKind = 'bleed' | 'suffocation' | 'fall';

/**
 * Pure structured effects returned by AnimalTrait hooks and executed centrally
 * by MatchEngine so state mutations and domain events emit exactly once.
 */
export type TraitEffect =
  | {
      readonly kind: 'activate';
      readonly slotIndex: number;
      readonly traitId: TankId;
      readonly label: string;
    }
  | {
      readonly kind: 'crit';
      readonly slotIndex: number;
    }
  | {
      readonly kind: 'move_tank';
      readonly slotIndex: number;
      readonly x: number;
      readonly y: number;
      readonly refreshSlope?: boolean;
      readonly emitMove?: boolean;
    }
  | {
      readonly kind: 'displace_tank';
      readonly slotIndex: number;
      readonly dx: number;
      readonly sourceSlotIndex: number;
      readonly maxClimbDeg?: number;
    }
  | {
      readonly kind: 'settle_tank';
      readonly slotIndex: number;
    }
  | {
      readonly kind: 'set_flag';
      readonly slotIndex: number;
      readonly flag: TraitFlag;
      readonly value: boolean;
      readonly emitMove?: boolean;
    }
  | {
      readonly kind: 'consume_fuel';
      readonly slotIndex: number;
      readonly amount: number;
    }
  | {
      readonly kind: 'increment_burrow_turns';
      readonly slotIndex: number;
    }
  | {
      readonly kind: 'reset_burrow_turns';
      readonly slotIndex: number;
    }
  | {
      readonly kind: 'add_wolf_gauge';
      readonly slotIndex: number;
      readonly amount: number;
    }
  | {
      readonly kind: 'reset_wolf_gauge';
      readonly slotIndex: number;
    }
  | {
      readonly kind: 'apply_damage';
      readonly intent: DamageIntent;
    }
  | {
      readonly kind: 'status_tick';
      readonly slotIndex: number;
      readonly status: TraitStatusKind;
      readonly rawDamage: number;
    }
  | {
      readonly kind: 'apply_bleed';
      readonly targetSlotIndex: number;
      readonly turns: number;
      readonly damagePerTurn: number;
    }
  | {
      readonly kind: 'spawn_wolf_pup';
      readonly ownerSlotIndex: number;
    }
  | {
      readonly kind: 'tremor';
      readonly centerX: number;
      readonly radius: number;
      readonly displacements: ReadonlyArray<TremorDisplacement>;
    }
  | {
      readonly kind: 'start_world_effect';
      readonly effect: ActiveWorldEffectDTO;
    };
