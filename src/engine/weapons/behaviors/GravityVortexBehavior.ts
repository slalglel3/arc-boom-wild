import type { Vec2 } from '../../core/PhysicsConstants.js';
import { BaseBallisticBehavior } from '../WeaponBehavior.js';
import type { WeaponBehaviorId } from '../WeaponBehavior.js';

export class GravityVortexBehavior extends BaseBallisticBehavior {
  public readonly id: WeaponBehaviorId = 'gravity';

  protected override getRadiusPadding(): number {
    return 38;
  }

  protected override computeKnockback(
    hitX: number,
    targetX: number,
    _targetSlotIndex: number,
    _ratio: number,
  ): Vec2 {
    const dx = hitX - targetX;
    const pull = Math.min(68, Math.abs(dx) * 0.78 + 20);
    return {
      x: Math.sign(dx) * pull,
      y: -14,
    };
  }
}
