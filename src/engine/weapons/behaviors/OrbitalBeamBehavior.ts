import type { CraterDTO } from '../../entities/Crater.js';
import { BaseBallisticBehavior } from '../WeaponBehavior.js';
import type { ProjectileSeed, WeaponBehaviorId } from '../WeaponBehavior.js';

export class OrbitalBeamBehavior extends BaseBallisticBehavior {
  public readonly id: WeaponBehaviorId = 'orbital';

  protected override buildCraters(seed: ProjectileSeed, hitX: number, hitY: number): readonly CraterDTO[] {
    return [{ x: hitX, y: hitY, radius: seed.explosionRadius, shape: 'vertical_beam' }];
  }

  protected override computeEffectiveDistance(
    seed: ProjectileSeed,
    hitX: number,
    hitY: number,
    targetX: number,
    targetY: number,
    targetBodyRadius: number,
  ): number {
    const baseDist = Math.hypot(targetX - hitX, targetY - hitY);
    if (
      targetY <= hitY + 220 &&
      Math.abs(targetX - hitX) <= seed.explosionRadius * 0.72 + targetBodyRadius
    ) {
      return Math.min(baseDist, Math.abs(targetX - hitX));
    }
    return baseDist;
  }
}
