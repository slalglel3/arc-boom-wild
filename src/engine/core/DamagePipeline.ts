import type { Tank } from '../entities/Tank.js';
import type { TerrainMask } from '../terrain/TerrainMask.js';
import type { AnimalTrait, TraitContext } from '../traits/AnimalTrait.js';
import type { TraitEffect } from '../traits/TraitEffect.js';
import type { ImpactOutcome, TankId } from '../weapons/WeaponBehavior.js';
import type {
  DamageCause,
  DamageIntent,
  DamageOutcome,
  ImpactIntent,
} from './DamageIntent.js';

export interface DamageContext {
  readonly sourceSlotIndex: number | null;
  readonly terrain: TerrainMask;
  readonly findTank: (slotIndex: number) => Tank | null;
  readonly getTrait: (tankId: TankId) => AnimalTrait;
  readonly traitCtx: TraitContext;
}

export interface DamagePipelineResult {
  readonly outcomes: DamageOutcome[];
  readonly effects: TraitEffect[];
  readonly droppedAirborneSlots: number[];
}

const PASSIVE_STATUS_CAUSES: ReadonlySet<DamageCause> = new Set([
  'fall',
  'suffocation',
  'bleed',
]);

/**
 * Cause-specific survival and immunity gate checked before incoming-damage hooks.
 * Projectile burrow checks are handled by weapon crater logic prior to intent creation.
 */
export function isTargetImmuneToCause(target: Tank, cause: DamageCause): boolean {
  if (!target.alive) {
    return true;
  }
  switch (cause) {
    case 'hazard':
      return target.burrowed || target.submerged || target.airborne;
    case 'wolf_pup':
      return target.burrowed;
    case 'rhino_ram':
    case 'crocodile_bite':
      return target.burrowed || target.submerged;
    case 'projectile':
    case 'fall':
    case 'bleed':
    case 'suffocation':
      return false;
  }
}

/**
 * Single deterministic damage execution pipeline shared by projectiles, hazards,
 * wolf pups, traits, falls, and status ticks.
 */
export function applyDamagePipeline(
  intents: readonly DamageIntent[],
  ctx: DamageContext,
): DamagePipelineResult {
  const outcomes: DamageOutcome[] = [];
  const effects: TraitEffect[] = [];
  const droppedAirborneSlots: number[] = [];

  if (intents.length === 0) {
    return { outcomes, effects, droppedAirborneSlots };
  }

  const source = ctx.sourceSlotIndex !== null ? ctx.findTank(ctx.sourceSlotIndex) : null;
  const sourceTrait = source ? ctx.getTrait(source.tankId) : null;

  // Stable sort by targetSlotIndex ascending for deterministic multi-target resolution.
  const ordered = [...intents].sort((a, b) => a.targetSlotIndex - b.targetSlotIndex);

  for (const intent of ordered) {
    const target = ctx.findTank(intent.targetSlotIndex);
    if (!target || isTargetImmuneToCause(target, intent.cause)) {
      continue;
    }

    const isPassiveStatus = PASSIVE_STATUS_CAUSES.has(intent.cause);
    let effectiveRawDamage = intent.rawDamage;

    if (!isPassiveStatus) {
      const targetTrait = ctx.getTrait(target.tankId);
      const incoming = targetTrait.onIncomingDamage?.(
        target.toReadView(),
        intent.rawDamage,
        ctx.traitCtx,
      );
      if (incoming) {
        effectiveRawDamage = incoming.damage;
        if (incoming.effects && incoming.effects.length > 0) {
          effects.push(...incoming.effects);
        }
        if (incoming.dropFromAir && !intent.bypassAirDrop && target.airborne) {
          target.setAirborne(false);
          droppedAirborneSlots.push(target.slotIndex);
        }
      }
    }

    const applied = target.applyDamage(effectiveRawDamage, intent.delayPenalty);

    if (source && source.team !== target.team && source.slotIndex !== target.slotIndex) {
      source.recordDamageDealt(applied.actualDamage);
      if (applied.killed) {
        source.recordKill();
      }
    }

    const shouldTriggerDealt = intent.triggerOnDamageDealt ?? !isPassiveStatus;
    if (
      shouldTriggerDealt &&
      source &&
      sourceTrait &&
      applied.actualDamage > 0 &&
      source.slotIndex !== target.slotIndex
    ) {
      const dealtEffects = sourceTrait.onDamageDealt?.(
        source.toReadView(),
        target.toReadView(),
        applied.actualDamage,
        ctx.traitCtx,
      );
      if (dealtEffects && dealtEffects.length > 0) {
        effects.push(...dealtEffects);
      }
    }

    if ((intent.knockbackX !== 0 || intent.knockbackY !== 0) && target.alive) {
      target.applyKnockback(
        ctx.terrain,
        intent.knockbackX,
        intent.knockbackY,
        ctx.sourceSlotIndex,
      );
    }

    outcomes.push({
      targetSlotIndex: target.slotIndex,
      damage: applied.actualDamage,
      knockbackX: intent.knockbackX,
      knockbackY: intent.knockbackY,
      ...(intent.delayPenalty !== undefined ? { delayPenalty: intent.delayPenalty } : {}),
      killed: applied.killed,
    });
  }

  return { outcomes, effects, droppedAirborneSlots };
}

/**
 * Converts a pre-pipeline ImpactIntent and its finalized DamageOutcomes into
 * the authoritative ImpactOutcome stored in TurnResolution and ProjectileImpacted.
 */
export function finalizeImpactIntent(
  intent: ImpactIntent,
  outcomes: readonly DamageOutcome[],
): ImpactOutcome {
  return {
    projectileId: intent.projectileId,
    x: intent.x,
    y: intent.y,
    outOfBounds: intent.outOfBounds,
    craters: intent.craters,
    damageEvents: outcomes,
    ...(intent.hazardCreated ? { hazardCreated: intent.hazardCreated } : {}),
  };
}
