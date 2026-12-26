import {
  GRAVITY,
  MAX_FLIGHT_SEC,
  WATER_DRAG_X,
  WATER_DRAG_Y,
  WATER_GRAVITY,
  WIND_ACCEL_PER_UNIT,
} from '../core/PhysicsConstants.js';
import type { Vec2 } from '../core/PhysicsConstants.js';
import type {
  ImpactOutcome,
  MutableProjectileKinematics,
  ProjectileBehaviorContext,
  ProjectileSeed,
  WeaponBehavior,
} from '../weapons/WeaponBehavior.js';
import { getWeaponBehavior } from '../weapons/behaviors/index.js';
import type { Tank } from './Tank.js';

export interface LiveProjectileView {
  readonly seed: ProjectileSeed;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly launched: boolean;
  readonly impacted: boolean;
  isInWater(): boolean;
}

export interface ProjectileStepResult {
  readonly launchedNow: boolean;
  readonly impactedNow: boolean;
  readonly enteredWaterNow: boolean;
  readonly impact: ImpactOutcome | null;
}

/**
 * Stateful ballistic projectile entity delegating weapon-specific flight,
 * terrain contact, and impact behavior to its injected WeaponBehavior strategy.
 */
export class Projectile {
  private readonly seed: ProjectileSeed;
  private readonly behavior: WeaponBehavior;
  private readonly behaviorState: Record<string, unknown> = {};
  private readonly initFacing: 1 | -1;

  private x: number;
  private y: number;
  private vx: number;
  private vy: number;
  private ageSec = 0;
  private flightTimeSec = 0;
  private launched = false;
  private impacted = false;
  private inWater = false;
  public readonly launchedUnderwater: boolean;
  private impact: ImpactOutcome | null = null;

  constructor(seed: ProjectileSeed, behavior?: WeaponBehavior) {
    this.seed = seed;
    this.behavior = behavior ?? getWeaponBehavior(seed.behaviorId);
    this.x = seed.x;
    this.y = seed.y;
    this.vx = seed.vx;
    this.vy = seed.vy;
    this.initFacing = seed.vx >= 0 ? 1 : -1;
    this.launchedUnderwater = Boolean(seed.launchedUnderwater);
    this.inWater = this.launchedUnderwater;
  }

  private checkPointCollision(
    px: number,
    py: number,
    stepLength: number,
    elapsedSec: number,
    ctx: ProjectileBehaviorContext,
  ): { hit: boolean; outOfBounds: boolean } {
    if (px < -40 || px > ctx.terrain.width + 40 || py > ctx.terrain.height + 24) {
      return { hit: true, outOfBounds: true };
    }

    const solidHere = py >= 0 && ctx.terrain.isSolidWorld(px, py);
    const contact = this.behavior.onTerrainContact(this.behaviorState, solidHere, stepLength);
    if (contact === 'explode') {
      return { hit: true, outOfBounds: false };
    }

    for (const target of ctx.targets) {
      if (!target.alive) continue;
      if (target.slotIndex === this.seed.ownerSlotIndex && elapsedSec < 0.09) continue;
      if (target.isHitByPoint(px, py)) {
        return { hit: true, outOfBounds: false };
      }
    }

    return { hit: false, outOfBounds: false };
  }

  private sweepBarrelLaunch(ctx: ProjectileBehaviorContext, ownerTank: Tank | null): boolean {
    if (!ownerTank || !ownerTank.alive) {
      return false;
    }

    const muzzle = ownerTank.getMuzzleWorldPosition();
    const barrelDist = Math.hypot(this.seed.x - muzzle.pivotX, this.seed.y - muzzle.pivotY);
    const muzzleDist = Math.hypot(muzzle.x - muzzle.pivotX, muzzle.y - muzzle.pivotY);
    if (barrelDist > muzzleDist + 14) {
      return false;
    }

    const barrelSteps = Math.max(2, Math.ceil(barrelDist / 1.25));
    const stepLen = barrelDist / barrelSteps;
    for (let i = 1; i <= barrelSteps; i++) {
      const frac = i / barrelSteps;
      const bx = muzzle.pivotX + (this.seed.x - muzzle.pivotX) * frac;
      const by = muzzle.pivotY + (this.seed.y - muzzle.pivotY) * frac;
      const res = this.checkPointCollision(bx, by, stepLen, 0, ctx);
      if (res.hit) {
        this.x = bx;
        this.y = by;
        this.impacted = true;
        this.impact = this.behavior.resolveImpact(this.seed, bx, by, res.outOfBounds, ctx);
        return true;
      }
    }

    return false;
  }

  public step(
    dt: number,
    ctx: ProjectileBehaviorContext,
    ownerTank: Tank | null,
    ignoreLaunchDelay = false,
  ): ProjectileStepResult {
    if (this.impacted) {
      return { launchedNow: false, impactedNow: false, enteredWaterNow: false, impact: null };
    }

    if (!ignoreLaunchDelay && !this.launched) {
      if (this.ageSec + 1e-6 < this.seed.launchDelaySec) {
        this.ageSec += dt;
        return { launchedNow: false, impactedNow: false, enteredWaterNow: false, impact: null };
      }
    }
    this.ageSec += dt;

    let launchedNow = false;
    if (!this.launched) {
      this.launched = true;
      launchedNow = true;
      if (this.sweepBarrelLaunch(ctx, ownerTank)) {
        return {
          launchedNow: true,
          impactedNow: true,
          enteredWaterNow: false,
          impact: this.impact,
        };
      }
    }

    this.flightTimeSec += dt;
    const kin: MutableProjectileKinematics = {
      x: this.x,
      y: this.y,
      vx: this.vx,
      vy: this.vy,
      initFacing: this.initFacing,
      flightTimeSec: this.flightTimeSec,
      seed: this.seed,
    };

    const gravScale = this.behavior.applyFlightForces(kin, this.behaviorState, dt, ctx);
    this.x = kin.x;
    this.y = kin.y;

    let enteredWaterNow = false;
    const inWaterNow = ctx.terrain.isWaterWorld(this.x, this.y);
    if (inWaterNow) {
      if (!this.inWater) {
        this.inWater = true;
        if (!this.launchedUnderwater) {
          enteredWaterNow = true;
        }
      }
      this.vx = kin.vx * Math.exp(-WATER_DRAG_X * dt);
      this.vy = kin.vy * Math.exp(-WATER_DRAG_Y * dt) + WATER_GRAVITY * dt;
    } else {
      if (this.inWater && this.y < ctx.terrain.waterLevelY) {
        this.inWater = false;
      }
      this.vx = kin.vx + ctx.wind * WIND_ACCEL_PER_UNIT * this.seed.windFactor * dt;
      this.vy = kin.vy + GRAVITY * gravScale * dt;
    }

    const frameDist = Math.hypot(this.vx * dt, this.vy * dt);
    const subSteps = Math.max(2, Math.ceil(frameDist / 1.25));
    const subDt = dt / subSteps;
    const subDist = frameDist / subSteps;

    for (let sub = 0; sub < subSteps; sub++) {
      this.x += this.vx * subDt;
      this.y += this.vy * subDt;
      const res = this.checkPointCollision(this.x, this.y, subDist, this.flightTimeSec, ctx);
      if (res.hit) {
        this.impacted = true;
        this.impact = this.behavior.resolveImpact(
          this.seed,
          this.x,
          this.y,
          res.outOfBounds,
          ctx,
        );
        return { launchedNow, impactedNow: true, enteredWaterNow, impact: this.impact };
      }
    }

    if (this.flightTimeSec >= MAX_FLIGHT_SEC) {
      this.impacted = true;
      this.impact = this.behavior.resolveImpact(this.seed, this.x, this.y, true, ctx);
      return { launchedNow, impactedNow: true, enteredWaterNow, impact: this.impact };
    }

    return { launchedNow, impactedNow: false, enteredWaterNow, impact: null };
  }

  public toLiveView(): LiveProjectileView {
    return {
      seed: this.seed,
      x: this.x,
      y: this.y,
      vx: this.vx,
      vy: this.vy,
      launched: this.launched,
      impacted: this.impacted,
      isInWater: () => this.inWater,
    };
  }

  public getSeed(): ProjectileSeed {
    return this.seed;
  }

  public isInWater(): boolean {
    return this.inWater;
  }

  public isImpacted(): boolean {
    return this.impacted;
  }

  public getImpact(): ImpactOutcome | null {
    return this.impact;
  }

  public getFlightTimeSec(): number {
    return this.flightTimeSec;
  }

  public getPosition(): Readonly<Vec2> {
    return { x: this.x, y: this.y };
  }
}
