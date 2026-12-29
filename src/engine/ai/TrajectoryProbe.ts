import type { ImpactIntent } from '../core/DamageIntent.js';
import { MAX_FLIGHT_SEC, SIM_DT } from '../core/PhysicsConstants.js';
import type { Vec2 } from '../core/PhysicsConstants.js';
import { Projectile } from '../entities/Projectile.js';
import type { ReadonlyTerrainView } from '../terrain/TerrainMask.js';
import { getWeaponBehavior } from '../weapons/behaviors/index.js';
import type {
  CombatantTargetView,
  ProjectileBehaviorContext,
  ProjectileSeed,
} from '../weapons/WeaponBehavior.js';

export interface TrajectoryProbeResult {
  readonly path: readonly Vec2[];
  readonly impact: ImpactIntent;
}

/**
 * Simulates a single projectile trajectory using the real Projectile entity
 * and fixed SIM_DT steps with zero duplicated physics logic.
 */
export function simulateProjectileProbe(
  seed: ProjectileSeed,
  terrain: ReadonlyTerrainView,
  targets: readonly CombatantTargetView[],
  wind: number,
  suddenDeath: boolean,
): TrajectoryProbeResult {
  const projectile = new Projectile(seed);
  const path: Vec2[] = [projectile.getPosition()];
  const ctx: ProjectileBehaviorContext = {
    terrain,
    targets,
    wind,
    suddenDeath,
  };

  const maxSteps = Math.ceil(MAX_FLIGHT_SEC / SIM_DT) + 10;
  for (let step = 0; step < maxSteps; step++) {
    const res = projectile.step(SIM_DT, ctx, null, true);
    path.push(projectile.getPosition());
    if (res.impactedNow && res.impact) {
      return { path, impact: res.impact };
    }
  }

  const fallbackImpact = projectile.getImpact();
  if (fallbackImpact) {
    return { path, impact: fallbackImpact };
  }

  const finalPos = projectile.getPosition();
  const behavior = getWeaponBehavior(seed.behaviorId);
  return {
    path,
    impact: behavior.resolveImpact(seed, finalPos.x, finalPos.y, true, ctx),
  };
}
