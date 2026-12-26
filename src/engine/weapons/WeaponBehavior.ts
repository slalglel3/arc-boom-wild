import { computeMuzzlePose } from '../core/AimGeometry.js';
import type { Vec2 } from '../core/PhysicsConstants.js';
import { MAX_LAUNCH_SPEED, MIN_LAUNCH_SPEED } from '../core/PhysicsConstants.js';
import type { CraterDTO } from '../entities/Crater.js';
import type { HazardZoneDTO } from '../entities/HazardZone.js';
import type { TerrainMask } from '../terrain/TerrainMask.js';

export type TankId =
  | 'lion'
  | 'giraffe'
  | 'elephant'
  | 'turtle'
  | 'chameleon'
  | 'leopard'
  | 'eagle'
  | 'rhinoceros'
  | 'crocodile'
  | 'wolf'
  | 'mole'
  | 'shark';

export type AnimalTraitId = TankId;

export type WeaponSlot = 1 | 2;

export type WeaponBehaviorId =
  | 'standard'
  | 'ap'
  | 'crossover'
  | 'homing'
  | 'hazard'
  | 'orbital'
  | 'gravity'
  | 'emp_chain'
  | 'napalm'
  | 'gatling_rain'
  | 'seismic';

export interface ProjectileSeed {
  readonly id: string;
  readonly ownerSlotIndex: number;
  readonly tankId: TankId;
  readonly weaponSlot: WeaponSlot;
  readonly behaviorId: WeaponBehaviorId;
  readonly waveIndex: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly windFactor: number;
  readonly damage: number;
  readonly explosionRadius: number;
  readonly color: string;
  readonly trailColor: string;
  readonly launchDelaySec: number;
  readonly crossSign?: -1 | 0 | 1;
  readonly launchSpeed?: number;
  readonly launchedUnderwater?: boolean;
}

export interface DamageOutcome {
  readonly targetSlotIndex: number;
  readonly damage: number;
  readonly knockbackX: number;
  readonly knockbackY: number;
  readonly delayPenalty?: number;
  readonly killed: boolean;
}

export interface ImpactOutcome {
  readonly projectileId: string;
  readonly x: number;
  readonly y: number;
  readonly outOfBounds: boolean;
  readonly craters: readonly CraterDTO[];
  readonly damageEvents: readonly DamageOutcome[];
  readonly hazardCreated?: HazardZoneDTO;
}

export interface MutableProjectileKinematics {
  x: number;
  y: number;
  vx: number;
  vy: number;
  readonly initFacing: 1 | -1;
  readonly flightTimeSec: number;
  readonly seed: ProjectileSeed;
}

export interface CombatantTargetView {
  readonly slotIndex: number;
  readonly team: number;
  readonly alive: boolean;
  readonly hp: number;
  readonly bodyRadius: number;
  readonly burrowed?: boolean;
  readonly airborne?: boolean;
  getCenter(): Readonly<Vec2>;
  isHitByPoint(px: number, py: number): boolean;
}

export interface ProjectileBehaviorContext {
  readonly terrain: TerrainMask;
  readonly targets: readonly CombatantTargetView[];
  readonly wind: number;
  readonly suddenDeath: boolean;
}

export interface WeaponSpec {
  readonly slot: WeaponSlot;
  readonly name: string;
  readonly shortName: string;
  readonly description: string;
  readonly damage: number;
  readonly explosionRadius: number;
  readonly speedMultiplier: number;
  readonly windMultiplier: number;
  readonly delayCost: number;
  readonly projectileCount: number;
  readonly spreadAngleDeg: number;
  readonly sequentialBurst: boolean;
  readonly behavior: WeaponBehavior;
  readonly color: string;
  readonly trailColor: string;
}

export interface SeedBuildContext {
  readonly turnNumber: number;
  readonly shooterSlotIndex: number;
  readonly tankId: TankId;
  readonly tankWindFactor: number;
  readonly barrelPivotOffset: Vec2;
  readonly barrelLength: number;
  readonly shooterX: number;
  readonly shooterY: number;
  readonly shooterSlopeDeg?: number;
  readonly weapon: WeaponSpec;
  readonly power: number;
  readonly angleDeg: number;
  readonly facing: 1 | -1;
  readonly waveOffset: number;
  readonly burstDelaySec: number;
  readonly damageScale: number;
  readonly radiusScale: number;
  readonly launchedUnderwater?: boolean;
}

export interface WeaponBehavior {
  readonly id: WeaponBehaviorId;
  buildSeeds(ctx: SeedBuildContext): ProjectileSeed[];
  applyFlightForces(
    kin: MutableProjectileKinematics,
    state: Record<string, unknown>,
    dtSec: number,
    ctx: ProjectileBehaviorContext,
  ): number;
  onTerrainContact(
    state: Record<string, unknown>,
    isSolid: boolean,
    stepDistPx: number,
  ): 'explode' | 'penetrate' | 'clear';
  resolveImpact(
    seed: ProjectileSeed,
    hitX: number,
    hitY: number,
    outOfBounds: boolean,
    ctx: ProjectileBehaviorContext,
  ): ImpactOutcome;
}

export interface PostImpactEffects {
  readonly extraDamageEvents?: readonly DamageOutcome[];
  readonly hazardCreated?: HazardZoneDTO;
}

/**
 * Template base class for ballistic weapon strategies. Concrete weapon behaviors
 * override only the specific launch, flight, penetration, or impact hooks they specialize.
 */
export abstract class BaseBallisticBehavior implements WeaponBehavior {
  public abstract readonly id: WeaponBehaviorId;

  public buildSeeds(ctx: SeedBuildContext): ProjectileSeed[] {
    const clampedPower = Math.max(1, Math.min(100, ctx.power));
    const count = ctx.weapon.projectileCount;
    const centerIdx = (count - 1) / 2;
    const seeds: ProjectileSeed[] = [];

    for (let i = 0; i < count; i++) {
      const spreadOffset = (i - centerIdx) * ctx.weapon.spreadAngleDeg;
      const effAngle = Math.max(3, Math.min(88, ctx.angleDeg + spreadOffset));
      const muzzle = computeMuzzlePose(
        ctx.shooterX,
        ctx.shooterY,
        ctx.facing,
        effAngle,
        ctx.shooterSlopeDeg ?? 0,
        ctx.barrelPivotOffset,
        ctx.barrelLength,
        6,
      );
      const speedMul = this.getSpeedMultiplierForIndex(ctx, i, count, centerIdx);
      const speed =
        (MIN_LAUNCH_SPEED + (clampedPower / 100) * (MAX_LAUNCH_SPEED - MIN_LAUNCH_SPEED)) * speedMul;
      const crossSign = this.getCrossSignForIndex(i, centerIdx);

      const waveIndex = ctx.weapon.sequentialBurst ? ctx.waveOffset + i : ctx.waveOffset;
      const launchDelaySec = ctx.weapon.sequentialBurst
        ? ctx.burstDelaySec + i * (count >= 4 ? 0.11 : 0.22)
        : ctx.burstDelaySec;

      seeds.push({
        id: `t${ctx.turnNumber}_s${ctx.shooterSlotIndex}_w${ctx.waveOffset}_p${i}`,
        ownerSlotIndex: ctx.shooterSlotIndex,
        tankId: ctx.tankId,
        weaponSlot: ctx.weapon.slot,
        behaviorId: this.id,
        waveIndex,
        x: muzzle.x,
        y: muzzle.y,
        vx: Math.cos(muzzle.rad) * speed,
        vy: Math.sin(muzzle.rad) * speed,
        windFactor: ctx.tankWindFactor * ctx.weapon.windMultiplier,
        damage: Math.round(ctx.weapon.damage * ctx.damageScale),
        explosionRadius: Math.round(ctx.weapon.explosionRadius * ctx.radiusScale),
        color: ctx.weapon.color,
        trailColor: ctx.weapon.trailColor,
        launchDelaySec,
        ...(crossSign !== undefined ? { crossSign } : {}),
        launchSpeed: speed,
        ...(ctx.launchedUnderwater ? { launchedUnderwater: true } : {}),
      });
    }

    return seeds;
  }

  public applyFlightForces(
    _kin: MutableProjectileKinematics,
    _state: Record<string, unknown>,
    _dtSec: number,
    _ctx: ProjectileBehaviorContext,
  ): number {
    return 1;
  }

  public onTerrainContact(
    _state: Record<string, unknown>,
    isSolid: boolean,
    _stepDistPx: number,
  ): 'explode' | 'penetrate' | 'clear' {
    return isSolid ? 'explode' : 'clear';
  }

  public resolveImpact(
    seed: ProjectileSeed,
    hitX: number,
    hitY: number,
    outOfBounds: boolean,
    ctx: ProjectileBehaviorContext,
  ): ImpactOutcome {
    if (outOfBounds) {
      return {
        projectileId: seed.id,
        x: hitX,
        y: hitY,
        outOfBounds: true,
        craters: [],
        damageEvents: [],
      };
    }

    const craters = this.buildCraters(seed, hitX, hitY);
    const damageMultiplier = ctx.suddenDeath ? 1.5 : 1.0;
    const damageEvents: DamageOutcome[] = [];

    for (const target of ctx.targets) {
      if (!target.alive) continue;
      if (
        target.burrowed === true &&
        craters.every((c) => c.shape !== 'vertical_beam' && c.radius < 60)
      ) {
        continue;
      }
      const center = target.getCenter();
      const effRadius = seed.explosionRadius + target.bodyRadius + this.getRadiusPadding();
      const dist = this.computeEffectiveDistance(
        seed,
        hitX,
        hitY,
        center.x,
        center.y,
        target.bodyRadius,
      );

      if (dist > effRadius) continue;

      const minRatio = this.getMinDamageRatio();
      const ratio =
        dist <= 12 ? 1.0 : Math.max(minRatio, 1 - (dist - 12) / Math.max(1, effRadius - 12));
      const dmg = Math.max(12, Math.round(seed.damage * ratio * damageMultiplier));
      const knockback = this.computeKnockback(hitX, center.x, target.slotIndex, ratio);
      const delayPenalty = this.computeDelayPenalty(ratio);
      const killed = target.hp - dmg <= 0;

      damageEvents.push({
        targetSlotIndex: target.slotIndex,
        damage: dmg,
        knockbackX: knockback.x,
        knockbackY: knockback.y,
        ...(delayPenalty !== undefined ? { delayPenalty } : {}),
        killed,
      });
    }

    const post = this.collectPostImpactEffects(
      seed,
      hitX,
      hitY,
      damageMultiplier,
      damageEvents,
      ctx,
    );
    if (post.extraDamageEvents && post.extraDamageEvents.length > 0) {
      damageEvents.push(...post.extraDamageEvents);
    }

    return {
      projectileId: seed.id,
      x: hitX,
      y: hitY,
      outOfBounds: false,
      craters,
      damageEvents,
      ...(post.hazardCreated ? { hazardCreated: post.hazardCreated } : {}),
    };
  }

  protected getSpeedMultiplierForIndex(
    ctx: SeedBuildContext,
    index: number,
    count: number,
    centerIdx: number,
  ): number {
    if (count > 1 && !ctx.weapon.sequentialBurst) {
      return ctx.weapon.speedMultiplier * (1 + (index - centerIdx) * 0.03);
    }
    return ctx.weapon.speedMultiplier;
  }

  protected getCrossSignForIndex(_index: number, _centerIdx: number): -1 | 0 | 1 | undefined {
    return undefined;
  }

  protected getRadiusPadding(): number {
    return 6;
  }

  protected getMinDamageRatio(): number {
    return 0.22;
  }

  protected computeEffectiveDistance(
    _seed: ProjectileSeed,
    hitX: number,
    hitY: number,
    targetX: number,
    targetY: number,
    _targetBodyRadius: number,
  ): number {
    return Math.hypot(targetX - hitX, targetY - hitY);
  }

  protected computeKnockback(
    hitX: number,
    targetX: number,
    targetSlotIndex: number,
    ratio: number,
  ): Vec2 {
    const dx = targetX - hitX;
    const dir = dx === 0 ? (targetSlotIndex % 2 === 0 ? 1 : -1) : Math.sign(dx);
    return {
      x: dir * Math.round(14 * ratio),
      y: -Math.round(8 * ratio),
    };
  }

  protected computeDelayPenalty(_ratio: number): number | undefined {
    return undefined;
  }

  protected buildCraters(seed: ProjectileSeed, hitX: number, hitY: number): readonly CraterDTO[] {
    if (seed.explosionRadius <= 0) {
      return [];
    }
    return [{ x: hitX, y: hitY, radius: seed.explosionRadius, shape: 'circle' }];
  }

  protected collectPostImpactEffects(
    _seed: ProjectileSeed,
    _hitX: number,
    _hitY: number,
    _damageMultiplier: number,
    _primaryEvents: readonly DamageOutcome[],
    _ctx: ProjectileBehaviorContext,
  ): PostImpactEffects {
    return {};
  }
}
