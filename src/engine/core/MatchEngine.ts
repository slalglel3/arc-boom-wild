import {
  SLOT_COLORS,
  TEAM_COLORS,
  TEAM_NAMES,
  TankRegistry,
  tankRegistry,
} from '../../registry/TankRegistry.js';
import { Crater } from '../entities/Crater.js';
import { HazardZone } from '../entities/HazardZone.js';
import { Projectile } from '../entities/Projectile.js';
import { Tank } from '../entities/Tank.js';
import type { CombatantConfig, ReadonlyTankView, TankSyncPatch } from '../entities/Tank.js';
import { WolfPup } from '../entities/WolfPup.js';
import type { MapId } from '../terrain/MapGenerator.js';
import { MapRegistry, mapRegistry } from '../terrain/MapRegistry.js';
import { TerrainMask } from '../terrain/TerrainMask.js';
import type {
  TraitActionResult,
  TraitContext,
} from '../traits/AnimalTrait.js';
import type { TraitEffect } from '../traits/TraitEffect.js';
import type { IShotModifier } from '../weapons/ShotModifier.js';
import type {
  ImpactOutcome,
  ProjectileBehaviorContext,
  ProjectileSeed,
} from '../weapons/WeaponBehavior.js';
import { buildWeaponSeeds } from '../weapons/WeaponPipeline.js';
import { cloneActiveWorldEffect, isTankLockedByEffect } from './ActiveWorldEffect.js';
import type { ActiveWorldEffectDTO } from './ActiveWorldEffect.js';
import type { DamageIntent, ImpactIntent } from './DamageIntent.js';
import { applyDamagePipeline, finalizeImpactIntent } from './DamagePipeline.js';
import type { DamageContext } from './DamagePipeline.js';
import { TypedEventBus } from './DomainEvents.js';
import type { DomainEvent, DomainEventListener } from './DomainEvents.js';
import { settleAmbientProps } from './TerrainGrounding.js';
import type {
  ExecuteTraitCommand,
  FireCommand,
  MoveTankCommand,
  MoveTankVerticalCommand,
  PassTurnCommand,
  UpdateAimCommand,
} from './MatchCommands.js';
import type {
  MatchPhase,
  MatchSnapshotDTO,
  ReadonlyMatchView,
  ResolvingStateSnapshotDTO,
  TeamMode,
  TurnLaunchPayload,
  TurnResolution,
} from './MatchViews.js';
import {
  DEFAULT_TURN_SECONDS,
  PASS_HOLD_SEC,
  POST_IMPACT_HOLD_SEC,
  SIM_DT,
  SUDDEN_DEATH_TURN,
} from './PhysicsConstants.js';
import { SeededRng } from './SeededRng.js';

export interface MatchEngineOptions {
  readonly seed: number;
  readonly mapId: MapId;
  readonly teamMode: TeamMode;
  readonly combatants: readonly CombatantConfig[];
  readonly tankRegistry?: TankRegistry;
  readonly mapRegistry?: MapRegistry;
}

export interface SimulationStepResult {
  readonly events: readonly DomainEvent[];
  readonly stateChanged: boolean;
  readonly turnFinished: boolean;
  readonly resolution: TurnResolution | null;
}

export interface RemoteTankMovePayload {
  readonly slotIndex: number;
  readonly x: number;
  readonly y: number;
  readonly facing: 1 | -1;
  readonly slopeDeg: number;
  readonly fuel?: number;
  readonly alive?: boolean;
  readonly deathReason?: 'hp' | 'bungee' | 'drown';
  readonly vx?: number;
  readonly vy?: number;
  readonly airborne?: boolean;
  readonly burrowed?: boolean;
  readonly submerged?: boolean;
  readonly stealthed?: boolean;
  readonly defenseMode?: boolean;
  readonly hp?: number;
}

interface ResolvingState {
  readonly launch: TurnLaunchPayload;
  readonly impacts: ImpactOutcome[];
  readonly isPass: boolean;
  readonly postImpactHoldSec: number;
  holdElapsedSec: number;
}

/**
 * Normalizes combatant slot indices, team assignments, and team/slot colors for the given mode.
 */
export function assignCombatantTeams(
  configs: readonly CombatantConfig[],
  teamMode: TeamMode,
): CombatantConfig[] {
  const teamCount =
    teamMode === 'teams2'
      ? 2
      : teamMode === 'teams3'
        ? 3
        : teamMode === 'teams4'
          ? 4
          : configs.length;

  return configs.map((cfg, idx) => {
    if (teamMode === 'ffa') {
      return {
        ...cfg,
        slotIndex: idx,
        team: idx,
        color: cfg.color || SLOT_COLORS[idx % SLOT_COLORS.length]!,
      };
    }
    const team = Math.max(0, Math.min(teamCount - 1, cfg.team % teamCount));
    return {
      ...cfg,
      slotIndex: idx,
      team,
      color: TEAM_COLORS[team % TEAM_COLORS.length]!,
    };
  });
}

/**
 * Authoritative deterministic match state machine coordinating terrain, tanks, projectiles,
 * hazards, turn delay scheduling, and typed domain events.
 */
export class MatchEngine {
  private readonly seed: number;
  private readonly mapId: MapId;
  private readonly teamMode: TeamMode;
  private readonly tankReg: TankRegistry;
  private readonly mapReg: MapRegistry;
  private readonly terrain: TerrainMask;
  private readonly tanks: Tank[];
  private hazards: HazardZone[] = [];
  private summons: WolfPup[] = [];
  private activeProjectiles: Projectile[] = [];
  private nextPupSeq = 1;
  private rng: SeededRng;
  private readonly eventBus = new TypedEventBus();

  private phase: MatchPhase = 'aiming';
  private turnNumber = 1;
  private wind: number;
  private suddenDeath = false;
  private activeSlotIndex: number | null = 0;
  private turnTimeLeftSec = DEFAULT_TURN_SECONDS;
  private winnerTeam: number | null = null;
  private winnerLabel: string | null = null;
  private nextEventId = 1;
  private simAccumulatorSec = 0;
  private resolvingState: ResolvingState | null = null;
  private activeEffects: ActiveWorldEffectDTO[] = [];

  constructor(options: MatchEngineOptions, restoreSnapshot?: MatchSnapshotDTO) {
    this.tankReg = options.tankRegistry ?? tankRegistry;
    this.mapReg = options.mapRegistry ?? mapRegistry;

    if (restoreSnapshot) {
      this.seed = restoreSnapshot.seed >>> 0;
      this.mapId = restoreSnapshot.mapId;
      this.teamMode = restoreSnapshot.teamMode;
      this.rng = SeededRng.fromState(restoreSnapshot.rngState);
      this.terrain = TerrainMask.fromSnapshot(restoreSnapshot.terrain, this.mapReg);
      this.tanks = restoreSnapshot.combatants.map((c) =>
        Tank.fromSnapshot(c, this.tankReg.get(c.tankId).chassis),
      );
      this.hazards = restoreSnapshot.hazards.map((h) => HazardZone.fromDTO(h));
      this.summons = (restoreSnapshot.summons ?? []).map((p) => WolfPup.fromDTO(p));
      let maxExistingPupSeq = 0;
      for (const pup of this.summons) {
        const match = /_(\d+)$/.exec(pup.id);
        if (match) {
          maxExistingPupSeq = Math.max(maxExistingPupSeq, Number(match[1]));
        }
      }
      this.nextPupSeq = Math.max(restoreSnapshot.nextPupSeq ?? 0, maxExistingPupSeq + 1);
      this.activeEffects = (restoreSnapshot.activeEffects ?? []).map(cloneActiveWorldEffect);
      this.turnNumber = restoreSnapshot.turnNumber;
      this.wind = restoreSnapshot.wind;
      this.suddenDeath = restoreSnapshot.suddenDeath;
      this.activeSlotIndex = restoreSnapshot.activeSlotIndex;
      this.phase = restoreSnapshot.phase;
      this.turnTimeLeftSec = restoreSnapshot.turnTimeLeftSec;
      this.winnerTeam = restoreSnapshot.winnerTeam;
      this.winnerLabel = restoreSnapshot.winnerLabel;
      if (restoreSnapshot.resolvingState) {
        const rs = restoreSnapshot.resolvingState;
        this.resolvingState = {
          launch: {
            ...rs.launch,
            projectiles: rs.launch.projectiles.map((s) => ({ ...s })),
            ...(rs.launch.activeEffects
              ? { activeEffects: rs.launch.activeEffects.map(cloneActiveWorldEffect) }
              : {}),
          },
          impacts: rs.impacts.map((imp) => ({
            ...imp,
            craters: imp.craters.map((c) => ({ ...c })),
            damageEvents: imp.damageEvents.map((d) => ({ ...d })),
            ...(imp.hazardCreated ? { hazardCreated: { ...imp.hazardCreated } } : {}),
          })),
          isPass: rs.isPass,
          postImpactHoldSec: rs.postImpactHoldSec,
          holdElapsedSec: rs.holdElapsedSec,
        };
      } else if (this.phase === 'resolving' && this.activeEffects.length > 0) {
        const firstEff = this.activeEffects[0]!;
        const actorSlot =
          firstEff.kind === 'crocodile_grab' ? firstEff.attackerSlotIndex : firstEff.slotIndex;
        const actor = this.findTank(actorSlot);
        const power = actor?.lastPower ?? 50;
        this.resolvingState = {
          launch: {
            turnNumber: this.turnNumber,
            shooterSlotIndex: actorSlot,
            shooterPreX: actor?.x ?? 0,
            shooterPreY: actor?.y ?? 0,
            shooterPreSlopeDeg: actor?.slopeDeg ?? 0,
            weaponSlot: actor?.selectedWeapon ?? 1,
            power,
            angleDeg: actor?.aimAngleDeg ?? 40,
            facing: actor?.facing ?? 1,
            projectiles: [],
            windUsed: this.wind,
            suddenDeathActive: this.suddenDeath,
            shooterLastPower: power,
            activeEffects: this.activeEffects.map(cloneActiveWorldEffect),
          },
          impacts: [],
          isPass: true,
          postImpactHoldSec: PASS_HOLD_SEC,
          holdElapsedSec: 0,
        };
      }
      return;
    }

    this.seed = options.seed >>> 0;
    this.mapId = options.mapId;
    this.teamMode = options.teamMode;
    this.rng = new SeededRng(this.seed ^ 0x51f29a13);
    this.terrain = TerrainMask.create(this.mapReg.get(this.mapId), this.seed);
    this.wind = this.rollWind(0);

    const normalized = assignCombatantTeams(options.combatants, options.teamMode);
    const spawns = this.terrain.findSpawnPositions(normalized.length);

    this.tanks = normalized.map((cfg, i) => {
      const mod = this.tankReg.get(cfg.tankId);
      const spawn = spawns[i]!;
      if (mod.chassis.spawnDomain === 'water') {
        const waterSpawn = this.terrain.findWaterSpawnPosition(spawn.x, 28);
        if (waterSpawn) {
          return new Tank(cfg, mod.chassis, {
            x: waterSpawn.x,
            y: waterSpawn.y,
            facing: spawn.facing,
            slopeDeg: 0,
            initialDelay: mod.chassis.baseDelay + i * 12,
            aimAngleDeg: 40,
            submerged: true,
          });
        }
      }
      const slopeDeg = this.terrain.computeSlopeDeg(spawn.x, spawn.y);
      return new Tank(cfg, mod.chassis, {
        x: spawn.x,
        y: spawn.y,
        facing: spawn.facing,
        slopeDeg,
        initialDelay: mod.chassis.baseDelay + i * 12,
        aimAngleDeg: 40,
      });
    });

    this.selectNextActiveCombatant();
  }

  public static fromSnapshot(
    dto: MatchSnapshotDTO,
    tanksReg: TankRegistry = tankRegistry,
    mapsReg: MapRegistry = mapRegistry,
  ): MatchEngine {
    return new MatchEngine(
      {
        seed: dto.seed,
        mapId: dto.mapId,
        teamMode: dto.teamMode,
        combatants: [],
        tankRegistry: tanksReg,
        mapRegistry: mapsReg,
      },
      dto,
    );
  }

  public subscribe(listener: DomainEventListener): () => void {
    return this.eventBus.subscribe(listener);
  }

  public getTerrain(): TerrainMask {
    return this.terrain;
  }

  public getPhase(): MatchPhase {
    return this.phase;
  }

  public getActiveSlotIndex(): number | null {
    return this.activeSlotIndex;
  }

  public getTurnNumber(): number {
    return this.turnNumber;
  }

  public getTurnTimeLeftSec(): number {
    return this.turnTimeLeftSec;
  }

  public getWinner(): { readonly team: number | null; readonly label: string | null } {
    return {
      team: this.winnerTeam,
      label: this.winnerLabel,
    };
  }

  public getActiveTankView(): ReadonlyTankView | null {
    const active = this.getActiveTank();
    return active ? active.toReadView() : null;
  }

  public getTurnOrderPreview(limit = 6): readonly ReadonlyTankView[] {
    return this.tanks
      .filter((t) => t.alive)
      .slice()
      .sort((a, b) => a.delay - b.delay || a.slotIndex - b.slotIndex)
      .slice(0, limit)
      .map((t) => t.toReadView());
  }

  public getActiveEffects(): readonly ActiveWorldEffectDTO[] {
    return this.activeEffects.map(cloneActiveWorldEffect);
  }

  public getReadView(): ReadonlyMatchView {
    return {
      seed: this.seed,
      mapId: this.mapId,
      teamMode: this.teamMode,
      turnNumber: this.turnNumber,
      wind: this.wind,
      suddenDeath: this.suddenDeath,
      activeSlotIndex: this.activeSlotIndex,
      phase: this.phase,
      turnTimeLeftSec: this.turnTimeLeftSec,
      terrain: this.terrain,
      combatants: this.tanks.map((t) => t.toReadView()),
      hazards: this.hazards.map((h) => h.toDTO()),
      summons: this.summons.map((p) => p.toDTO()),
      liveProjectiles: this.activeProjectiles.map((p) => p.toLiveView()),
      winnerTeam: this.winnerTeam,
      winnerLabel: this.winnerLabel,
    };
  }

  public toSnapshot(): MatchSnapshotDTO {
    return {
      seed: this.seed,
      rngState: this.rng.getState(),
      mapId: this.mapId,
      teamMode: this.teamMode,
      turnNumber: this.turnNumber,
      wind: this.wind,
      suddenDeath: this.suddenDeath,
      activeSlotIndex: this.activeSlotIndex,
      phase: this.phase,
      turnTimeLeftSec: this.turnTimeLeftSec,
      terrain: this.terrain.serialize(),
      combatants: this.tanks.map((t) => t.toSnapshot()),
      hazards: this.hazards.map((h) => h.toDTO()),
      summons: this.summons.map((p) => p.toDTO()),
      nextPupSeq: this.nextPupSeq,
      activeEffects: this.activeEffects.map(cloneActiveWorldEffect),
      resolvingState: this.serializeResolvingState(),
      winnerTeam: this.winnerTeam,
      winnerLabel: this.winnerLabel,
    };
  }

  private serializeResolvingState(): ResolvingStateSnapshotDTO | null {
    const rs = this.resolvingState;
    if (!rs) {
      return null;
    }
    return {
      launch: {
        ...rs.launch,
        projectiles: rs.launch.projectiles.map((s) => ({ ...s })),
        ...(rs.launch.activeEffects
          ? { activeEffects: rs.launch.activeEffects.map(cloneActiveWorldEffect) }
          : {}),
      },
      impacts: rs.impacts.map((imp) => ({
        ...imp,
        craters: imp.craters.map((c) => ({ ...c })),
        damageEvents: imp.damageEvents.map((d) => ({ ...d })),
        ...(imp.hazardCreated ? { hazardCreated: { ...imp.hazardCreated } } : {}),
      })),
      isPass: rs.isPass,
      postImpactHoldSec: rs.postImpactHoldSec,
      holdElapsedSec: rs.holdElapsedSec,
    };
  }

  public moveTank(cmd: MoveTankCommand): boolean {
    if (this.phase !== 'aiming' || this.activeSlotIndex !== cmd.slotIndex) {
      return false;
    }
    const tank = this.getActiveTank();
    if (!tank || !tank.alive) {
      return false;
    }

    const prevX = tank.x;
    const outcome = tank.move(this.terrain, cmd.dir, cmd.dtSec);
    if (!outcome.moved) {
      return false;
    }

    const movedDx = tank.x - prevX;
    this.emitTankMovedEvent(tank);

    if (tank.alive && !outcome.bungeeKilled) {
      const trait = this.tankReg.get(tank.tankId).trait;
      const effects =
        trait.onMoveStep?.(tank.toReadView(), movedDx, this.createTraitContext(tank.slotIndex)) ??
        [];
      if (effects.length > 0) {
        this.applyTraitEffects(effects, undefined, tank.slotIndex);
      }
      this.checkWinnerInternal();
    }

    if (outcome.bungeeKilled) {
      const reason = tank.deathReason === 'drown' ? 'drown' : 'bungee';
      const killerSlotIndex = this.creditDisplacementKill(tank);
      this.emitDomainEvent({
        id: this.nextEventId++,
        kind: 'TankFell',
        slotIndex: tank.slotIndex,
        x: tank.x,
        y: reason === 'drown' ? this.terrain.waterLevelY + 12 : this.terrain.height - 16,
        killerSlotIndex,
        reason,
      });
      this.advanceTurnOnAmbientDeath();
    }

    return true;
  }

  public moveTankVertical(cmd: MoveTankVerticalCommand): boolean {
    if (this.phase !== 'aiming' || this.activeSlotIndex !== cmd.slotIndex) {
      return false;
    }
    const tank = this.getActiveTank();
    if (!tank || !tank.alive || !tank.airborne) {
      return false;
    }
    const outcome = tank.moveVertical(this.terrain, cmd.dirY, cmd.dtSec);
    if (!outcome.moved) {
      return false;
    }
    this.emitTankMovedEvent(tank);
    return true;
  }

  public isAmbientIdle(): boolean {
    if (this.activeEffects.length > 0) {
      return false;
    }
    for (const tank of this.tanks) {
      if (!tank.isGravitySettled(this.terrain)) {
        return false;
      }
    }
    return true;
  }

  public stepAmbient(dtSec: number): SimulationStepResult {
    const events: DomainEvent[] = [];
    if (this.phase !== 'aiming') {
      return { events, stateChanged: false, turnFinished: false, resolution: null };
    }
    const dt = Math.min(0.05, Math.max(0, dtSec));
    let stateChanged = false;

    if (this.activeEffects.length > 0) {
      if (this.stepActiveEffects(dt, events, null)) {
        stateChanged = true;
      }
    }

    const gravRes = this.stepGravityForAllTanks(dt, null, events);
    if (gravRes.anyChanged) {
      stateChanged = true;
    }

    const active = this.getActiveTank();
    if (active && !active.alive && this.phase === 'aiming') {
      this.advanceTurnOnAmbientDeath(events);
      stateChanged = true;
    }

    return { events, stateChanged, turnFinished: false, resolution: null };
  }

  public applyRemoteTankMove(payload: RemoteTankMovePayload): boolean {
    const tank = this.findTank(payload.slotIndex);
    if (!tank) {
      return false;
    }

    const patch: TankSyncPatch = {
      x: payload.x,
      y: payload.y,
      facing: payload.facing,
      slopeDeg: payload.slopeDeg,
      ...(payload.fuel !== undefined ? { fuelRemaining: payload.fuel } : {}),
      ...(payload.vx !== undefined ? { vx: payload.vx } : {}),
      ...(payload.vy !== undefined ? { vy: payload.vy } : {}),
      ...(payload.airborne !== undefined ? { airborne: payload.airborne } : {}),
      ...(payload.burrowed !== undefined ? { burrowed: payload.burrowed } : {}),
      ...(payload.submerged !== undefined ? { submerged: payload.submerged } : {}),
      ...(payload.stealthed !== undefined ? { stealthed: payload.stealthed } : {}),
      ...(payload.defenseMode !== undefined ? { defenseMode: payload.defenseMode } : {}),
      ...(payload.hp !== undefined ? { hp: payload.hp } : {}),
    };
    tank.applySyncPatch(patch);

    let fellReason: 'bungee' | 'drown' | null = null;
    if (payload.alive === false && tank.alive) {
      if (payload.deathReason === 'bungee' || payload.deathReason === 'drown') {
        const res = tank.settleImmediately(this.terrain);
        if (!res.bungeeKilled && tank.alive) {
          tank.applySyncPatch({ hp: 0, alive: false, deathReason: payload.deathReason });
        }
        fellReason = payload.deathReason;
      } else {
        tank.applyDamage(tank.hp);
      }
    }

    this.emitTankMovedEvent(tank, undefined, payload.fuel ?? tank.fuel);

    const effectiveFallReason =
      fellReason ??
      (!tank.alive && (tank.deathReason === 'bungee' || tank.deathReason === 'drown')
        ? tank.deathReason
        : null);
    if (effectiveFallReason !== null) {
      const killerSlotIndex = this.creditDisplacementKill(tank);
      this.emitDomainEvent({
        id: this.nextEventId++,
        kind: 'TankFell',
        slotIndex: tank.slotIndex,
        x: tank.x,
        y:
          effectiveFallReason === 'drown'
            ? this.terrain.waterLevelY + 12
            : this.terrain.height - 16,
        killerSlotIndex,
        reason: effectiveFallReason,
      });
      this.advanceTurnOnAmbientDeath();
    }

    return true;
  }

  public updateAim(cmd: UpdateAimCommand): boolean {
    if (this.phase === 'gameover') {
      return false;
    }
    const tank = this.findTank(cmd.slotIndex);
    if (!tank) {
      return false;
    }

    const updated = tank.setAim({
      facing: cmd.facing,
      aimAngleDeg: cmd.aimAngleDeg,
      weaponSlot: cmd.weaponSlot,
      aimRevision: cmd.aimRevision,
    });
    if (!updated) {
      return false;
    }

    this.emitDomainEvent({
      id: this.nextEventId++,
      kind: 'TankAimed',
      slotIndex: tank.slotIndex,
      facing: tank.facing,
      aimAngleDeg: tank.aimAngleDeg,
      weaponSlot: tank.selectedWeapon,
      aimRevision: tank.aimRevision,
    });
    return true;
  }

  public tickTurnTimer(deltaSec = 1): number {
    if (this.phase === 'aiming') {
      this.turnTimeLeftSec = Math.max(0, this.turnTimeLeftSec - deltaSec);
    }
    return this.turnTimeLeftSec;
  }

  public setTurnTimeLeft(sec: number): void {
    this.turnTimeLeftSec = Math.max(0, sec);
  }

  public executeTrait(
    cmd: ExecuteTraitCommand,
  ): TraitActionResult & { readonly launch?: TurnLaunchPayload } {
    if (this.phase !== 'aiming' || this.activeSlotIndex !== cmd.slotIndex) {
      return { ok: false, consumesShot: false, label: '', reason: 'not_active_turn' };
    }
    const tank = this.getActiveTank();
    if (!tank || !tank.alive) {
      return { ok: false, consumesShot: false, label: '', reason: 'tank_dead' };
    }

    const trait = this.tankReg.get(tank.tankId).trait;
    if (!trait.executeActive) {
      return {
        ok: false,
        consumesShot: false,
        label: trait.getActionLabel(tank.toReadView()),
        reason: 'passive',
      };
    }

    const result = trait.executeActive(tank.toReadView(), this.createTraitContext(tank.slotIndex));
    const actionResult: TraitActionResult = {
      ok: result.ok,
      consumesShot: result.consumesShot,
      label: result.label,
      ...(result.reason !== undefined ? { reason: result.reason } : {}),
    };
    if (!result.ok) {
      return actionResult;
    }

    // TraitActivated is emitted strictly once by applyTraitEffects from case 'activate'.
    this.applyTraitEffects(result.effects, undefined, tank.slotIndex);

    if (this.checkWinnerInternal()) {
      return actionResult;
    }

    if (result.consumesShot && this.phase === 'aiming') {
      this.phase = 'resolving';
      const power = tank.lastPower ?? 50;
      const launch: TurnLaunchPayload = {
        turnNumber: this.turnNumber,
        shooterSlotIndex: tank.slotIndex,
        shooterPreX: tank.x,
        shooterPreY: tank.y,
        shooterPreSlopeDeg: tank.slopeDeg,
        weaponSlot: tank.selectedWeapon,
        power,
        angleDeg: tank.aimAngleDeg,
        facing: tank.facing,
        projectiles: [],
        windUsed: this.wind,
        suddenDeathActive: this.suddenDeath,
        shooterLastPower: power,
        activeEffects: this.activeEffects.map(cloneActiveWorldEffect),
      };
      this.initResolvingFromLaunch(launch, true);
      return { ...actionResult, launch };
    }

    return actionResult;
  }

  /**
   * Transitions the match into 'resolving' and queues weapon projectiles for simulation.
   * MuzzleFired events are emitted deterministically per wave inside stepSimulation.
   */
  public beginFire(cmd: FireCommand): TurnLaunchPayload | null {
    if (this.phase !== 'aiming' || this.activeSlotIndex !== cmd.slotIndex) {
      return null;
    }
    const shooter = this.getActiveTank();
    if (!shooter || !shooter.alive) {
      return null;
    }

    this.phase = 'resolving';
    shooter.setAim({
      facing: cmd.facing,
      aimAngleDeg: cmd.angleDeg,
      weaponSlot: cmd.weaponSlot,
    });
    const clampedPower = Math.max(1, Math.min(100, Math.round(cmd.power)));
    shooter.setLastPower(clampedPower);

    const tankModule = this.tankReg.get(shooter.tankId);
    const fireMod = tankModule.trait.onBeforeFire?.(
      shooter.toReadView(),
      this.createTraitContext(shooter.slotIndex),
    );
    if (fireMod?.effects && fireMod.effects.length > 0) {
      this.applyTraitEffects(fireMod.effects, undefined, shooter.slotIndex);
    }
    const modifiers: IShotModifier[] = cmd.modifiers ? [...cmd.modifiers] : [];
    if (fireMod && fireMod.damageScale !== 1) {
      const scale = fireMod.damageScale;
      modifiers.push({
        id: fireMod.isCrit ? 'trait_crit' : 'trait_damage_scale',
        transformLaunch: (ctx) => ({
          ...ctx,
          damageScale: ctx.damageScale * scale,
        }),
      });
    }

    const shooterCenter = shooter.getCenter();
    const launchedUnderwater = this.terrain.isWaterWorld(shooterCenter.x, shooterCenter.y);
    const weaponSpec = tankModule.weapons[cmd.weaponSlot - 1];
    const projectiles = buildWeaponSeeds(
      {
        turnNumber: this.turnNumber,
        shooterSlotIndex: shooter.slotIndex,
        tankId: shooter.tankId,
        tankWindFactor: tankModule.chassis.windFactor,
        barrelPivotOffset: tankModule.chassis.barrelPivotOffset,
        barrelLength: tankModule.chassis.barrelLength,
        shooterX: shooter.x,
        shooterY: shooter.y,
        shooterSlopeDeg: shooter.slopeDeg,
        ...(tankModule.chassis.maxLocalAimDeg !== undefined
          ? { maxLocalAimDeg: tankModule.chassis.maxLocalAimDeg }
          : {}),
        weapon: weaponSpec,
        power: clampedPower,
        angleDeg: shooter.aimAngleDeg,
        facing: shooter.facing,
        launchedUnderwater,
      },
      modifiers,
    );

    const launch: TurnLaunchPayload = {
      turnNumber: this.turnNumber,
      shooterSlotIndex: shooter.slotIndex,
      shooterPreX: shooter.x,
      shooterPreY: shooter.y,
      shooterPreSlopeDeg: shooter.slopeDeg,
      weaponSlot: cmd.weaponSlot,
      power: clampedPower,
      angleDeg: shooter.aimAngleDeg,
      facing: shooter.facing,
      projectiles,
      windUsed: this.wind,
      suddenDeathActive: this.suddenDeath,
      shooterLastPower: clampedPower,
    };

    this.initResolvingFromLaunch(launch, false);
    return launch;
  }

  public beginPassTurn(cmd: PassTurnCommand): TurnLaunchPayload | null {
    if (this.phase !== 'aiming' || this.activeSlotIndex !== cmd.slotIndex) {
      return null;
    }
    const shooter = this.getActiveTank();
    if (!shooter || !shooter.alive) {
      return null;
    }

    this.phase = 'resolving';
    const power = shooter.lastPower ?? 50;
    const launch: TurnLaunchPayload = {
      turnNumber: this.turnNumber,
      shooterSlotIndex: shooter.slotIndex,
      shooterPreX: shooter.x,
      shooterPreY: shooter.y,
      shooterPreSlopeDeg: shooter.slopeDeg,
      weaponSlot: shooter.selectedWeapon,
      power,
      angleDeg: shooter.aimAngleDeg,
      facing: shooter.facing,
      projectiles: [],
      windUsed: this.wind,
      suddenDeathActive: this.suddenDeath,
      shooterLastPower: power,
    };

    this.initResolvingFromLaunch(launch, true);
    this.emitDomainEvent({
      id: this.nextEventId++,
      kind: 'TurnPassed',
      slotIndex: shooter.slotIndex,
      x: shooter.x,
      y: shooter.y,
    });
    return launch;
  }

  public beginFromLaunch(launch: TurnLaunchPayload): void {
    const shooter = this.findTank(launch.shooterSlotIndex);
    if (shooter) {
      shooter.forcePose(
        launch.shooterPreX,
        launch.shooterPreY,
        launch.shooterPreSlopeDeg,
        launch.facing,
        launch.angleDeg,
        launch.weaponSlot,
        launch.shooterLastPower,
      );
    }
    this.wind = launch.windUsed;
    this.suddenDeath = launch.suddenDeathActive;
    this.activeEffects = launch.activeEffects
      ? launch.activeEffects.map(cloneActiveWorldEffect)
      : [];
    this.phase = 'resolving';

    const isPass = launch.projectiles.length === 0;
    this.initResolvingFromLaunch(launch, isPass);
    if (isPass && this.activeEffects.length === 0) {
      this.emitDomainEvent({
        id: this.nextEventId++,
        kind: 'TurnPassed',
        slotIndex: launch.shooterSlotIndex,
        x: launch.shooterPreX,
        y: launch.shooterPreY,
      });
    }
  }

  public stepSimulation(dtSec: number): SimulationStepResult {
    const events: DomainEvent[] = [];
    if (this.phase !== 'resolving' || !this.resolvingState) {
      return { events, stateChanged: false, turnFinished: false, resolution: null };
    }

    this.simAccumulatorSec += Math.min(0.05, Math.max(0, dtSec));
    let stateChanged = false;
    let turnFinished = false;
    let finalResolution: TurnResolution | null = null;

    while (
      this.simAccumulatorSec >= SIM_DT - 1e-7 &&
      this.phase === 'resolving' &&
      this.resolvingState
    ) {
      this.simAccumulatorSec -= SIM_DT;
      const rs = this.resolvingState;
      const shooterTank = this.findTank(rs.launch.shooterSlotIndex);
      const ctx: ProjectileBehaviorContext = {
        terrain: this.terrain,
        targets: this.tanks,
        wind: rs.launch.windUsed,
        suddenDeath: rs.launch.suddenDeathActive,
      };

      const launchedByWave = new Map<number, ProjectileSeed[]>();
      const tickImpacts: Array<{ seed: ProjectileSeed; intent: ImpactIntent }> = [];

      for (const proj of this.activeProjectiles) {
        if (proj.isImpacted()) {
          continue;
        }
        const seed = proj.getSeed();
        const stepRes = proj.step(SIM_DT, ctx, shooterTank);

        if (stepRes.launchedNow) {
          let group = launchedByWave.get(seed.waveIndex);
          if (!group) {
            group = [];
            launchedByWave.set(seed.waveIndex, group);
          }
          group.push(seed);
        }

        if (stepRes.enteredWaterNow) {
          const pos = proj.getPosition();
          this.emitDomainEvent(
            {
              id: this.nextEventId++,
              kind: 'WaterEntered',
              projectileId: seed.id,
              x: pos.x,
              y: pos.y,
            },
            events,
          );
        }

        if (stepRes.impactedNow && stepRes.impact) {
          tickImpacts.push({ seed, intent: stepRes.impact });
        }
      }

      if (launchedByWave.size > 0) {
        const waveIndices = Array.from(launchedByWave.keys()).sort((a, b) => a - b);
        for (const waveIndex of waveIndices) {
          const seedsInWave = launchedByWave.get(waveIndex)!;
          const first = seedsInWave[0]!;
          this.emitDomainEvent(
            {
              id: this.nextEventId++,
              kind: 'MuzzleFired',
              shooterSlotIndex: first.ownerSlotIndex,
              tankId: first.tankId,
              weaponSlot: first.weaponSlot,
              waveIndex,
              projectileIds: seedsInWave.map((s) => s.id),
              x: first.x,
              y: first.y,
              angleRad: Math.atan2(first.vy, first.vx),
            },
            events,
          );
        }
      }

      for (const entry of tickImpacts) {
        const finalized = this.applyImpact(entry.seed.ownerSlotIndex, entry.intent, events);
        rs.impacts.push(finalized);
        this.emitDomainEvent(
          {
            id: this.nextEventId++,
            kind: 'ProjectileImpacted',
            seed: entry.seed,
            impact: finalized,
          },
          events,
        );
        stateChanged = true;
      }

      let anyFalling = false;
      if (this.activeEffects.length > 0) {
        anyFalling = true;
        if (this.stepActiveEffects(SIM_DT, events, rs.launch.shooterSlotIndex)) {
          stateChanged = true;
        }
      }
      const gravRes = this.stepGravityForAllTanks(SIM_DT, rs.launch.shooterSlotIndex, events);
      if (gravRes.anyFalling) {
        anyFalling = true;
      }
      if (gravRes.anyChanged) {
        stateChanged = true;
      }

      const allImpacted = this.activeProjectiles.every((p) => p.isImpacted());
      if (allImpacted && !anyFalling && this.activeEffects.length === 0) {
        rs.holdElapsedSec += SIM_DT;
        if (rs.holdElapsedSec >= rs.postImpactHoldSec) {
          finalResolution = this.finishResolvingTurn(events);
          turnFinished = true;
          stateChanged = true;
          break;
        }
      } else {
        rs.holdElapsedSec = 0;
      }
    }

    return {
      events,
      stateChanged,
      turnFinished,
      resolution: finalResolution,
    };
  }

  public fireAndResolveSync(cmd: FireCommand): TurnResolution | null {
    const launch = this.beginFire(cmd);
    if (!launch) {
      return null;
    }
    for (let guard = 0; guard < 1200; guard++) {
      const res = this.stepSimulation(SIM_DT);
      if (res.turnFinished && res.resolution) {
        return res.resolution;
      }
    }
    return this.resolvingState ? this.finishResolvingTurn() : null;
  }

  public passAndResolveSync(cmd: PassTurnCommand): TurnResolution | null {
    const launch = this.beginPassTurn(cmd);
    if (!launch) {
      return null;
    }
    for (let guard = 0; guard < 200; guard++) {
      const res = this.stepSimulation(SIM_DT);
      if (res.turnFinished && res.resolution) {
        return res.resolution;
      }
    }
    return this.resolvingState ? this.finishResolvingTurn() : null;
  }

  public checkWinner(): boolean {
    return this.checkWinnerInternal();
  }

  private initResolvingFromLaunch(launch: TurnLaunchPayload, isPass: boolean): void {
    this.activeProjectiles = launch.projectiles.map((seed) => new Projectile(seed));
    this.simAccumulatorSec = 0;
    this.resolvingState = {
      launch,
      impacts: [],
      isPass,
      postImpactHoldSec: isPass ? PASS_HOLD_SEC : POST_IMPACT_HOLD_SEC,
      holdElapsedSec: 0,
    };
  }

  private finishResolvingTurn(stepEvents?: DomainEvent[]): TurnResolution {
    const rs = this.resolvingState!;
    this.resolvingState = null;
    this.activeProjectiles = [];
    this.simAccumulatorSec = 0;

    this.tickHazards(stepEvents);

    const shooter = this.findTank(rs.launch.shooterSlotIndex);
    if (shooter) {
      if (rs.isPass) {
        shooter.addDelay(200);
      } else {
        const weapon = this.tankReg.get(shooter.tankId).weapons[rs.launch.weaponSlot - 1];
        shooter.addDelay(weapon.delayCost);
      }
    }

    const nextWind = this.rollWind(this.wind);
    this.wind = nextWind;
    this.turnNumber += 1;
    if (this.turnNumber >= SUDDEN_DEATH_TURN) {
      this.suddenDeath = true;
    }

    const resolution: TurnResolution = {
      turnNumber: rs.launch.turnNumber,
      shooterSlotIndex: rs.launch.shooterSlotIndex,
      shooterPreX: rs.launch.shooterPreX,
      shooterPreY: rs.launch.shooterPreY,
      shooterPreSlopeDeg: rs.launch.shooterPreSlopeDeg,
      weaponSlot: rs.launch.weaponSlot,
      power: rs.launch.power,
      angleDeg: rs.launch.angleDeg,
      facing: rs.launch.facing,
      projectiles: rs.launch.projectiles,
      impacts: rs.impacts,
      windUsed: rs.launch.windUsed,
      nextWind,
      suddenDeathActive: this.suddenDeath,
    };

    this.emitDomainEvent(
      {
        id: this.nextEventId++,
        kind: 'TurnResolved',
        resolution,
      },
      stepEvents,
    );

    this.advanceAfterTurnResolution(stepEvents);
    return resolution;
  }

  private applyImpact(
    ownerSlotIndex: number,
    intent: ImpactIntent,
    stepEvents?: DomainEvent[],
  ): ImpactOutcome {
    for (const craterDto of intent.craters) {
      this.terrain.carveCrater(Crater.fromDTO(craterDto));
    }

    for (const tank of this.tanks) {
      if (tank.alive && tank.burrowed && !this.terrain.isSolidWorld(tank.x, tank.y - 12)) {
        tank.setBurrowed(false);
        tank.resetBurrowTurns();
        this.emitTankMovedEvent(tank, stepEvents);
      }
    }

    const pipelineRes = applyDamagePipeline(
      intent.damageIntents,
      this.createDamageContext(ownerSlotIndex, stepEvents),
    );
    if (pipelineRes.effects.length > 0) {
      this.applyTraitEffects(pipelineRes.effects, stepEvents, ownerSlotIndex);
    }

    for (const tank of this.tanks) {
      if (tank.alive) {
        tank.refreshSlope(this.terrain);
      }
    }

    if (intent.hazardCreated) {
      this.hazards.push(HazardZone.fromDTO(intent.hazardCreated));
    }

    const settled = settleAmbientProps(this.terrain, this.hazards, this.summons);
    this.hazards = settled.hazards.active;
    this.summons = settled.pups.active;

    return finalizeImpactIntent(intent, pipelineRes.outcomes);
  }

  private tickHazards(stepEvents?: DomainEvent[]): void {
    const intentsByOwner = new Map<number, DamageIntent[]>();

    for (const tank of this.tanks) {
      if (!tank.alive || tank.burrowed || tank.submerged || tank.airborne) {
        continue;
      }
      const center = tank.getCenter();
      let strongest: HazardZone | null = null;
      for (const hazard of this.hazards) {
        if (hazard.containsPoint(center.x, center.y, 14)) {
          if (!strongest || hazard.damagePerTurn > strongest.damagePerTurn) {
            strongest = hazard;
          }
        }
      }
      if (!strongest) {
        continue;
      }

      let group = intentsByOwner.get(strongest.ownerSlotIndex);
      if (!group) {
        group = [];
        intentsByOwner.set(strongest.ownerSlotIndex, group);
      }
      group.push({
        targetSlotIndex: tank.slotIndex,
        rawDamage: strongest.damagePerTurn,
        knockbackX: 0,
        knockbackY: 0,
        cause: 'hazard',
        bypassAirDrop: true,
        triggerOnDamageDealt: false,
      });
    }

    const ticks: Array<{ readonly slotIndex: number; readonly damage: number; readonly killed: boolean }> =
      [];
    const ownerSlots = Array.from(intentsByOwner.keys()).sort((a, b) => a - b);
    for (const ownerSlot of ownerSlots) {
      const intents = intentsByOwner.get(ownerSlot)!;
      const res = applyDamagePipeline(intents, this.createDamageContext(ownerSlot, stepEvents));
      if (res.effects.length > 0) {
        this.applyTraitEffects(res.effects, stepEvents, ownerSlot);
      }
      for (const outcome of res.outcomes) {
        ticks.push({
          slotIndex: outcome.targetSlotIndex,
          damage: outcome.damage,
          killed: outcome.killed,
        });
      }
    }
    ticks.sort((a, b) => a.slotIndex - b.slotIndex);

    this.hazards = this.hazards.filter((h) => h.decrementTurn());

    if (ticks.length > 0) {
      this.emitDomainEvent(
        {
          id: this.nextEventId++,
          kind: 'HazardTicked',
          ticks,
        },
        stepEvents,
      );
    }
  }

  private advanceAfterTurnResolution(stepEvents?: DomainEvent[]): void {
    if (this.checkWinnerInternal(stepEvents)) {
      return;
    }
    this.phase = 'aiming';
    this.selectNextActiveCombatant(stepEvents);
  }

  private createDamageContext(
    sourceSlotIndex: number | null,
    stepEvents?: DomainEvent[],
  ): DamageContext {
    return {
      sourceSlotIndex,
      terrain: this.terrain,
      findTank: (slotIndex) => this.findTank(slotIndex),
      getTrait: (tankId) => this.tankReg.get(tankId).trait,
      traitCtx: this.createTraitContext(sourceSlotIndex ?? 0, stepEvents),
    };
  }

  private createTraitContext(_sourceSlotIndex: number, _stepEvents?: DomainEvent[]): TraitContext {
    return {
      terrain: this.terrain,
      allTanks: this.tanks.map((t) => t.toReadView()),
      turnNumber: this.turnNumber,
      nextRandom: () => this.rng.next(),
    };
  }

  private applyTraitEffects(
    effects: readonly TraitEffect[],
    stepEvents?: DomainEvent[],
    sourceSlotIndex: number | null = this.activeSlotIndex,
  ): void {
    let needsAmbientDeathAdvance = false;

    for (const eff of effects) {
      switch (eff.kind) {
        case 'activate': {
          this.emitDomainEvent(
            {
              id: this.nextEventId++,
              kind: 'TraitActivated',
              slotIndex: eff.slotIndex,
              traitId: eff.traitId,
              label: eff.label,
            },
            stepEvents,
          );
          break;
        }
        case 'crit': {
          this.emitDomainEvent(
            {
              id: this.nextEventId++,
              kind: 'CritTriggered',
              slotIndex: eff.slotIndex,
            },
            stepEvents,
          );
          break;
        }
        case 'move_tank': {
          const tank = this.findTank(eff.slotIndex);
          if (!tank) {
            break;
          }
          tank.setPosition(eff.x, eff.y, this.terrain);
          if (eff.refreshSlope) {
            tank.refreshSlope(this.terrain);
          }
          if (eff.emitMove !== false) {
            this.emitTankMovedEvent(tank, stepEvents);
          }
          break;
        }
        case 'displace_tank': {
          const tank = this.findTank(eff.slotIndex);
          if (!tank || !tank.alive || eff.dx === 0) {
            break;
          }
          const dir: 1 | -1 = eff.dx >= 0 ? 1 : -1;
          const totalDist = Math.abs(eff.dx);
          let targetX = tank.x;
          let targetY = tank.y;
          let fell = false;
          const stepPx = 2;
          const maxClimbDeg = eff.maxClimbDeg ?? tank.chassisSpec.climbAngleDeg;
          const probeYOffset = 16;

          for (let moved = 0; moved < totalDist; moved += stepPx) {
            const step = Math.min(stepPx, totalDist - moved);
            const nextX = Math.max(24, Math.min(this.terrain.width - 24, targetX + dir * step));
            if (Math.abs(nextX - targetX) < 0.01) {
              break;
            }
            if (this.terrain.isSolidWorld(nextX, Math.max(0, targetY - probeYOffset))) {
              const climbPx = step * Math.tan((maxClimbDeg * Math.PI) / 180) + 4;
              const probe = this.terrain.findGroundedY(
                nextX,
                targetY,
                climbPx,
                maxClimbDeg,
                dir,
                step,
              );
              if (!probe.grounded) {
                break;
              }
              targetX = nextX;
              targetY = probe.y;
              continue;
            }
            const probe = this.terrain.findGroundedY(nextX, targetY, 10, maxClimbDeg, dir, step);
            if (probe.grounded) {
              targetX = nextX;
              targetY = probe.y;
            } else {
              targetX = nextX;
              fell = true;
            }
          }

          if (Math.abs(targetX - tank.x) > 0.01 || Math.abs(targetY - tank.y) > 0.01) {
            tank.markDisplacedBy(
              eff.sourceSlotIndex === tank.slotIndex ? null : eff.sourceSlotIndex,
            );
            tank.setPosition(targetX, targetY);
            if (!fell) {
              tank.refreshSlope(this.terrain);
            }
            this.emitTankMovedEvent(tank, stepEvents);
          }
          break;
        }
        case 'settle_tank': {
          const tank = this.findTank(eff.slotIndex);
          if (!tank) {
            break;
          }
          const settleRes = tank.settleImmediately(this.terrain);
          this.emitTankMovedEvent(tank, stepEvents);
          if (settleRes.bungeeKilled) {
            const killerSlotIndex = this.creditDisplacementKill(tank);
            const reason = tank.deathReason === 'drown' ? 'drown' : 'bungee';
            this.emitDomainEvent(
              {
                id: this.nextEventId++,
                kind: 'TankFell',
                slotIndex: tank.slotIndex,
                x: tank.x,
                y: reason === 'drown' ? this.terrain.waterLevelY + 12 : this.terrain.height - 16,
                killerSlotIndex,
                reason,
              },
              stepEvents,
            );
            if (this.phase === 'aiming' && this.activeSlotIndex === tank.slotIndex) {
              needsAmbientDeathAdvance = true;
            }
          }
          break;
        }
        case 'set_flag': {
          const tank = this.findTank(eff.slotIndex);
          if (!tank) {
            break;
          }
          switch (eff.flag) {
            case 'defenseMode':
              tank.setDefenseMode(eff.value);
              break;
            case 'stealthed':
              tank.setStealthed(eff.value);
              break;
            case 'airborne':
              tank.setAirborne(eff.value);
              break;
            case 'burrowed':
              tank.setBurrowed(eff.value);
              break;
            case 'submerged':
              tank.setSubmerged(eff.value);
              break;
          }
          if (eff.emitMove) {
            this.emitTankMovedEvent(tank, stepEvents);
          }
          break;
        }
        case 'consume_fuel': {
          this.findTank(eff.slotIndex)?.consumeFuel(eff.amount);
          break;
        }
        case 'increment_burrow_turns': {
          this.findTank(eff.slotIndex)?.incrementBurrowTurns();
          break;
        }
        case 'reset_burrow_turns': {
          this.findTank(eff.slotIndex)?.resetBurrowTurns();
          break;
        }
        case 'add_wolf_gauge': {
          this.findTank(eff.slotIndex)?.addWolfGauge(eff.amount);
          break;
        }
        case 'reset_wolf_gauge': {
          this.findTank(eff.slotIndex)?.resetWolfGauge();
          break;
        }
        case 'apply_damage': {
          const res = applyDamagePipeline(
            [eff.intent],
            this.createDamageContext(sourceSlotIndex, stepEvents),
          );
          if (res.effects.length > 0) {
            this.applyTraitEffects(res.effects, stepEvents, sourceSlotIndex);
          }
          break;
        }
        case 'status_tick': {
          const tank = this.findTank(eff.slotIndex);
          if (!tank || !tank.alive) {
            break;
          }
          const res = applyDamagePipeline(
            [
              {
                targetSlotIndex: eff.slotIndex,
                rawDamage: eff.rawDamage,
                knockbackX: 0,
                knockbackY: 0,
                cause: eff.status,
                bypassAirDrop: true,
                triggerOnDamageDealt: false,
              },
            ],
            this.createDamageContext(null, stepEvents),
          );
          const outcome = res.outcomes[0];
          if (outcome && (outcome.damage > 0 || outcome.killed)) {
            this.emitDomainEvent(
              {
                id: this.nextEventId++,
                kind: 'StatusTicked',
                slotIndex: eff.slotIndex,
                status: eff.status,
                damage: outcome.damage,
                killed: outcome.killed,
              },
              stepEvents,
            );
            if (eff.status === 'suffocation' && outcome.killed) {
              tank.setBurrowed(false);
              tank.resetBurrowTurns();
            }
          }
          break;
        }
        case 'apply_bleed': {
          const target = this.findTank(eff.targetSlotIndex);
          if (target && target.alive) {
            target.applyBleed(eff.turns, eff.damagePerTurn);
          }
          break;
        }
        case 'spawn_wolf_pup': {
          const owner = this.findTank(eff.ownerSlotIndex);
          if (owner && owner.alive) {
            this.spawnWolfPup(owner, stepEvents);
          }
          break;
        }
        case 'tremor': {
          this.emitDomainEvent(
            {
              id: this.nextEventId++,
              kind: 'GroundTremor',
              sourceSlotIndex: sourceSlotIndex ?? 0,
              centerX: eff.centerX,
              radius: eff.radius,
              displacements: eff.displacements,
            },
            stepEvents,
          );
          break;
        }
        case 'start_world_effect': {
          this.activeEffects.push(cloneActiveWorldEffect(eff.effect));
          break;
        }
      }
    }

    if (needsAmbientDeathAdvance) {
      this.advanceTurnOnAmbientDeath(stepEvents);
    }
  }

  private spawnWolfPup(owner: Tank, stepEvents?: DomainEvent[]): void {
    const ownedCount = this.summons.filter((p) => p.getOwnerSlotIndex() === owner.slotIndex).length;
    if (ownedCount >= 5) {
      return;
    }

    const spawnX = Math.max(24, Math.min(this.terrain.width - 24, owner.x + owner.facing * 24));
    const ground = this.terrain.findSurfaceBelow(spawnX, Math.max(0, owner.y - 24));
    const spawnY = ground !== null ? ground : owner.y;
    const pup = new WolfPup({
      id: `pup_${owner.slotIndex}_${this.nextPupSeq++}`,
      ownerSlotIndex: owner.slotIndex,
      team: owner.team,
      x: spawnX,
      y: spawnY,
      facing: owner.facing,
      turnsRemaining: 5,
    });
    this.summons.push(pup);
    this.emitDomainEvent(
      {
        id: this.nextEventId++,
        kind: 'WolfPupSpawned',
        pup: pup.toDTO(),
      },
      stepEvents,
    );
  }

  private tickWolfPups(ownerSlotIndex: number, stepEvents?: DomainEvent[]): void {
    if (this.summons.length === 0) {
      return;
    }
    const owner = this.findTank(ownerSlotIndex);
    const ownerX = owner ? owner.x : 0;
    const remaining: WolfPup[] = [];
    let cratered = false;

    for (const pup of this.summons) {
      if (pup.getOwnerSlotIndex() !== ownerSlotIndex) {
        remaining.push(pup);
        continue;
      }

      pup.moveAwayFrom(ownerX, this.terrain, 18);
      const hitEnemy = pup.findContactEnemy(this.tanks, 22);
      const turnsLeft = pup.decrementTurn();

      if (hitEnemy || turnsLeft <= 0) {
        const pos = pup.getPosition();
        const crater = new Crater(pos.x, pos.y - 6, 26, 'circle');
        this.terrain.carveCrater(crater);
        cratered = true;

        for (const tank of this.tanks) {
          if (tank.alive && tank.burrowed && !this.terrain.isSolidWorld(tank.x, tank.y - 12)) {
            tank.setBurrowed(false);
            tank.resetBurrowTurns();
          }
        }

        const intents: DamageIntent[] = [];
        for (const tank of this.tanks) {
          if (!tank.alive || tank.burrowed) {
            continue;
          }
          const c = tank.getCenter();
          const dist = Math.hypot(c.x - pos.x, c.y - (pos.y - 6));
          if (dist <= 26 + tank.bodyRadius + 8 || (hitEnemy && tank.slotIndex === hitEnemy.slotIndex)) {
            intents.push({
              targetSlotIndex: tank.slotIndex,
              rawDamage: 75,
              knockbackX: 0,
              knockbackY: 0,
              cause: 'wolf_pup',
            });
          }
        }

        const pipelineRes = applyDamagePipeline(
          intents,
          this.createDamageContext(ownerSlotIndex, stepEvents),
        );
        for (const droppedSlot of pipelineRes.droppedAirborneSlots) {
          const droppedTank = this.findTank(droppedSlot);
          if (droppedTank) {
            this.emitTankMovedEvent(droppedTank, stepEvents);
          }
        }
        if (pipelineRes.effects.length > 0) {
          this.applyTraitEffects(pipelineRes.effects, stepEvents, ownerSlotIndex);
        }

        for (const tank of this.tanks) {
          if (tank.alive) {
            tank.refreshSlope(this.terrain);
          }
        }

        this.emitDomainEvent(
          {
            id: this.nextEventId++,
            kind: 'WolfPupExploded',
            pupId: pup.id,
            x: pos.x,
            y: pos.y,
            crater: crater.toDTO(),
            damageEvents: pipelineRes.outcomes,
          },
          stepEvents,
        );
      } else {
        remaining.push(pup);
      }
    }

    this.summons = remaining;
    if (cratered) {
      const settled = settleAmbientProps(this.terrain, this.hazards, this.summons);
      this.hazards = settled.hazards.active;
      this.summons = settled.pups.active;
    }
  }

  private selectNextActiveCombatant(stepEvents?: DomainEvent[]): void {
    for (let guard = 0; guard < this.tanks.length + 2; guard++) {
      const alive = this.tanks.filter((t) => t.alive);
      if (alive.length === 0) {
        this.activeSlotIndex = null;
        return;
      }

      alive.sort((a, b) => a.delay - b.delay || a.slotIndex - b.slotIndex);
      const next = alive[0]!;
      const minDelay = next.delay;
      for (const tank of alive) {
        tank.subtractDelay(minDelay);
      }

      this.activeSlotIndex = next.slotIndex;
      next.resetFuel();
      this.turnTimeLeftSec = DEFAULT_TURN_SECONDS;

      const trait = this.tankReg.get(next.tankId).trait;
      const startEffects =
        trait.onTurnStart?.(next.toReadView(), this.createTraitContext(next.slotIndex, stepEvents)) ??
        [];
      if (startEffects.length > 0) {
        this.applyTraitEffects(startEffects, stepEvents, next.slotIndex);
      }

      this.tickWolfPups(next.slotIndex, stepEvents);

      if (next.alive && next.bleedTurns > 0) {
        const nextTurns = Math.max(0, next.bleedTurns - 1);
        const rawBleedDmg = Math.max(0, next.bleedDamagePerTurn);
        next.applyBleed(nextTurns, nextTurns === 0 ? 0 : rawBleedDmg);
        if (rawBleedDmg > 0) {
          const bleedRes = applyDamagePipeline(
            [
              {
                targetSlotIndex: next.slotIndex,
                rawDamage: rawBleedDmg,
                knockbackX: 0,
                knockbackY: 0,
                cause: 'bleed',
                bypassAirDrop: true,
                triggerOnDamageDealt: false,
              },
            ],
            this.createDamageContext(null, stepEvents),
          );
          const outcome = bleedRes.outcomes[0];
          if (outcome && outcome.damage > 0) {
            this.emitDomainEvent(
              {
                id: this.nextEventId++,
                kind: 'StatusTicked',
                slotIndex: next.slotIndex,
                status: 'bleed',
                damage: outcome.damage,
                killed: outcome.killed,
              },
              stepEvents,
            );
          }
        }
      }

      if (!next.alive) {
        if (this.checkWinnerInternal(stepEvents)) {
          return;
        }
        continue;
      }

      if (this.checkWinnerInternal(stepEvents)) {
        return;
      }

      this.emitDomainEvent(
        {
          id: this.nextEventId++,
          kind: 'TurnStarted',
          turnNumber: this.turnNumber,
          activeSlotIndex: next.slotIndex,
          wind: this.wind,
          suddenDeath: this.suddenDeath,
        },
        stepEvents,
      );
      return;
    }
  }

  private checkWinnerInternal(stepEvents?: DomainEvent[]): boolean {
    if (this.phase === 'gameover') {
      return true;
    }

    const alive = this.tanks.filter((t) => t.alive);
    const aliveTeams = new Set(alive.map((t) => t.team));

    if (alive.length === 0) {
      this.phase = 'gameover';
      this.activeSlotIndex = null;
      this.winnerTeam = null;
      this.winnerLabel = '무승부 (전원 탈락)';
      this.emitDomainEvent(
        {
          id: this.nextEventId++,
          kind: 'MatchEnded',
          winnerTeam: null,
          winnerLabel: this.winnerLabel,
        },
        stepEvents,
      );
      return true;
    }

    if (aliveTeams.size <= 1) {
      const winner = alive[0]!;
      const winTeam = winner.team;
      this.phase = 'gameover';
      this.activeSlotIndex = null;
      this.winnerTeam = winTeam;
      if (this.teamMode === 'ffa') {
        this.winnerLabel = `${winner.name} 승리!`;
      } else {
        this.winnerLabel = `${TEAM_NAMES[winTeam % TEAM_NAMES.length]} 승리!`;
      }
      this.emitDomainEvent(
        {
          id: this.nextEventId++,
          kind: 'MatchEnded',
          winnerTeam: winTeam,
          winnerLabel: this.winnerLabel,
        },
        stepEvents,
      );
      return true;
    }

    return false;
  }

  private rollWind(prevWind: number): number {
    if (this.turnNumber === 1) {
      const initial = Math.round((this.rng.next() - 0.5) * 14);
      return Math.max(-12, Math.min(12, initial));
    }
    const delta = Math.round((this.rng.next() - 0.5) * 8);
    return Math.max(-12, Math.min(12, prevWind + delta));
  }

  private findTank(slotIndex: number): Tank | null {
    return this.tanks.find((t) => t.slotIndex === slotIndex) ?? null;
  }

  private getActiveTank(): Tank | null {
    if (this.activeSlotIndex === null) {
      return null;
    }
    return this.findTank(this.activeSlotIndex);
  }

  private emitTankMovedEvent(
    tank: Tank,
    collector?: DomainEvent[],
    fuelOverride?: number,
  ): void {
    this.emitDomainEvent(
      {
        id: this.nextEventId++,
        kind: 'TankMoved',
        slotIndex: tank.slotIndex,
        x: tank.x,
        y: tank.y,
        facing: tank.facing,
        fuel: fuelOverride ?? tank.fuel,
        slopeDeg: tank.slopeDeg,
        alive: tank.alive,
        ...(tank.deathReason !== undefined ? { deathReason: tank.deathReason } : {}),
        vx: tank.vx,
        vy: tank.vy,
        airborne: tank.airborne,
        burrowed: tank.burrowed,
        submerged: tank.submerged,
        stealthed: tank.stealthed,
        defenseMode: tank.defenseMode,
        hp: tank.hp,
      },
      collector,
    );
  }

  private creditDisplacementKill(
    victim: Tank,
    candidateKiller: number | null = victim.lastDisplacedBySlotIndex,
  ): number | null {
    let killerSlotIndex: number | null = null;
    if (candidateKiller !== null && candidateKiller !== victim.slotIndex) {
      const killer = this.findTank(candidateKiller);
      if (killer && killer.team !== victim.team) {
        killer.recordKill();
        killerSlotIndex = killer.slotIndex;
      }
    }
    victim.clearLastDisplacedBy();
    return killerSlotIndex;
  }

  private advanceTurnOnAmbientDeath(collector?: DomainEvent[]): void {
    if (this.checkWinnerInternal(collector)) {
      return;
    }
    this.turnNumber += 1;
    if (this.turnNumber >= SUDDEN_DEATH_TURN) {
      this.suddenDeath = true;
    }
    this.wind = this.rollWind(this.wind);
    this.phase = 'aiming';
    this.selectNextActiveCombatant(collector);
  }

  private emitDomainEvent(event: DomainEvent, collector?: DomainEvent[]): void {
    if (collector) {
      collector.push(event);
    }
    this.eventBus.emit(event);
  }

  private stepActiveEffects(
    dtSec: number,
    events: DomainEvent[],
    _shooterSlotIndex: number | null,
  ): boolean {
    if (this.activeEffects.length === 0) {
      return false;
    }

    let anyChanged = false;
    const nextEffects: ActiveWorldEffectDTO[] = [];

    for (const effect of this.activeEffects) {
      if (effect.kind === 'leopard_jump') {
        const tank = this.findTank(effect.slotIndex);
        if (!tank || !tank.alive) {
          continue;
        }
        const elapsedSec = effect.elapsedSec + dtSec;
        const t = Math.min(1, elapsedSec / effect.durationSec);
        const curX = Math.max(
          20,
          Math.min(this.terrain.width - 20, effect.startX + (effect.toX - effect.startX) * t),
        );
        const curY = Math.max(
          0,
          Math.min(
            this.terrain.height + 30,
            effect.startY + (effect.toY - effect.startY) * t - Math.sin(t * Math.PI) * effect.arcHeight,
          ),
        );
        tank.setPosition(curX, curY);
        if (t >= 1) {
          tank.refreshSlope(this.terrain);
        } else {
          nextEffects.push({ ...effect, elapsedSec });
        }
        this.emitTankMovedEvent(tank, events);
        anyChanged = true;
        continue;
      }

      // crocodile_grab
      const attacker = this.findTank(effect.attackerSlotIndex);
      const victim = this.findTank(effect.victimSlotIndex);
      if (!attacker || !victim || !attacker.alive || !victim.alive) {
        continue;
      }

      if (!effect.thrown) {
        const elapsedSec = effect.elapsedSec + dtSec;
        const shakeX = Math.sin(elapsedSec * 38) * 16;
        const shakeY = Math.cos(elapsedSec * 30) * 8;
        const jawX = Math.max(
          20,
          Math.min(this.terrain.width - 20, attacker.x + attacker.facing * 26 + shakeX),
        );
        const jawY = Math.max(0, Math.min(this.terrain.height + 30, attacker.y - 12 + shakeY));
        victim.setPosition(jawX, jawY);
        this.emitTankMovedEvent(victim, events);
        anyChanged = true;

        if (elapsedSec >= effect.thrashDurationSec) {
          const biteRes = applyDamagePipeline(
            [
              {
                targetSlotIndex: victim.slotIndex,
                rawDamage: effect.damage,
                knockbackX: 0,
                knockbackY: 0,
                cause: 'crocodile_bite',
                triggerOnDamageDealt: true,
              },
            ],
            this.createDamageContext(attacker.slotIndex, events),
          );
          if (biteRes.effects.length > 0) {
            this.applyTraitEffects(biteRes.effects, events, attacker.slotIndex);
          }
          const actualDamage = biteRes.outcomes[0]?.damage ?? 0;
          victim.markDisplacedBy(attacker.slotIndex);
          this.emitDomainEvent(
            {
              id: this.nextEventId++,
              kind: 'CrocodileThrow',
              attackerSlotIndex: attacker.slotIndex,
              victimSlotIndex: victim.slotIndex,
              toX: effect.toX,
              toY: effect.toY,
              damage: actualDamage,
            },
            events,
          );
          if (!victim.alive) {
            this.checkWinnerInternal(events);
            continue;
          }
          nextEffects.push({
            ...effect,
            elapsedSec,
            thrown: true,
            throwStartX: victim.x,
            throwStartY: victim.y,
            throwElapsedSec: 0,
          });
        } else {
          nextEffects.push({ ...effect, elapsedSec });
        }
        continue;
      }

      const throwElapsedSec = effect.throwElapsedSec + dtSec;
      const t = Math.min(1, throwElapsedSec / effect.throwDurationSec);
      const arcHeight = 95;
      const curX = Math.max(
        20,
        Math.min(
          this.terrain.width - 20,
          effect.throwStartX + (effect.toX - effect.throwStartX) * t,
        ),
      );
      const curY = Math.max(
        0,
        Math.min(
          this.terrain.height + 30,
          effect.throwStartY +
            (Math.max(40, effect.toY - 16) - effect.throwStartY) * t -
            Math.sin(t * Math.PI) * arcHeight,
        ),
      );
      victim.setPosition(curX, curY);
      this.emitTankMovedEvent(victim, events);
      anyChanged = true;

      if (t < 1) {
        nextEffects.push({ ...effect, throwElapsedSec });
      }
    }

    this.activeEffects = nextEffects;
    return anyChanged;
  }

  private stepGravityForAllTanks(
    dtSec: number,
    shooterSlotIndex: number | null,
    events: DomainEvent[],
  ): { anyFalling: boolean; anyChanged: boolean } {
    let anyFalling = false;
    let anyChanged = false;
    for (const tank of this.tanks) {
      if (!tank.alive) {
        continue;
      }
      if (isTankLockedByEffect(this.activeEffects, tank.slotIndex)) {
        continue;
      }
      const grav = tank.stepGravity(this.terrain, dtSec);
      if (grav.falling) {
        anyFalling = true;
        anyChanged = true;
        this.emitTankMovedEvent(tank, events);
      }
      if (grav.landed && !grav.bungeeKilled && (grav.fallDistancePx ?? 0) > 24) {
        const fallDmg = Math.round(grav.fallDistancePx! * 0.6);
        if (fallDmg > 0) {
          const fallRes = applyDamagePipeline(
            [
              {
                targetSlotIndex: tank.slotIndex,
                rawDamage: fallDmg,
                knockbackX: 0,
                knockbackY: 0,
                cause: 'fall',
                bypassAirDrop: true,
                triggerOnDamageDealt: false,
              },
            ],
            this.createDamageContext(null, events),
          );
          const outcome = fallRes.outcomes[0];
          if (outcome) {
            this.emitDomainEvent(
              {
                id: this.nextEventId++,
                kind: 'StatusTicked',
                slotIndex: tank.slotIndex,
                status: 'fall',
                damage: outcome.damage,
                killed: outcome.killed,
              },
              events,
            );
            anyChanged = true;
          }
        }
      }
      if (grav.bungeeKilled) {
        const isTruePass =
          this.resolvingState !== null &&
          this.resolvingState.isPass &&
          (this.resolvingState.launch.activeEffects?.length ?? 0) === 0;
        const candidateKiller = isTruePass
          ? tank.lastDisplacedBySlotIndex
          : (shooterSlotIndex ?? tank.lastDisplacedBySlotIndex);
        const killerSlotIndex = this.creditDisplacementKill(tank, candidateKiller);
        const reason = tank.deathReason === 'drown' ? 'drown' : 'bungee';
        this.emitDomainEvent(
          {
            id: this.nextEventId++,
            kind: 'TankFell',
            slotIndex: tank.slotIndex,
            x: tank.x,
            y: reason === 'drown' ? this.terrain.waterLevelY + 12 : this.terrain.height - 16,
            killerSlotIndex,
            reason,
          },
          events,
        );
        anyChanged = true;
      }
    }
    return { anyFalling, anyChanged };
  }
}
