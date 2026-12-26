import { BaseBallisticBehavior } from '../WeaponBehavior.js';
import type {
  DamageOutcome,
  PostImpactEffects,
  ProjectileBehaviorContext,
  ProjectileSeed,
  WeaponBehaviorId,
} from '../WeaponBehavior.js';

export class NapalmDeployBehavior extends BaseBallisticBehavior {
  public readonly id: WeaponBehaviorId = 'napalm';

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
        radius: Math.round(seed.explosionRadius * 1.24),
        damagePerTurn: Math.round(85 * damageMultiplier),
        turnsRemaining: 3,
        ownerSlotIndex: seed.ownerSlotIndex,
        color: '#f97316',
      },
    };
  }
}
