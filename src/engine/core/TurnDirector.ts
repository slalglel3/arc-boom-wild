import { AiTurnRunner } from '../ai/AiTurnRunner.js';
import type { ISimulationClock, TimerHandle } from './Clock.js';
import type { DomainEvent } from './DomainEvents.js';
import type { ExecuteTraitCommand, FireCommand, PassTurnCommand } from './MatchCommands.js';
import type { MatchEngine } from './MatchEngine.js';
import type { TurnLaunchPayload, TurnResolution } from './MatchViews.js';
import type { TraitActionResult } from '../traits/AnimalTrait.js';

export interface TurnDirectorCallbacks {
  onTurnLaunched?(launch: TurnLaunchPayload): void;
  onTurnResolved?(resolution: TurnResolution): void;
  onTurnTimerTick?(activeSlotIndex: number, timeLeftSec: number): void;
  onTankMoved?(ev: Extract<DomainEvent, { kind: 'TankMoved' }>): void;
  onAimUpdated?(ev: Extract<DomainEvent, { kind: 'TankAimed' }>): void;
  onTraitExecuted?(ev: Extract<DomainEvent, { kind: 'TraitActivated' }>): void;
  onMatchStateChanged?(): void;
}

export interface TurnDirectorOptions {
  readonly engine: MatchEngine;
  readonly clock: ISimulationClock;
  readonly simIntervalMs?: number;
  readonly timerIntervalMs?: number;
  readonly callbacks?: TurnDirectorCallbacks;
}

/**
 * Shared real-time turn orchestrator driving simulation stepping, human turn countdowns,
 * and AI turn execution across both LocalMatchSession and server RoomSession.
 */
export class TurnDirector {
  private readonly engine: MatchEngine;
  private readonly clock: ISimulationClock;
  private readonly simIntervalMs: number;
  private readonly timerIntervalMs: number;
  private readonly callbacks: TurnDirectorCallbacks | undefined;
  private readonly aiRunner: AiTurnRunner;

  private running = false;
  private simTimer: TimerHandle | null = null;
  private ambientTimer: TimerHandle | null = null;
  private turnTimer: TimerHandle | null = null;
  private unsubscribeEngine: (() => void) | null = null;

  constructor(options: TurnDirectorOptions) {
    this.engine = options.engine;
    this.clock = options.clock;
    this.simIntervalMs = options.simIntervalMs ?? 16;
    this.timerIntervalMs = options.timerIntervalMs ?? 1000;
    this.callbacks = options.callbacks;
    this.aiRunner = new AiTurnRunner({
      engine: this.engine,
      clock: this.clock,
    });
  }

  public start(): void {
    if (this.running) {
      return;
    }
    this.running = true;

    this.unsubscribeEngine = this.engine.subscribe((ev) => {
      if (ev.kind === 'TankMoved') {
        this.callbacks?.onTankMoved?.(ev);
        if (!ev.alive || this.engine.getPhase() === 'gameover') {
          this.stopTurnDrivers();
          this.callbacks?.onMatchStateChanged?.();
          if (this.running && this.engine.getPhase() === 'aiming') {
            this.scheduleCurrentTurn();
          }
        } else if (
          this.running &&
          !this.ambientTimer &&
          this.engine.getPhase() === 'aiming' &&
          !this.engine.isAmbientIdle()
        ) {
          this.ensureAmbientLoop();
        }
        return;
      }
      if (ev.kind === 'TankAimed') {
        this.callbacks?.onAimUpdated?.(ev);
        return;
      }
      if (ev.kind === 'TraitActivated') {
        this.callbacks?.onTraitExecuted?.(ev);
        return;
      }
      if (ev.kind === 'MatchEnded') {
        this.stopTurnDrivers();
        this.stopSimulationLoop();
        this.callbacks?.onMatchStateChanged?.();
      }
    });

    const phase = this.engine.getPhase();
    if (phase === 'aiming') {
      this.scheduleCurrentTurn();
    } else if (phase === 'resolving') {
      this.startSimulationLoop();
    }
  }

  public stop(): void {
    if (!this.running) {
      return;
    }
    this.running = false;
    this.stopTurnDrivers();
    this.stopSimulationLoop();
    if (this.unsubscribeEngine) {
      this.unsubscribeEngine();
      this.unsubscribeEngine = null;
    }
  }

  public isRunning(): boolean {
    return this.running;
  }

  public executeFire(cmd: FireCommand): TurnLaunchPayload | null {
    const launch = this.engine.beginFire(cmd);
    if (!launch) {
      return null;
    }

    this.stopTurnDrivers();
    this.callbacks?.onTurnLaunched?.(launch);
    this.callbacks?.onMatchStateChanged?.();

    if (this.running) {
      this.startSimulationLoop();
    }
    return launch;
  }

  public executePass(cmd: PassTurnCommand): TurnLaunchPayload | null {
    const launch = this.engine.beginPassTurn(cmd);
    if (!launch) {
      return null;
    }

    this.stopTurnDrivers();
    this.callbacks?.onTurnLaunched?.(launch);
    this.callbacks?.onMatchStateChanged?.();

    if (this.running) {
      this.startSimulationLoop();
    }
    return launch;
  }

  public executeTrait(cmd: ExecuteTraitCommand): TraitActionResult {
    const res = this.engine.executeTrait(cmd);
    if (!res.ok) {
      return res;
    }

    if (res.consumesShot) {
      this.stopTurnDrivers();
      const launch = (res as TraitActionResult & { readonly launch?: TurnLaunchPayload }).launch;
      if (launch) {
        this.callbacks?.onTurnLaunched?.(launch);
      }
      this.callbacks?.onMatchStateChanged?.();
      if (this.running && this.engine.getPhase() === 'resolving') {
        this.startSimulationLoop();
      }
    } else {
      this.callbacks?.onMatchStateChanged?.();
    }

    return res;
  }

  private scheduleCurrentTurn(): void {
    this.stopTurnDrivers();
    if (!this.running || this.engine.getPhase() !== 'aiming') {
      return;
    }

    const activeTank = this.engine.getActiveTankView();
    if (!activeTank || !activeTank.alive) {
      return;
    }

    if (activeTank.kind === 'ai') {
      const slotIndex = activeTank.slotIndex;
      this.aiRunner.runTurn(slotIndex, (shotPlan) => {
        if (!this.running) {
          return;
        }
        const launch = this.executeFire({
          slotIndex,
          weaponSlot: shotPlan.weaponSlot,
          power: shotPlan.power,
          angleDeg: shotPlan.angleDeg,
          facing: shotPlan.facing,
        });
        if (!launch && this.running && this.engine.getPhase() === 'aiming') {
          this.executePass({ slotIndex });
        }
      });
      return;
    }

    this.turnTimer = this.clock.setInterval(() => {
      if (!this.running || this.engine.getPhase() !== 'aiming') {
        this.stopTurnTimer();
        return;
      }
      const remaining = this.engine.tickTurnTimer(1);
      const activeSlot = this.engine.getActiveSlotIndex();
      if (activeSlot !== null) {
        this.callbacks?.onTurnTimerTick?.(activeSlot, remaining);
      }
      if (remaining <= 0 && activeSlot !== null) {
        this.executePass({ slotIndex: activeSlot });
      }
    }, this.timerIntervalMs);
  }

  private startSimulationLoop(): void {
    this.stopSimulationLoop();
    let lastTickMs = this.clock.nowMs();

    this.simTimer = this.clock.setInterval(() => {
      if (!this.running) {
        this.stopSimulationLoop();
        return;
      }

      const nowMs = this.clock.nowMs();
      const elapsedSec = (nowMs - lastTickMs) / 1000;
      const dtSec = elapsedSec > 0 ? elapsedSec : this.simIntervalMs / 1000;
      lastTickMs = nowMs;

      const res = this.engine.stepSimulation(dtSec);
      if (res.turnFinished && res.resolution) {
        this.stopSimulationLoop();
        this.callbacks?.onTurnResolved?.(res.resolution);
        this.callbacks?.onMatchStateChanged?.();
        if (this.running && this.engine.getPhase() === 'aiming') {
          this.scheduleCurrentTurn();
        }
      } else if (res.stateChanged) {
        this.callbacks?.onMatchStateChanged?.();
      }
    }, this.simIntervalMs);
  }

  private stopTurnDrivers(): void {
    this.stopTurnTimer();
    this.stopAmbientLoop();
    this.aiRunner.cancel();
  }

  private ensureAmbientLoop(): void {
    if (this.ambientTimer || !this.running) {
      return;
    }
    let lastTickMs = this.clock.nowMs();
    this.ambientTimer = this.clock.setInterval(() => {
      if (!this.running || this.engine.getPhase() !== 'aiming') {
        this.stopAmbientLoop();
        return;
      }
      const nowMs = this.clock.nowMs();
      const elapsedSec = (nowMs - lastTickMs) / 1000;
      const dtSec = elapsedSec > 0 ? elapsedSec : this.simIntervalMs / 1000;
      lastTickMs = nowMs;

      const res = this.engine.stepAmbient(dtSec);
      if (res.stateChanged) {
        this.callbacks?.onMatchStateChanged?.();
      }
      if (this.engine.isAmbientIdle()) {
        this.stopAmbientLoop();
      }
    }, this.simIntervalMs);
  }

  private stopAmbientLoop(): void {
    if (this.ambientTimer) {
      this.ambientTimer.cancel();
      this.ambientTimer = null;
    }
  }

  private stopTurnTimer(): void {
    if (this.turnTimer) {
      this.turnTimer.cancel();
      this.turnTimer = null;
    }
  }

  private stopSimulationLoop(): void {
    if (this.simTimer) {
      this.simTimer.cancel();
      this.simTimer = null;
    }
  }
}
