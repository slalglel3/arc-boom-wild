import {
  DEFAULT_MAX_LOCAL_AIM_DEG,
  MAX_CHASSIS_TILT_DEG,
  computeChassisTiltDeg,
  computeChassisTiltRad,
  computeMuzzlePose,
  computeWorldAimDeg,
  computeWorldAimRad,
} from '../core/AimGeometry.js';
import type { MuzzlePose } from '../core/AimGeometry.js';
import { TANK_GRAVITY, TANK_MAX_FALL_SPEED } from '../core/PhysicsConstants.js';
import type { Vec2 } from '../core/PhysicsConstants.js';
import type { GroundProbe, TerrainMask } from '../terrain/TerrainMask.js';
import type { CombatantTargetView, TankId, WeaponSlot } from '../weapons/WeaponBehavior.js';

export type { MuzzlePose } from '../core/AimGeometry.js';

export type AiDifficulty = 'easy' | 'normal' | 'hard';
export type CombatantKind = 'human' | 'ai';

export interface TankChassisSpec {
  readonly id: TankId;
  readonly name: string;
  readonly title: string;
  readonly accentColor: string;
  readonly maxHp: number;
  readonly moveSpeed: number;
  readonly fuelMax: number;
  readonly climbAngleDeg: number;
  readonly baseDelay: number;
  readonly windFactor: number;
  readonly barrelPivotOffset: Vec2;
  readonly barrelLength: number;
  readonly bodyRadius: number;
  readonly maxLocalAimDeg?: number;
  readonly spawnDomain?: 'land' | 'water';
  readonly canSurviveWater?: boolean;
}

export interface CombatantConfig {
  readonly slotIndex: number;
  readonly id: string;
  readonly name: string;
  readonly kind: CombatantKind;
  readonly aiDifficulty: AiDifficulty;
  readonly tankId: TankId;
  readonly team: number;
  readonly color: string;
}

export interface ReadonlyTankView {
  readonly slotIndex: number;
  readonly id: string;
  readonly name: string;
  readonly kind: CombatantKind;
  readonly aiDifficulty: AiDifficulty;
  readonly tankId: TankId;
  readonly team: number;
  readonly color: string;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly facing: 1 | -1;
  readonly aimAngleDeg: number;
  readonly aimRevision: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly alive: boolean;
  readonly deathReason?: 'hp' | 'bungee' | 'drown';
  readonly delay: number;
  readonly fuel: number;
  readonly fuelMax: number;
  readonly lastPower: number | null;
  readonly selectedWeapon: WeaponSlot;
  readonly kills: number;
  readonly damageDealt: number;
  readonly slopeDeg: number;
  readonly bodyRadius: number;
  readonly defenseMode: boolean;
  readonly stealthed: boolean;
  readonly airborne: boolean;
  readonly flightStartY: number | null;
  readonly burrowed: boolean;
  readonly burrowTurns: number;
  readonly submerged: boolean;
  readonly bleedTurns: number;
  readonly bleedDamagePerTurn: number;
  readonly wolfGauge: number;
}

export interface TankSnapshotDTO {
  readonly slotIndex: number;
  readonly id: string;
  readonly name: string;
  readonly kind: CombatantKind;
  readonly aiDifficulty: AiDifficulty;
  readonly tankId: TankId;
  readonly team: number;
  readonly color: string;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly facing: 1 | -1;
  readonly aimAngleDeg: number;
  readonly aimRevision: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly alive: boolean;
  readonly deathReason?: 'hp' | 'bungee' | 'drown';
  readonly delay: number;
  readonly fuel: number;
  readonly fuelMax: number;
  readonly lastPower: number | null;
  readonly selectedWeapon: WeaponSlot;
  readonly kills: number;
  readonly damageDealt: number;
  readonly slopeDeg: number;
  readonly defenseMode?: boolean;
  readonly stealthed?: boolean;
  readonly airborne?: boolean;
  readonly flightStartY?: number | null;
  readonly burrowed?: boolean;
  readonly burrowTurns?: number;
  readonly submerged?: boolean;
  readonly bleedTurns?: number;
  readonly bleedDamagePerTurn?: number;
  readonly wolfGauge?: number;
  readonly lastDisplacedBySlotIndex?: number | null;
}

export interface TankSyncPatch {
  readonly x?: number;
  readonly y?: number;
  readonly facing?: 1 | -1;
  readonly aimAngleDeg?: number;
  readonly slopeDeg?: number;
  readonly fuelRemaining?: number;
  readonly vx?: number;
  readonly vy?: number;
  readonly airborne?: boolean;
  readonly burrowed?: boolean;
  readonly submerged?: boolean;
  readonly stealthed?: boolean;
  readonly defenseMode?: boolean;
  readonly hp?: number;
  readonly alive?: boolean;
  readonly deathReason?: 'hp' | 'bungee' | 'drown';
}

export interface TankMoveOutcome {
  readonly moved: boolean;
  readonly settled: boolean;
  readonly bungeeKilled: boolean;
}

export interface DamageApplied {
  readonly actualDamage: number;
  readonly killed: boolean;
  readonly remainingHp: number;
}

export interface GravityStepResult {
  readonly falling: boolean;
  readonly landed: boolean;
  readonly bungeeKilled: boolean;
  readonly fallDistancePx?: number;
}

/**
 * Rich Tank domain entity encapsulating chassis kinematics, hitbox/muzzle geometry,
 * aim revision tracking, fuel/climbing, gravity settling, and snapshot serialization.
 */
export class Tank implements CombatantTargetView {
  public static readonly MAX_CHASSIS_TILT_DEG = MAX_CHASSIS_TILT_DEG;
  private static readonly HITBOX_CENTER_OFFSET_Y = 15;

  public readonly slotIndex: number;
  public readonly id: string;
  public readonly name: string;
  public readonly kind: CombatantKind;
  public readonly aiDifficulty: AiDifficulty;
  public readonly tankId: TankId;
  public readonly team: number;
  public readonly color: string;
  public readonly bodyRadius: number;
  public readonly maxHp: number;
  public readonly fuelMax: number;

  private readonly chassis: TankChassisSpec;
  private _x: number;
  private _y: number;
  private _vx = 0;
  private _vy = 0;
  private _facing: 1 | -1;
  private _aimAngleDeg: number;
  private _aimRevision = 0;
  private _hp: number;
  private _alive = true;
  private _deathReason: 'hp' | 'bungee' | 'drown' | undefined;
  private _delay: number;
  private _fuel: number;
  private _lastPower: number | null = null;
  private _selectedWeapon: WeaponSlot = 1;
  private _kills = 0;
  private _damageDealt = 0;
  private _slopeDeg: number;
  private _defenseMode = false;
  private _stealthed = false;
  private _airborne = false;
  private _flightStartY: number | null = null;
  private _burrowed = false;
  private _burrowTurns = 0;
  private _submerged = false;
  private _bleedTurns = 0;
  private _bleedDamagePerTurn = 0;
  private _wolfGauge = 0;
  private _lastDisplacedBySlotIndex: number | null = null;

  constructor(
    config: CombatantConfig,
    chassis: TankChassisSpec,
    spawn: {
      x: number;
      y: number;
      facing: 1 | -1;
      slopeDeg?: number;
      initialDelay?: number;
      aimAngleDeg?: number;
      submerged?: boolean;
    },
  ) {
    this.slotIndex = config.slotIndex;
    this.id = config.id;
    this.name = config.name;
    this.kind = config.kind;
    this.aiDifficulty = config.aiDifficulty;
    this.tankId = config.tankId;
    this.team = config.team;
    this.color = config.color;
    this.chassis = chassis;
    this.bodyRadius = chassis.bodyRadius;
    this.maxHp = chassis.maxHp;
    this.fuelMax = chassis.fuelMax;

    this._x = spawn.x;
    this._y = spawn.y;
    this._facing = spawn.facing;
    this._aimAngleDeg = Math.max(
      5,
      Math.min(this.getMaxLocalAimDeg(), Math.round(spawn.aimAngleDeg ?? 35)),
    );
    this._hp = chassis.maxHp;
    this._delay = spawn.initialDelay ?? chassis.baseDelay;
    this._fuel = chassis.fuelMax;
    this._slopeDeg = spawn.slopeDeg ?? 0;
    this._submerged = spawn.submerged ?? false;
  }

  public static computeChassisTiltDeg(slopeDeg: number): number {
    return computeChassisTiltDeg(slopeDeg);
  }

  public static computeChassisTiltRad(slopeDeg: number): number {
    return computeChassisTiltRad(slopeDeg);
  }

  public static computeAimRad(
    facing: 1 | -1,
    aimAngleDeg: number,
    slopeDeg = 0,
    maxLocalAimDeg = DEFAULT_MAX_LOCAL_AIM_DEG,
  ): number {
    return computeWorldAimRad(facing, aimAngleDeg, slopeDeg, maxLocalAimDeg);
  }

  public static computeWorldAimDeg(
    facing: 1 | -1,
    aimAngleDeg: number,
    slopeDeg = 0,
    maxLocalAimDeg = DEFAULT_MAX_LOCAL_AIM_DEG,
  ): number {
    return computeWorldAimDeg(facing, aimAngleDeg, slopeDeg, maxLocalAimDeg);
  }

  public static computeMuzzlePose(
    x: number,
    y: number,
    facing: 1 | -1,
    aimAngleDeg: number,
    slopeDeg: number,
    barrelPivotOffset: Vec2,
    barrelLength: number,
    muzzleExtraPx = 4,
    maxLocalAimDeg = DEFAULT_MAX_LOCAL_AIM_DEG,
  ): MuzzlePose {
    return computeMuzzlePose(
      x,
      y,
      facing,
      aimAngleDeg,
      slopeDeg,
      barrelPivotOffset,
      barrelLength,
      muzzleExtraPx,
      maxLocalAimDeg,
    );
  }

  public get x(): number {
    return this._x;
  }

  public get y(): number {
    return this._y;
  }

  public get vx(): number {
    return this._vx;
  }

  public get vy(): number {
    return this._vy;
  }

  public get facing(): 1 | -1 {
    return this._facing;
  }

  public get aimAngleDeg(): number {
    return this._aimAngleDeg;
  }

  public get aimRevision(): number {
    return this._aimRevision;
  }

  public get hp(): number {
    return this._hp;
  }

  public get alive(): boolean {
    return this._alive;
  }

  public get deathReason(): 'hp' | 'bungee' | 'drown' | undefined {
    return this._deathReason;
  }

  public get delay(): number {
    return this._delay;
  }

  public get fuel(): number {
    return this._fuel;
  }

  public get lastPower(): number | null {
    return this._lastPower;
  }

  public get selectedWeapon(): WeaponSlot {
    return this._selectedWeapon;
  }

  public get kills(): number {
    return this._kills;
  }

  public get damageDealt(): number {
    return this._damageDealt;
  }

  public get slopeDeg(): number {
    return this._slopeDeg;
  }

  public get chassisSpec(): TankChassisSpec {
    return this.chassis;
  }

  public get defenseMode(): boolean {
    return this._defenseMode;
  }

  public get stealthed(): boolean {
    return this._stealthed;
  }

  public get airborne(): boolean {
    return this._airborne;
  }

  public get flightStartY(): number | null {
    return this._flightStartY;
  }

  public get burrowed(): boolean {
    return this._burrowed;
  }

  public get burrowTurns(): number {
    return this._burrowTurns;
  }

  public get submerged(): boolean {
    return this._submerged;
  }

  public get bleedTurns(): number {
    return this._bleedTurns;
  }

  public get bleedDamagePerTurn(): number {
    return this._bleedDamagePerTurn;
  }

  public get wolfGauge(): number {
    return this._wolfGauge;
  }

  public get lastDisplacedBySlotIndex(): number | null {
    return this._lastDisplacedBySlotIndex;
  }

  public markDisplacedBy(slotIndex: number | null): void {
    this._lastDisplacedBySlotIndex = slotIndex;
  }

  public clearLastDisplacedBy(): void {
    this._lastDisplacedBySlotIndex = null;
  }

  public addWolfGauge(amount: number): number {
    this._wolfGauge = Math.max(0, Math.min(100, this._wolfGauge + amount));
    return this._wolfGauge;
  }

  public resetWolfGauge(): void {
    this._wolfGauge = 0;
  }

  public getMaxLocalAimDeg(): number {
    return this.chassis.maxLocalAimDeg ?? 85;
  }

  public setDefenseMode(active: boolean): void {
    this._defenseMode = active;
  }

  public setStealthed(active: boolean): void {
    this._stealthed = active;
  }

  public setAirborne(active: boolean): void {
    if (active && !this._airborne) {
      this._flightStartY = this._y;
    } else if (!active && this._airborne) {
      this._flightStartY = this._y;
    }
    this._airborne = active;
  }

  public setBurrowed(active: boolean): void {
    this._burrowed = active;
  }

  public incrementBurrowTurns(): void {
    this._burrowTurns += 1;
  }

  public resetBurrowTurns(): void {
    this._burrowTurns = 0;
  }

  public setSubmerged(active: boolean): void {
    this._submerged = active;
  }

  public applyBleed(turns: number, damagePerTurn: number): void {
    this._bleedTurns = Math.max(0, turns);
    this._bleedDamagePerTurn = Math.max(0, damagePerTurn);
  }

  public tickBleed(): { damage: number; killed: boolean } {
    if (!this._alive || this._bleedTurns <= 0) {
      return { damage: 0, killed: false };
    }
    const dmg = Math.max(0, this._bleedDamagePerTurn);
    this._bleedTurns = Math.max(0, this._bleedTurns - 1);
    if (this._bleedTurns === 0) {
      this._bleedDamagePerTurn = 0;
    }
    const res = this.applyDamage(dmg);
    return { damage: res.actualDamage, killed: res.killed };
  }

  public setPosition(x: number, y: number, terrain?: TerrainMask): void {
    if (terrain) {
      this._x = Math.max(20, Math.min(terrain.width - 20, x));
      this._y = Math.max(0, Math.min(terrain.height + 30, y));
      this._slopeDeg = this._airborne || this._submerged ? 0 : terrain.computeSlopeDeg(this._x, this._y);
    } else {
      this._x = x;
      this._y = y;
    }
  }

  public getCenter(): Readonly<Vec2> {
    return {
      x: this._x,
      y: this._y - Tank.HITBOX_CENTER_OFFSET_Y,
    };
  }

  public getMuzzleWorldPosition(
    overrideFacing?: 1 | -1,
    overrideAngleDeg?: number,
    overrideSlopeDeg?: number,
  ): MuzzlePose {
    return Tank.computeMuzzlePose(
      this._x,
      this._y,
      overrideFacing ?? this._facing,
      overrideAngleDeg ?? this._aimAngleDeg,
      overrideSlopeDeg ?? this._slopeDeg,
      this.chassis.barrelPivotOffset,
      this.chassis.barrelLength,
      4,
      this.getMaxLocalAimDeg(),
    );
  }

  public isHitByPoint(px: number, py: number): boolean {
    const center = this.getCenter();
    const dx = px - center.x;
    const dy = py - center.y;
    const rx = this.bodyRadius + 3;
    const ry = Math.max(14, this.bodyRadius * 0.85);
    return (dx / rx) * (dx / rx) + (dy / ry) * (dy / ry) <= 1;
  }

  public canClimb(
    terrain: TerrainMask,
    nextX: number,
    dir: -1 | 1,
    stepRunPx: number,
  ): GroundProbe {
    const effectiveClimbDeg = this._defenseMode
      ? Math.min(this.chassis.climbAngleDeg, 25)
      : this.chassis.climbAngleDeg;
    const maxClimbPx = stepRunPx * Math.tan((effectiveClimbDeg * Math.PI) / 180) + 4;
    return terrain.findGroundedY(
      nextX,
      this._y,
      maxClimbPx,
      effectiveClimbDeg,
      dir,
      stepRunPx,
    );
  }

  public move(terrain: TerrainMask, dir: -1 | 1, dtSec: number): TankMoveOutcome {
    if (!this._alive) {
      return { moved: false, settled: false, bungeeKilled: false };
    }

    this._facing = dir;
    if (this._fuel <= 0) {
      return { moved: false, settled: false, bungeeKilled: false };
    }

    const effectiveSpeed = this._defenseMode
      ? this.chassis.moveSpeed * 0.4
      : this.chassis.moveSpeed;
    const stepDx = dir * effectiveSpeed * Math.min(0.1, Math.max(0.01, dtSec));
    const stepRunPx = Math.abs(stepDx);
    const nextX = Math.max(24, Math.min(terrain.width - 24, this._x + stepDx));

    if (this._submerged) {
      const clampedY = Math.max(terrain.waterLevelY, Math.min(terrain.height - 16, this._y));
      // Prevent shark from swimming into solid terrain/rocks
      if (
        terrain.isSolidWorld(nextX, clampedY) ||
        terrain.isSolidWorld(nextX, Math.max(0, clampedY - 10))
      ) {
        return { moved: false, settled: false, bungeeKilled: false };
      }
      this._x = nextX;
      this._y = clampedY;
      this._slopeDeg = 0;
      this._fuel = Math.max(0, this._fuel - stepRunPx * 0.45);
      return { moved: true, settled: false, bungeeKilled: false };
    }

    if (this._burrowed) {
      const clampedY = Math.min(terrain.height - 20, this._y);
      const hasSolidSupport =
        terrain.isSolidWorld(nextX, clampedY) ||
        terrain.isSolidWorld(nextX, Math.max(0, clampedY - 12));
      if (!hasSolidSupport || terrain.isWaterWorld(nextX, clampedY)) {
        return { moved: false, settled: false, bungeeKilled: false };
      }
      this._x = nextX;
      this._y = clampedY;
      this._slopeDeg = 0;
      this._fuel = Math.max(0, this._fuel - stepRunPx * 0.45);
      return { moved: true, settled: false, bungeeKilled: false };
    }

    if (this._airborne) {
      this._x = nextX;
      this._slopeDeg = 0;
      this._fuel = Math.max(0, this._fuel - stepRunPx * 0.45);
      return { moved: true, settled: false, bungeeKilled: false };
    }

    const probe = this.canClimb(terrain, nextX, dir, stepRunPx);
    if (probe.grounded) {
      const movedDist = Math.hypot(nextX - this._x, probe.y - this._y);
      this._x = nextX;
      this._y = probe.y;
      this._slopeDeg = probe.slopeDeg;
      this._fuel = Math.max(0, this._fuel - movedDist * 0.45);
      return { moved: true, settled: false, bungeeKilled: false };
    }

    if (
      terrain.isSolidWorld(nextX, Math.max(0, this._y - 14)) ||
      terrain.isSolidWorld(nextX, Math.max(0, this._y - 22))
    ) {
      return { moved: false, settled: false, bungeeKilled: false };
    }

    const dropSurface = terrain.findSurfaceBelow(nextX, Math.max(0, this._y - 2));
    if (dropSurface === null || dropSurface > this._y) {
      this._x = nextX;
      this._fuel = Math.max(0, this._fuel - stepRunPx * 0.45);
      if (this._flightStartY === null) {
        this._flightStartY = this._y;
      }
      this._vy = Math.max(this._vy, 12);
      return { moved: true, settled: false, bungeeKilled: false };
    }

    return { moved: false, settled: false, bungeeKilled: false };
  }

  public moveVertical(terrain: TerrainMask, dirY: -1 | 1, dtSec: number): TankMoveOutcome {
    if (!this._alive || !this._airborne || this._fuel <= 0) {
      return { moved: false, settled: false, bungeeKilled: false };
    }
    const stepDy = dirY * this.chassis.moveSpeed * 0.9 * Math.min(0.1, Math.max(0.01, dtSec));
    const nextY = Math.max(48, Math.min(terrain.height - 24, this._y + stepDy));
    if (Math.abs(nextY - this._y) < 0.05) {
      return { moved: false, settled: false, bungeeKilled: false };
    }
    if (dirY === 1 && terrain.isSolidWorld(this._x, nextY)) {
      return { moved: false, settled: false, bungeeKilled: false };
    }
    const movedDist = Math.abs(nextY - this._y);
    this._y = nextY;
    this._slopeDeg = 0;
    this._fuel = Math.max(0, this._fuel - movedDist * 0.45);
    return { moved: true, settled: false, bungeeKilled: false };
  }

  public setAim(updates: {
    facing?: 1 | -1;
    aimAngleDeg?: number;
    weaponSlot?: WeaponSlot;
    aimRevision?: number;
  }): boolean {
    if (!this._alive) {
      return false;
    }
    if (updates.aimRevision !== undefined) {
      if (updates.aimRevision <= this._aimRevision) {
        return false;
      }
      this._aimRevision = updates.aimRevision;
    }

    if (updates.facing !== undefined) {
      this._facing = updates.facing;
    }
    if (updates.aimAngleDeg !== undefined && !this._airborne) {
      this._aimAngleDeg = Math.max(
        5,
        Math.min(this.getMaxLocalAimDeg(), Math.round(updates.aimAngleDeg)),
      );
    }
    if (updates.weaponSlot !== undefined) {
      this._selectedWeapon = updates.weaponSlot;
    }
    return true;
  }

  public applyDamage(rawDamage: number, delayPenalty?: number): DamageApplied {
    if (!this._alive) {
      return { actualDamage: 0, killed: false, remainingHp: this._hp };
    }

    const dmg = this._defenseMode
      ? Math.max(0, Math.round(rawDamage * 0.4))
      : Math.max(0, rawDamage);
    const actualDamage = Math.min(this._hp, dmg);
    this._hp = Math.max(0, this._hp - dmg);

    if (delayPenalty && this._hp > 0) {
      this._delay += delayPenalty;
    }

    let killed = false;
    if (this._hp <= 0) {
      this._alive = false;
      this._deathReason = 'hp';
      killed = true;
    }

    return { actualDamage, killed, remainingHp: this._hp };
  }

  public applyKnockback(
    terrain: TerrainMask,
    knockbackX: number,
    knockbackY: number,
    sourceSlotIndex?: number | null,
  ): void {
    if (!this._alive) {
      return;
    }
    if (
      sourceSlotIndex !== undefined &&
      sourceSlotIndex !== null &&
      sourceSlotIndex !== this.slotIndex
    ) {
      this._lastDisplacedBySlotIndex = sourceSlotIndex;
    }
    const targetX = Math.max(20, Math.min(terrain.width - 20, this._x + knockbackX));
    const deltaX = targetX - this._x;
    const probeY = Math.max(0, this._y - 16);
    if (Math.abs(deltaX) > 0) {
      const stepPx = 2;
      const dir = Math.sign(deltaX);
      const totalDist = Math.abs(deltaX);
      let safeX = this._x;
      for (let dist = stepPx; dist < totalDist; dist += stepPx) {
        const testX = this._x + dir * dist;
        if (terrain.isSolidWorld(testX, probeY)) {
          break;
        }
        safeX = testX;
      }
      if (
        Math.abs(safeX - this._x) + stepPx >= totalDist &&
        !terrain.isSolidWorld(targetX, probeY)
      ) {
        safeX = targetX;
      }
      this._x = safeX;
    }
    if (knockbackY < 0) {
      let ceilingBlocked = false;
      for (let offsetY = 24; offsetY <= 34; offsetY += 2) {
        if (terrain.isSolidWorld(this._x, Math.max(0, this._y - offsetY))) {
          ceilingBlocked = true;
          break;
        }
      }
      if (!ceilingBlocked) {
        this._flightStartY = this._flightStartY ?? this._y;
        this._vy = Math.min(this._vy, knockbackY * 14);
      }
    }
  }

  public isGravitySettled(terrain: TerrainMask): boolean {
    if (!this._alive || this._airborne || this._burrowed || this._submerged) {
      return true;
    }
    if (this._vy !== 0) {
      return false;
    }
    const surface = terrain.findSurfaceBelow(this._x, Math.max(0, this._y - 6));
    const targetY = surface !== null ? surface : terrain.height + 32;
    return this._y >= targetY - 1.5;
  }

  public stepGravity(terrain: TerrainMask, dtSec: number): GravityStepResult {
    if (!this._alive || this._airborne || this._burrowed || this._submerged) {
      return { falling: false, landed: false, bungeeKilled: false };
    }

    const surface = terrain.findSurfaceBelow(this._x, Math.max(0, this._y - 6));
    const targetY = surface !== null ? surface : terrain.height + 32;

    if (this._y < targetY - 1.5 || this._vy !== 0) {
      this._vy = Math.min(TANK_MAX_FALL_SPEED, this._vy + TANK_GRAVITY * dtSec);
      this._y += this._vy * dtSec;
      this._slopeDeg *= Math.max(0, 1 - dtSec * 5);

      if (
        !this.chassis.canSurviveWater &&
        this._y >= terrain.waterLevelY + 12 &&
        terrain.isWaterWorld(this._x, this._y)
      ) {
        const fallDistancePx =
          this._flightStartY !== null ? Math.max(0, this._y - this._flightStartY) : undefined;
        this._flightStartY = null;
        this._vy = 0;
        this._hp = 0;
        this._alive = false;
        this._deathReason = 'drown';
        return {
          falling: false,
          landed: true,
          bungeeKilled: true,
          ...(fallDistancePx !== undefined ? { fallDistancePx } : {}),
        };
      }

      if (this._y >= targetY) {
        this._y = targetY;
        this._vy = 0;
        const fallDistancePx =
          this._flightStartY !== null ? Math.max(0, this._y - this._flightStartY) : undefined;
        this._flightStartY = null;
        if (targetY >= terrain.height - 8) {
          this._y = terrain.height + 30;
          this._hp = 0;
          this._alive = false;
          this._deathReason = 'bungee';
          return {
            falling: false,
            landed: true,
            bungeeKilled: true,
            ...(fallDistancePx !== undefined ? { fallDistancePx } : {}),
          };
        }
        this._lastDisplacedBySlotIndex = null;
        this._slopeDeg = terrain.computeSlopeDeg(this._x, this._y);
        return {
          falling: false,
          landed: true,
          bungeeKilled: false,
          ...(fallDistancePx !== undefined ? { fallDistancePx } : {}),
        };
      }

      return { falling: true, landed: false, bungeeKilled: false };
    }

    return { falling: false, landed: false, bungeeKilled: false };
  }

  public settleImmediately(terrain: TerrainMask): { bungeeKilled: boolean } {
    if (this._airborne || this._burrowed || this._submerged) {
      return { bungeeKilled: false };
    }
    const surface = terrain.findSurfaceBelow(this._x, Math.max(0, this._y - 6));
    const waterLine = terrain.waterLevelY + 12;
    if (
      !this.chassis.canSurviveWater &&
      (surface === null || surface >= waterLine) &&
      terrain.isWaterWorld(this._x, waterLine)
    ) {
      this._y = waterLine;
      this._vy = 0;
      this._hp = 0;
      this._alive = false;
      this._deathReason = 'drown';
      return { bungeeKilled: true };
    }
    if (surface === null || surface >= terrain.height - 12) {
      this._y = terrain.height + 30;
      this._vy = 0;
      this._hp = 0;
      this._alive = false;
      this._deathReason = 'bungee';
      return { bungeeKilled: true };
    }

    this._y = surface;
    this._vy = 0;
    this._lastDisplacedBySlotIndex = null;
    this._slopeDeg = terrain.computeSlopeDeg(this._x, this._y);
    return { bungeeKilled: false };
  }

  public refreshSlope(terrain: TerrainMask): void {
    if (!this._alive) {
      return;
    }
    const surface = terrain.findSurfaceBelow(this._x, Math.max(0, this._y - 6));
    if (surface !== null && surface - this._y <= 6) {
      this._slopeDeg = terrain.computeSlopeDeg(this._x, this._y);
    }
  }

  public addDelay(amount: number): void {
    this._delay += amount;
  }

  public subtractDelay(amount: number): void {
    this._delay = Math.max(0, this._delay - amount);
  }

  public resetFuel(): void {
    this._fuel = this.fuelMax;
  }

  public consumeFuel(amount: number): void {
    this._fuel = Math.max(0, this._fuel - Math.max(0, amount));
  }

  public setLastPower(power: number): void {
    this._lastPower = Math.max(1, Math.min(100, Math.round(power)));
  }

  public recordDamageDealt(amount: number): void {
    this._damageDealt += Math.max(0, amount);
  }

  public recordKill(): void {
    this._kills += 1;
  }

  public forcePose(
    x: number,
    y: number,
    slopeDeg: number,
    facing: 1 | -1,
    aimAngleDeg: number,
    weaponSlot: WeaponSlot,
    lastPower: number | null,
  ): void {
    this._x = x;
    this._y = y;
    this._vx = 0;
    this._vy = 0;
    this._slopeDeg = slopeDeg;
    this._facing = facing;
    this._aimAngleDeg = Math.max(
      5,
      Math.min(this.getMaxLocalAimDeg(), Math.round(aimAngleDeg)),
    );
    this._selectedWeapon = weaponSlot;
    this._lastPower = lastPower;
  }

  public applySyncPatch(patch: TankSyncPatch): void {
    if (patch.x !== undefined) {
      this._x = patch.x;
    }
    if (patch.y !== undefined) {
      this._y = patch.y;
    }
    if (patch.facing !== undefined) {
      this._facing = patch.facing;
    }
    if (patch.aimAngleDeg !== undefined) {
      this._aimAngleDeg = Math.max(
        5,
        Math.min(this.getMaxLocalAimDeg(), Math.round(patch.aimAngleDeg)),
      );
    }
    if (patch.slopeDeg !== undefined) {
      this._slopeDeg = patch.slopeDeg;
    }
    if (patch.fuelRemaining !== undefined) {
      this._fuel = Math.max(0, Math.min(this.fuelMax, patch.fuelRemaining));
    }
    if (patch.vx !== undefined) {
      this._vx = patch.vx;
    }
    if (patch.vy !== undefined) {
      this._vy = patch.vy;
    }
    if (patch.airborne !== undefined) {
      this._airborne = patch.airborne;
    }
    if (patch.burrowed !== undefined) {
      this._burrowed = patch.burrowed;
    }
    if (patch.submerged !== undefined) {
      this._submerged = patch.submerged;
    }
    if (patch.stealthed !== undefined) {
      this._stealthed = patch.stealthed;
    }
    if (patch.defenseMode !== undefined) {
      this._defenseMode = patch.defenseMode;
    }
    if (patch.hp !== undefined) {
      this._hp = Math.max(0, Math.min(this.maxHp, patch.hp));
    }
    if (patch.alive !== undefined) {
      this._alive = patch.alive;
    }
    if (patch.deathReason !== undefined) {
      this._deathReason = patch.deathReason;
    }
  }

  public toReadView(): ReadonlyTankView {
    return {
      ...this.toSnapshot(),
      bodyRadius: this.bodyRadius,
      defenseMode: this._defenseMode,
      stealthed: this._stealthed,
      airborne: this._airborne,
      flightStartY: this._flightStartY,
      burrowed: this._burrowed,
      burrowTurns: this._burrowTurns,
      submerged: this._submerged,
      bleedTurns: this._bleedTurns,
      bleedDamagePerTurn: this._bleedDamagePerTurn,
      wolfGauge: this._wolfGauge,
    };
  }

  public toSnapshot(): TankSnapshotDTO {
    return {
      slotIndex: this.slotIndex,
      id: this.id,
      name: this.name,
      kind: this.kind,
      aiDifficulty: this.aiDifficulty,
      tankId: this.tankId,
      team: this.team,
      color: this.color,
      x: this._x,
      y: this._y,
      vx: this._vx,
      vy: this._vy,
      facing: this._facing,
      aimAngleDeg: this._aimAngleDeg,
      aimRevision: this._aimRevision,
      hp: this._hp,
      maxHp: this.maxHp,
      alive: this._alive,
      ...(this._deathReason !== undefined ? { deathReason: this._deathReason } : {}),
      delay: this._delay,
      fuel: this._fuel,
      fuelMax: this.fuelMax,
      lastPower: this._lastPower,
      selectedWeapon: this._selectedWeapon,
      kills: this._kills,
      damageDealt: this._damageDealt,
      slopeDeg: this._slopeDeg,
      defenseMode: this._defenseMode,
      stealthed: this._stealthed,
      airborne: this._airborne,
      flightStartY: this._flightStartY,
      burrowed: this._burrowed,
      burrowTurns: this._burrowTurns,
      submerged: this._submerged,
      bleedTurns: this._bleedTurns,
      bleedDamagePerTurn: this._bleedDamagePerTurn,
      wolfGauge: this._wolfGauge,
      lastDisplacedBySlotIndex: this._lastDisplacedBySlotIndex,
    };
  }

  private restoreSnapshotState(dto: TankSnapshotDTO): void {
    this._x = dto.x;
    this._y = dto.y;
    this._vx = dto.vx;
    this._vy = dto.vy;
    this._facing = dto.facing;
    this._aimAngleDeg = dto.aimAngleDeg;
    this._aimRevision = dto.aimRevision;
    this._hp = dto.hp;
    this._alive = dto.alive;
    this._deathReason = dto.deathReason;
    this._delay = dto.delay;
    this._fuel = dto.fuel;
    this._lastPower = dto.lastPower;
    this._selectedWeapon = dto.selectedWeapon;
    this._kills = dto.kills;
    this._damageDealt = dto.damageDealt;
    this._slopeDeg = dto.slopeDeg;
    this._defenseMode = dto.defenseMode ?? false;
    this._stealthed = dto.stealthed ?? false;
    this._airborne = dto.airborne ?? false;
    this._flightStartY = dto.flightStartY ?? null;
    this._burrowed = dto.burrowed ?? false;
    this._burrowTurns = dto.burrowTurns ?? 0;
    this._submerged = dto.submerged ?? false;
    this._bleedTurns = dto.bleedTurns ?? 0;
    this._bleedDamagePerTurn = dto.bleedDamagePerTurn ?? 0;
    this._wolfGauge = dto.wolfGauge ?? 0;
    this._lastDisplacedBySlotIndex = dto.lastDisplacedBySlotIndex ?? null;
  }

  public static fromSnapshot(dto: TankSnapshotDTO, chassis: TankChassisSpec): Tank {
    const tank = new Tank(
      {
        slotIndex: dto.slotIndex,
        id: dto.id,
        name: dto.name,
        kind: dto.kind,
        aiDifficulty: dto.aiDifficulty,
        tankId: dto.tankId,
        team: dto.team,
        color: dto.color,
      },
      chassis,
      {
        x: dto.x,
        y: dto.y,
        facing: dto.facing,
        slopeDeg: dto.slopeDeg,
        initialDelay: dto.delay,
        aimAngleDeg: dto.aimAngleDeg,
      },
    );
    tank.restoreSnapshotState(dto);
    return tank;
  }
}
