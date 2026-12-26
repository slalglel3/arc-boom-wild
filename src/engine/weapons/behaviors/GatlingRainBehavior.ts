import { BaseBallisticBehavior } from '../WeaponBehavior.js';
import type { SeedBuildContext, WeaponBehaviorId } from '../WeaponBehavior.js';

export class GatlingRainBehavior extends BaseBallisticBehavior {
  public readonly id: WeaponBehaviorId = 'gatling_rain';

  protected override getSpeedMultiplierForIndex(
    ctx: SeedBuildContext,
    index: number,
    _count: number,
    centerIdx: number,
  ): number {
    return (
      ctx.weapon.speedMultiplier *
      (1 + (index % 2 === 0 ? 1 : -1) * 0.035 + (index - centerIdx) * 0.015)
    );
  }
}
