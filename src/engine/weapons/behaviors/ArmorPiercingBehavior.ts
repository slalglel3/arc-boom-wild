import { BaseBallisticBehavior } from '../WeaponBehavior.js';
import type { WeaponBehaviorId } from '../WeaponBehavior.js';

export class ArmorPiercingBehavior extends BaseBallisticBehavior {
  public readonly id: WeaponBehaviorId = 'ap';

  public override onTerrainContact(
    state: Record<string, unknown>,
    isSolid: boolean,
    stepDistPx: number,
  ): 'explode' | 'penetrate' | 'clear' {
    if (isSolid) {
      const wallCleared = Boolean(state.apWallCleared);
      if (!wallCleared) {
        state.apPenetrating = true;
        const prevPx = typeof state.apPenetratedPx === 'number' ? state.apPenetratedPx : 0;
        const nextPx = prevPx + stepDistPx;
        state.apPenetratedPx = nextPx;
        if (nextPx >= 18) {
          return 'explode';
        }
        return 'penetrate';
      }
      return 'explode';
    }

    if (state.apPenetrating) {
      state.apPenetrating = false;
      state.apWallCleared = true;
    }
    return 'clear';
  }

  protected override getRadiusPadding(): number {
    return 10;
  }

  protected override getMinDamageRatio(): number {
    return 0.5;
  }
}
