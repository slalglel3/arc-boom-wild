import type { Vec2 } from '../../core/PhysicsConstants.js';
import { BaseBallisticBehavior } from '../WeaponBehavior.js';
import type { WeaponBehaviorId } from '../WeaponBehavior.js';

export class SeismicQuakeBehavior extends BaseBallisticBehavior {
  public readonly id: WeaponBehaviorId = 'seismic';

  protected override getRadiusPadding(): number {
    return 16;
  }

  protected override computeKnockback(
    hitX: number,
    targetX: number,
    targetSlotIndex: number,
    ratio: number,
  ): Vec2 {
    const dx = targetX - hitX;
    const dir = dx === 0 ? (targetSlotIndex % 2 === 0 ? 1 : -1) : Math.sign(dx);
    return {
      x: dir * Math.round(42 * ratio),
      y: -Math.round(20 * ratio),
    };
  }
}
