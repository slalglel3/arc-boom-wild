import {
  UNDERWATER_LAUNCH_DAMAGE_MUL,
  UNDERWATER_LAUNCH_SPEED_MUL,
} from '../core/PhysicsConstants.js';
import type { Vec2 } from '../core/PhysicsConstants.js';
import { DEFAULT_LAUNCH_TRANSFORM } from './ShotModifier.js';
import type { IShotModifier, LaunchTransformContext } from './ShotModifier.js';
import type { ProjectileSeed, TankId, WeaponSpec } from './WeaponBehavior.js';

export interface WeaponPipelineParams {
  readonly turnNumber: number;
  readonly shooterSlotIndex: number;
  readonly tankId: TankId;
  readonly tankWindFactor: number;
  readonly barrelPivotOffset: Vec2;
  readonly barrelLength: number;
  readonly shooterX: number;
  readonly shooterY: number;
  readonly shooterSlopeDeg?: number;
  readonly maxLocalAimDeg?: number;
  readonly weapon: WeaponSpec;
  readonly power: number;
  readonly angleDeg: number;
  readonly facing: 1 | -1;
  readonly launchedUnderwater?: boolean;
}

/**
 * Pure launch pipeline that applies optional shot modifiers and delegates seed creation
 * to the weapon's polymorphic WeaponBehavior strategy.
 */
export function buildWeaponSeeds(
  params: WeaponPipelineParams,
  modifiers?: readonly IShotModifier[],
): ProjectileSeed[] {
  let transform: LaunchTransformContext = DEFAULT_LAUNCH_TRANSFORM;
  if (modifiers) {
    for (const modifier of modifiers) {
      transform = modifier.transformLaunch(transform);
    }
  }

  const clampedPower = Math.max(1, Math.min(100, params.power));
  const seeds: ProjectileSeed[] = [];
  const waveStride = params.weapon.sequentialBurst ? params.weapon.projectileCount : 1;

  for (let b = 0; b < transform.bursts; b++) {
    const batch = params.weapon.behavior.buildSeeds({
      turnNumber: params.turnNumber,
      shooterSlotIndex: params.shooterSlotIndex,
      tankId: params.tankId,
      tankWindFactor: params.tankWindFactor,
      barrelPivotOffset: params.barrelPivotOffset,
      barrelLength: params.barrelLength,
      shooterX: params.shooterX,
      shooterY: params.shooterY,
      shooterSlopeDeg: params.shooterSlopeDeg ?? 0,
      ...(params.maxLocalAimDeg !== undefined ? { maxLocalAimDeg: params.maxLocalAimDeg } : {}),
      weapon: params.weapon,
      power: clampedPower,
      angleDeg: params.angleDeg,
      facing: params.facing,
      waveOffset: b * waveStride,
      burstDelaySec: b * transform.burstDelaySec,
      damageScale: transform.damageScale,
      radiusScale: transform.radiusScale,
      ...(params.launchedUnderwater ? { launchedUnderwater: true } : {}),
    });
    if (params.launchedUnderwater) {
      seeds.push(
        ...batch.map((seed) => ({
          ...seed,
          vx: seed.vx * UNDERWATER_LAUNCH_SPEED_MUL,
          vy: seed.vy * UNDERWATER_LAUNCH_SPEED_MUL,
          damage: Math.max(1, Math.round(seed.damage * UNDERWATER_LAUNCH_DAMAGE_MUL)),
          ...(seed.launchSpeed !== undefined
            ? { launchSpeed: seed.launchSpeed * UNDERWATER_LAUNCH_SPEED_MUL }
            : {}),
          launchedUnderwater: true,
        })),
      );
    } else {
      seeds.push(...batch);
    }
  }

  return seeds;
}
