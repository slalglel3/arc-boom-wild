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
import type { CombatantConfig, DamageApplied, ReadonlyTankView } from '../entities/Tank.js';
import { WolfPup } from '../entities/WolfPup.js';
import type { MapId } from '../terrain/MapGenerator.js';
import { MapRegistry, mapRegistry } from '../terrain/MapRegistry.js';
import { TerrainMask } from '../terrain/TerrainMask.js';
import type {
  TraitActionResult,
  TraitContext,
} from '../traits/AnimalTrait.js';
import type { IShotModifier } from '../weapons/ShotModifier.js';
import type {
  DamageOutcome,
  ImpactOutcome,
  ProjectileBehaviorContext,
  ProjectileSeed,
} from '../weapons/WeaponBehavior.js';
import { buildWeaponSeeds } from '../weapons/WeaponPipeline.js';
import { TypedEventBus } from './DomainEvents.js';
import type { DomainEvent, DomainEventListener } from './DomainEvents.js';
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
}

interface ResolvingState {
  readonly launch: TurnLaunchPayload;
  readonly impacts: ImpactOutcome[];
  readonly isPass: boolean;
  readonly postImpactHoldSec: number;
  holdElapsedSec: number;
}

interface ActiveCrocodileGrab {
  readonly attackerSlotIndex: number;
  readonly victimSlotIndex: number;
  readonly toX: number;
  readonly toY: number;
  readonly damage: number;
  elapsedSec: number;
  readonly thrashDurationSec: number;
  thrown: boolean;
  throwStartX: number;
  throwStartY: number;
  throwElapsedSec: number;
  readonly throwDurationSec: number;
}

interface ActiveLeopardJump {
  readonly slotIndex: number;
  readonly startX: number;
  readonly startY: number;
  readonly toX: number;
  readonly toY: number;
  readonly arcHeight: number;
  elapsedSec: number;
  readonly durationSec: number;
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
  private activeGrab: ActiveCrocodileGrab | null = null;
  private activeJump: ActiveLeopardJump | null = null;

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
      this.nextPupSeq = this.summons.length + 1;
      this.turnNumber = restoreSnapshot.turnNumber;
      this.wind = restoreSnapshot.wind;
      this.suddenDeath = restoreSnapshot.suddenDeath;
      this.activeSlotIndex = restoreSnapshot.activeSlotIndex;
      this.phase = restoreSnapshot.phase;
      this.turnTimeLeftSec = restoreSnapshot.turnTimeLeftSec;
      this.winnerTeam = restoreSnapshot.winnerTeam;
      this.winnerLabel = restoreSnapshot.winnerLabel;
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
      if (cfg.tankId === 'shark') {
        const waterY = Math.min(this.terrain.height - 24, this.terrain.waterLevelY + 28);
        let waterX = spawn.x;
        if (this.terrain.isSolidWorld(waterX, waterY)) {
          for (let offset = 24; offset <= this.terrain.width; offset += 24) {
            const rightX = Math.min(this.terrain.width - 36, spawn.x + offset);
            if (!this.terrain.isSolidWorld(rightX, waterY)) {
              waterX = rightX;
              break;
            }
            const leftX = Math.max(36, spawn.x - offset);
            if (!this.terrain.isSolidWorld(leftX, waterY)) {
              waterX = leftX;
              break;
            }
          }
        }
        return new Tank(cfg, mod.chassis, {
          x: waterX,
          y: waterY,
          facing: spawn.facing,
          slopeDeg: 0,
          initialDelay: mod.chassis.baseDelay + i * 12,
          aimAngleDeg: 40,
          submerged: true,
        });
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
      winnerTeam: this.winnerTeam,
      winnerLabel: this.winnerLabel,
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
      trait.onMoveStep?.(tank, movedDx, this.createTraitContext(tank.slotIndex));
      this.checkWinnerInternal();
    }

    if (outcome.bungeeKilled) {
      const reason = tank.deathReason === 'drown' ? 'drown' : 'bungee';
      this.emitDomainEvent({
        id: this.nextEventId++,
        kind: 'TankFell',
        slotIndex: tank.slotIndex,
        x: tank.x,
        y: reason === 'drown' ? this.terrain.waterLevelY + 12 : this.terrain.height - 16,
        killerSlotIndex: null,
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
    if (this.activeGrab !== null || this.activeJump !== null) {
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

    if (this.activeJump) {
      if (this.stepActiveJump(dt, events)) {
        stateChanged = true;
      }
    }

    if (this.activeGrab) {
      if (this.stepActiveGrab(dt, events)) {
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

    tank.forcePose(
      payload.x,
      payload.y,
      payload.slopeDeg,
      payload.facing,
      tank.aimAngleDeg,
      tank.selectedWeapon,
      tank.lastPower,
    );

    if (payload.alive === false && tank.alive) {
      if (payload.deathReason === 'bungee' || payload.deathReason === 'drown') {
        const res = tank.settleImmediately(this.terrain);
        if (!res.bungeeKilled && tank.alive) {
          tank.applyDamage(tank.hp);
        }
      } else {
        tank.applyDamage(tank.hp);
      }
    }

    this.emitTankMovedEvent(tank, undefined, payload.fuel ?? tank.fuel);

    if (!tank.alive && (tank.deathReason === 'bungee' || tank.deathReason === 'drown')) {
      const reason = tank.deathReason;
      this.emitDomainEvent({
        id: this.nextEventId++,
        kind: 'TankFell',
        slotIndex: tank.slotIndex,
        x: tank.x,
        y: reason === 'drown' ? this.terrain.waterLevelY + 12 : this.terrain.height - 16,
        killerSlotIndex: null,
        reason,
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

  public executeTrait(cmd: ExecuteTraitCommand): TraitActionResult {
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

    const result = trait.executeActive(tank, this.createTraitContext(tank.slotIndex));
    if (!result.ok) {
      return result;
    }

    this.emitDomainEvent({
      id: this.nextEventId++,
      kind: 'TraitActivated',
      slotIndex: tank.slotIndex,
      traitId: tank.tankId,
      label: result.label,
    });

    if (this.checkWinnerInternal()) {
      return result;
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
      };
      this.initResolvingFromLaunch(launch, true);
    }

    return result;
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
      shooter,
      this.createTraitContext(shooter.slotIndex),
    );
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
    this.phase = 'resolving';

    const isPass = launch.projectiles.length === 0;
    this.initResolvingFromLaunch(launch, isPass);
    if (isPass) {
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
      const tickImpacts: Array<{ seed: ProjectileSeed; impact: ImpactOutcome }> = [];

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
          tickImpacts.push({ seed, impact: stepRes.impact });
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
        this.applyImpact(entry.seed.ownerSlotIndex, entry.impact);
        rs.impacts.push(entry.impact);
        this.emitDomainEvent(
          {
            id: this.nextEventId++,
            kind: 'ProjectileImpacted',
            seed: entry.seed,
            impact: entry.impact,
          },
          events,
        );
        stateChanged = true;
      }

      let anyFalling = false;
      if (this.activeGrab) {
        anyFalling = true;
        if (this.stepActiveGrab(SIM_DT, events)) {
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
      if (allImpacted && !anyFalling && !this.activeGrab) {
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

  private applyImpact(ownerSlotIndex: number, impact: ImpactOutcome): void {
    for (const craterDto of impact.craters) {
      this.terrain.carveCrater(Crater.fromDTO(craterDto));
    }

    for (const tank of this.tanks) {
      if (tank.alive && tank.burrowed && !this.terrain.isSolidWorld(tank.x, tank.y - 12)) {
        tank.setBurrowed(false);
        tank.resetBurrowTurns();
      }
    }

    const shooter = this.findTank(ownerSlotIndex);
    const shooterTrait = shooter ? this.tankReg.get(shooter.tankId).trait : null;
    const ctx = this.createTraitContext(ownerSlotIndex);

    for (const dmg of impact.damageEvents) {
      const target = this.findTank(dmg.targetSlotIndex);
      if (!target || !target.alive) {
        continue;
      }

      const targetTrait = this.tankReg.get(target.tankId).trait;
      const incoming = targetTrait.onIncomingDamage?.(target, dmg.damage, ctx);
      const effectiveRawDamage = incoming ? incoming.damage : dmg.damage;
      if (incoming?.dropFromAir && target.airborne) {
        target.setAirborne(false);
      }

      const applied = target.applyDamage(effectiveRawDamage, dmg.delayPenalty);
      this.recordHostileHit(shooter, target, applied);
      if (shooter && shooterTrait && applied.actualDamage > 0 && shooter.slotIndex !== target.slotIndex) {
        shooterTrait.onDamageDealt?.(shooter, target, applied.actualDamage, ctx);
      }

      target.applyKnockback(this.terrain, dmg.knockbackX, dmg.knockbackY);
    }

    for (const tank of this.tanks) {
      if (tank.alive) {
        tank.refreshSlope(this.terrain);
      }
    }

    if (impact.hazardCreated) {
      this.hazards.push(HazardZone.fromDTO(impact.hazardCreated));
    }
  }

  private tickHazards(stepEvents?: DomainEvent[]): void {
    const ticks: Array<{ readonly slotIndex: number; readonly damage: number; readonly killed: boolean }> =
      [];

    for (const tank of this.tanks) {
      if (!tank.alive) {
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

      const applied = tank.applyDamage(strongest.damagePerTurn);
      const owner = this.findTank(strongest.ownerSlotIndex);
      this.recordHostileHit(owner, tank, applied);

      ticks.push({
        slotIndex: tank.slotIndex,
        damage: applied.actualDamage,
        killed: applied.killed,
      });
    }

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

  private createTraitContext(sourceSlotIndex: number, stepEvents?: DomainEvent[]): TraitContext {
    return {
      terrain: this.terrain,
      allTanks: this.tanks,
      nextRandom: () => this.rng.next(),
      spawnWolfPup: (owner) => this.spawnWolfPup(owner, stepEvents),
      emitTremor: (centerX, radius, displacements) => {
        this.emitDomainEvent(
          {
            id: this.nextEventId++,
            kind: 'GroundTremor',
            sourceSlotIndex,
            centerX,
            radius,
            displacements,
          },
          stepEvents,
        );
      },
      emitCrit: (slotIndex) => {
        this.emitDomainEvent(
          {
            id: this.nextEventId++,
            kind: 'CritTriggered',
            slotIndex,
          },
          stepEvents,
        );
      },
      startCrocodileGrab: (attacker, victim, toX, toY, damage) => {
        this.activeGrab = {
          attackerSlotIndex: attacker.slotIndex,
          victimSlotIndex: victim.slotIndex,
          toX,
          toY,
          damage,
          elapsedSec: 0,
          thrashDurationSec: 0.72,
          thrown: false,
          throwStartX: victim.x,
          throwStartY: victim.y,
          throwElapsedSec: 0,
          throwDurationSec: 0.55,
        };
      },
      startLeopardJump: (tank, toX, toY, arcHeight) => {
        this.activeJump = {
          slotIndex: tank.slotIndex,
          startX: tank.x,
          startY: tank.y,
          toX,
          toY,
          arcHeight,
          elapsedSec: 0,
          durationSec: 0.42,
        };
        this.emitTankMovedEvent(tank, stepEvents);
      },
      emitTankMoved: (tank) => {
        this.emitTankMovedEvent(tank, stepEvents);
      },
      emitTraitActivated: (slotIndex, traitId, label) => {
        this.emitDomainEvent(
          {
            id: this.nextEventId++,
            kind: 'TraitActivated',
            slotIndex,
            traitId,
            label,
          },
          stepEvents,
        );
      },
    };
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

        const damageEvents: DamageOutcome[] = [];
        for (const tank of this.tanks) {
          if (!tank.alive || tank.burrowed) {
            continue;
          }
          const c = tank.getCenter();
          const dist = Math.hypot(c.x - pos.x, c.y - (pos.y - 6));
          if (dist <= 26 + tank.bodyRadius + 8 || (hitEnemy && tank.slotIndex === hitEnemy.slotIndex)) {
            const applied = tank.applyDamage(75);
            this.recordHostileHit(owner, tank, applied);
            damageEvents.push({
              targetSlotIndex: tank.slotIndex,
              damage: applied.actualDamage,
              knockbackX: 0,
              knockbackY: 0,
              killed: applied.killed,
            });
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
            damageEvents,
          },
          stepEvents,
        );
      } else {
        remaining.push(pup);
      }
    }

    this.summons = remaining;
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

      const hpBeforeTrait = next.hp;
      const trait = this.tankReg.get(next.tankId).trait;
      trait.onTurnStart?.(next, this.createTraitContext(next.slotIndex, stepEvents));

      if (next.burrowed && next.hp < hpBeforeTrait) {
        this.emitDomainEvent(
          {
            id: this.nextEventId++,
            kind: 'StatusTicked',
            slotIndex: next.slotIndex,
            status: 'suffocation',
            damage: hpBeforeTrait - next.hp,
            killed: !next.alive,
          },
          stepEvents,
        );
      }

      this.tickWolfPups(next.slotIndex, stepEvents);

      if (next.alive && next.bleedTurns > 0) {
        const bleed = next.tickBleed();
        if (bleed.damage > 0) {
          this.emitDomainEvent(
            {
              id: this.nextEventId++,
              kind: 'StatusTicked',
              slotIndex: next.slotIndex,
              status: 'bleed',
              damage: bleed.damage,
              killed: bleed.killed,
            },
            stepEvents,
          );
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
      },
      collector,
    );
  }

  private recordHostileHit(
    attacker: Tank | null,
    victim: Tank,
    applied: DamageApplied,
  ): void {
    if (attacker && victim.team !== attacker.team) {
      attacker.recordDamageDealt(applied.actualDamage);
      if (applied.killed) {
        attacker.recordKill();
      }
    }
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

  private stepActiveJump(dtSec: number, events: DomainEvent[]): boolean {
    const jump = this.activeJump;
    if (!jump) {
      return false;
    }
    const tank = this.findTank(jump.slotIndex);
    if (!tank || !tank.alive) {
      this.activeJump = null;
      return false;
    }
    jump.elapsedSec += dtSec;
    const t = Math.min(1, jump.elapsedSec / jump.durationSec);
    const curX = Math.max(20, Math.min(this.terrain.width - 20, jump.startX + (jump.toX - jump.startX) * t));
    const curY = Math.max(
      0,
      Math.min(
        this.terrain.height + 30,
        jump.startY + (jump.toY - jump.startY) * t - Math.sin(t * Math.PI) * jump.arcHeight,
      ),
    );
    tank.setPosition(curX, curY);
    if (t >= 1) {
      tank.refreshSlope(this.terrain);
      this.activeJump = null;
    }
    this.emitTankMovedEvent(tank, events);
    return true;
  }

  private stepActiveGrab(dtSec: number, events: DomainEvent[]): boolean {
    const grab = this.activeGrab;
    if (!grab) {
      return false;
    }
    const attacker = this.findTank(grab.attackerSlotIndex);
    const victim = this.findTank(grab.victimSlotIndex);
    if (!attacker || !victim || !attacker.alive || !victim.alive) {
      this.activeGrab = null;
      return false;
    }

    if (!grab.thrown) {
      grab.elapsedSec += dtSec;
      const shakeX = Math.sin(grab.elapsedSec * 38) * 16;
      const shakeY = Math.cos(grab.elapsedSec * 30) * 8;
      const jawX = Math.max(20, Math.min(this.terrain.width - 20, attacker.x + attacker.facing * 26 + shakeX));
      const jawY = Math.max(0, Math.min(this.terrain.height + 30, attacker.y - 12 + shakeY));
      victim.setPosition(jawX, jawY);
      this.emitTankMovedEvent(victim, events);

      if (grab.elapsedSec >= grab.thrashDurationSec) {
        const applied = victim.applyDamage(grab.damage);
        this.recordHostileHit(attacker, victim, applied);
        this.emitDomainEvent(
          {
            id: this.nextEventId++,
            kind: 'CrocodileThrow',
            attackerSlotIndex: attacker.slotIndex,
            victimSlotIndex: victim.slotIndex,
            toX: grab.toX,
            toY: grab.toY,
            damage: applied.actualDamage,
          },
          events,
        );
        if (!victim.alive) {
          this.activeGrab = null;
          this.checkWinnerInternal(events);
          return true;
        }
        grab.thrown = true;
        grab.throwStartX = victim.x;
        grab.throwStartY = victim.y;
        grab.throwElapsedSec = 0;
      }
      return true;
    }

    grab.throwElapsedSec += dtSec;
    const t = Math.min(1, grab.throwElapsedSec / grab.throwDurationSec);
    const arcHeight = 95;
    const curX = Math.max(20, Math.min(this.terrain.width - 20, grab.throwStartX + (grab.toX - grab.throwStartX) * t));
    const curY = Math.max(
      0,
      Math.min(
        this.terrain.height + 30,
        grab.throwStartY + (Math.max(40, grab.toY - 16) - grab.throwStartY) * t - Math.sin(t * Math.PI) * arcHeight,
      ),
    );
    victim.setPosition(curX, curY);
    this.emitTankMovedEvent(victim, events);

    if (t >= 1) {
      this.activeGrab = null;
    }
    return true;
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
      if (this.activeGrab && tank.slotIndex === this.activeGrab.victimSlotIndex) {
        continue;
      }
      if (this.activeJump && tank.slotIndex === this.activeJump.slotIndex) {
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
          const applied = tank.applyDamage(fallDmg);
          this.emitDomainEvent(
            {
              id: this.nextEventId++,
              kind: 'StatusTicked',
              slotIndex: tank.slotIndex,
              status: 'fall',
              damage: applied.actualDamage,
              killed: applied.killed,
            },
            events,
          );
          anyChanged = true;
        }
      }
      if (grav.bungeeKilled) {
        let killerSlotIndex: number | null = null;
        if (shooterSlotIndex !== null && shooterSlotIndex !== tank.slotIndex) {
          const shooter = this.findTank(shooterSlotIndex);
          if (shooter && shooter.team !== tank.team) {
            shooter.recordKill();
            killerSlotIndex = shooter.slotIndex;
          }
        }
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
