import { BaseBallisticBehavior } from '../WeaponBehavior.js';
import type {
  MutableProjectileKinematics,
  ProjectileBehaviorContext,
  SeedBuildContext,
  WeaponBehaviorId,
} from '../WeaponBehavior.js';

export class CrossoverFlightBehavior extends BaseBallisticBehavior {
  public readonly id: WeaponBehaviorId = 'crossover';

  protected override getSpeedMultiplierForIndex(
    ctx: SeedBuildContext,
    _index: number,
    _count: number,
    _centerIdx: number,
  ): number {
    return ctx.weapon.speedMultiplier;
  }

  protected override getCrossSignForIndex(index: number, centerIdx: number): -1 | 0 | 1 {
    if (index < centerIdx) return -1;
    if (index > centerIdx) return 1;
    return 0;
  }

  public override applyFlightForces(
    kin: MutableProjectileKinematics,
    _state: Record<string, unknown>,
    dtSec: number,
    _ctx: ProjectileBehaviorContext,
  ): number {
    if (kin.seed.crossSign && kin.seed.launchSpeed) {
      const curSpd = Math.hypot(kin.vx, kin.vy);
      if (curSpd > 1) {
        const omega = 4.2;
        const ampAccel =
          kin.initFacing *
          kin.seed.crossSign *
          kin.seed.launchSpeed *
          0.1305 *
          omega *
          Math.sin(omega * kin.flightTimeSec);
        const nx = -kin.vy / curSpd;
        const ny = kin.vx / curSpd;
        kin.vx += nx * ampAccel * dtSec;
        kin.vy += ny * ampAccel * dtSec;
      }
    }
    return 1;
  }
}
