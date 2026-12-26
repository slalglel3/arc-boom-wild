import { BaseBallisticBehavior } from '../WeaponBehavior.js';
import type {
  DamageOutcome,
  PostImpactEffects,
  ProjectileBehaviorContext,
  ProjectileSeed,
  WeaponBehaviorId,
} from '../WeaponBehavior.js';

export class HazardDeployBehavior extends BaseBallisticBehavior {
  public readonly id: WeaponBehaviorId = 'hazard';

  protected override collectPostImpactEffects(
    seed: ProjectileSeed,
    hitX: number,
    hitY: number,
    damageMultiplier: number,
    _primaryEvents: readonly DamageOutcome[],
    _ctx: ProjectileBehaviorContext,
  ): PostImpactEffects {
    return {
      hazardCreated: {
        id: `haz_${seed.id}`,
        x: hitX,
        y: hitY,
        radius: Math.round(seed.explosionRadius * 1.2),
        damagePerTurn: Math.round(55 * damageMultiplier),
        turnsRemaining: 3,
        ownerSlotIndex: seed.ownerSlotIndex,
        color: '#22c55e',
      },
    };
  }
}
