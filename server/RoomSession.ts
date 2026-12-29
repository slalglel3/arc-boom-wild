import type { ISimulationClock } from '../src/engine/core/Clock.js';
import { MatchEngine } from '../src/engine/core/MatchEngine.js';
import type {
  MatchPhase,
  MatchSnapshotDTO,
  ReadonlyMatchView,
  TeamMode,
  TurnLaunchPayload,
} from '../src/engine/core/MatchViews.js';
import { TurnDirector } from '../src/engine/core/TurnDirector.js';
import type { CombatantConfig, ReadonlyTankView } from '../src/engine/entities/Tank.js';
import type { ServerMessage } from '../src/engine/protocol/Messages.js';
import type { RoomState } from '../src/engine/protocol/RoomTypes.js';
import type { MapId } from '../src/engine/terrain/MapGenerator.js';
import type { TraitActionResult } from '../src/engine/traits/AnimalTrait.js';
import type { WeaponSlot } from '../src/engine/weapons/WeaponBehavior.js';

export interface RoomSessionBroadcasts {
  broadcast(msg: ServerMessage): void;
  buildRoomState(): RoomState;
}

export interface RoomSessionOptions {
  readonly seed: number;
  readonly mapId: MapId;
  readonly teamMode: TeamMode;
  readonly combatants: readonly CombatantConfig[];
  readonly clock: ISimulationClock;
  readonly simIntervalMs?: number;
  readonly timerIntervalMs?: number;
  readonly broadcasts: RoomSessionBroadcasts;
}

/**
 * Authoritative live battle session for a single multiplayer room, delegating
 * deterministic simulation, turn timers, and AI orchestration to MatchEngine + TurnDirector.
 */
export class RoomSession {
  private readonly engine: MatchEngine;
  private readonly director: TurnDirector;
  private readonly broadcasts: RoomSessionBroadcasts;

  constructor(options: RoomSessionOptions) {
    this.broadcasts = options.broadcasts;
    this.engine = new MatchEngine({
      seed: options.seed,
      mapId: options.mapId,
      teamMode: options.teamMode,
      combatants: options.combatants,
    });

    this.director = new TurnDirector({
      engine: this.engine,
      clock: options.clock,
      simIntervalMs: options.simIntervalMs ?? 16,
      timerIntervalMs: options.timerIntervalMs ?? 1000,
      callbacks: {
        onTankMoved: (ev) => {
          const winner = this.engine.getWinner();
          this.broadcasts.broadcast({
            type: 'tank_moved',
            slotIndex: ev.slotIndex,
            x: ev.x,
            y: ev.y,
            facing: ev.facing,
            fuel: ev.fuel,
            slopeDeg: ev.slopeDeg,
            alive: ev.alive,
            ...(ev.deathReason !== undefined ? { deathReason: ev.deathReason } : {}),
            ...(ev.vx !== undefined ? { vx: ev.vx } : {}),
            ...(ev.vy !== undefined ? { vy: ev.vy } : {}),
            ...(ev.airborne !== undefined ? { airborne: ev.airborne } : {}),
            ...(ev.burrowed !== undefined ? { burrowed: ev.burrowed } : {}),
            ...(ev.submerged !== undefined ? { submerged: ev.submerged } : {}),
            ...(ev.stealthed !== undefined ? { stealthed: ev.stealthed } : {}),
            ...(ev.defenseMode !== undefined ? { defenseMode: ev.defenseMode } : {}),
            ...(ev.hp !== undefined ? { hp: ev.hp } : {}),
            winnerTeam: winner.team,
            winnerLabel: winner.label,
          });
          if (!ev.alive || this.engine.getPhase() === 'gameover') {
            this.broadcasts.broadcast({
              type: 'room_state',
              state: this.broadcasts.buildRoomState(),
            });
          }
        },
        onAimUpdated: (ev) => {
          this.broadcasts.broadcast({
            type: 'aim_updated',
            slotIndex: ev.slotIndex,
            facing: ev.facing,
            aimAngleDeg: ev.aimAngleDeg,
            weaponSlot: ev.weaponSlot,
            aimRevision: ev.aimRevision,
          });
        },
        onTraitExecuted: (ev) => {
          this.broadcasts.broadcast({
            type: 'trait_executed',
            slotIndex: ev.slotIndex,
            traitId: ev.traitId,
            label: ev.label,
            state: this.broadcasts.buildRoomState(),
          });
        },
        onTurnLaunched: (launch) => {
          this.broadcasts.broadcast({
            type: 'turn_launched',
            ...launch,
          });
        },
        onTurnResolved: (resolution) => {
          this.broadcasts.broadcast({
            type: 'turn_resolved',
            resolution,
            state: this.broadcasts.buildRoomState(),
          });
        },
        onTurnTimerTick: (activeSlotIndex, timeLeftSec) => {
          this.broadcasts.broadcast({
            type: 'turn_timer',
            activeSlotIndex,
            timeLeftSec,
          });
        },
      },
    });
  }

  public start(): void {
    this.director.start();
  }

  public destroy(): void {
    this.director.stop();
  }

  public handleMove(slotIndex: number, dir: -1 | 1, dtSec: number): boolean {
    if (this.engine.getPhase() !== 'aiming' || this.engine.getActiveSlotIndex() !== slotIndex) {
      return false;
    }
    return this.engine.moveTank({ slotIndex, dir, dtSec });
  }

  public handleMoveVertical(slotIndex: number, dirY: -1 | 1, dtSec: number): boolean {
    if (this.engine.getPhase() !== 'aiming' || this.engine.getActiveSlotIndex() !== slotIndex) {
      return false;
    }
    if (dirY !== -1 && dirY !== 1) {
      return false;
    }
    if (!Number.isFinite(dtSec) || dtSec <= 0) {
      return false;
    }
    const clampedDt = Math.min(0.1, Math.max(0.01, dtSec));
    return this.engine.moveTankVertical({ slotIndex, dirY, dtSec: clampedDt });
  }

  public handleAim(
    slotIndex: number,
    updates: {
      facing?: 1 | -1;
      aimAngleDeg?: number;
      weaponSlot?: WeaponSlot;
      aimRevision?: number;
    },
  ): boolean {
    return this.engine.updateAim({
      slotIndex,
      facing: updates.facing,
      aimAngleDeg: updates.aimAngleDeg,
      weaponSlot: updates.weaponSlot,
      aimRevision: updates.aimRevision,
    });
  }

  public handleFire(
    slotIndex: number,
    params: { power: number; angleDeg: number; facing: 1 | -1; weaponSlot: WeaponSlot },
  ): TurnLaunchPayload | null {
    return this.director.executeFire({
      slotIndex,
      power: params.power,
      angleDeg: params.angleDeg,
      facing: params.facing,
      weaponSlot: params.weaponSlot,
    });
  }

  public handlePass(slotIndex: number): TurnLaunchPayload | null {
    return this.director.executePass({ slotIndex });
  }

  public handleTrait(slotIndex: number): TraitActionResult {
    return this.director.executeTrait({ slotIndex });
  }

  public getSnapshot(): MatchSnapshotDTO {
    return this.engine.toSnapshot();
  }

  public getReadView(): ReadonlyMatchView {
    return this.engine.getReadView();
  }

  public getActiveCombatantView(): ReadonlyTankView | null {
    return this.engine.getActiveTankView();
  }

  public findCombatantByPlayerId(playerId: string): ReadonlyTankView | null {
    return this.engine.getReadView().combatants.find((c) => c.id === playerId) ?? null;
  }

  public getCombatantBySlotIndex(slotIndex: number): ReadonlyTankView | null {
    return this.engine.getReadView().combatants.find((c) => c.slotIndex === slotIndex) ?? null;
  }

  public getWinner(): { readonly team: number | null; readonly label: string | null } {
    return this.engine.getWinner();
  }

  public getPhase(): MatchPhase {
    return this.engine.getPhase();
  }
}
