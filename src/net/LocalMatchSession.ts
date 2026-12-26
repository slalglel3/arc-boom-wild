import { RealTimeClock } from '../engine/core/Clock.js';
import type { ISimulationClock } from '../engine/core/Clock.js';
import type { DomainEventListener } from '../engine/core/DomainEvents.js';
import { MatchEngine } from '../engine/core/MatchEngine.js';
import type { MatchEngineOptions } from '../engine/core/MatchEngine.js';
import type { ReadonlyMatchView } from '../engine/core/MatchViews.js';
import { TurnDirector } from '../engine/core/TurnDirector.js';
import type { WeaponSlot } from '../engine/weapons/WeaponBehavior.js';
import type { IMatchSession } from './MatchSession.js';

export interface LocalMatchSessionOptions {
  readonly engineOptions?: MatchEngineOptions;
  readonly engine?: MatchEngine;
  readonly clock?: ISimulationClock;
  readonly simIntervalMs?: number;
  readonly timerIntervalMs?: number;
  readonly autoStart?: boolean;
}

/**
 * Local single-device match session wrapping MatchEngine and TurnDirector behind IMatchSession.
 */
export class LocalMatchSession implements IMatchSession {
  public readonly mode = 'local' as const;

  private readonly engine: MatchEngine;
  private readonly clock: ISimulationClock;
  private readonly director: TurnDirector;
  private readonly stateListeners = new Set<(view: ReadonlyMatchView) => void>();
  private disposed = false;

  constructor(options: LocalMatchSessionOptions) {
    if (options.engine) {
      this.engine = options.engine;
    } else if (options.engineOptions) {
      this.engine = new MatchEngine(options.engineOptions);
    } else {
      throw new Error('LocalMatchSession requires either engine or engineOptions');
    }

    this.clock = options.clock ?? new RealTimeClock();
    this.director = new TurnDirector({
      engine: this.engine,
      clock: this.clock,
      simIntervalMs: options.simIntervalMs ?? 16,
      timerIntervalMs: options.timerIntervalMs ?? 1000,
      callbacks: {
        onTankMoved: () => {
          if (this.engine.getPhase() !== 'resolving') {
            this.notifyState();
          }
        },
        onAimUpdated: () => this.notifyState(),
        onTurnLaunched: () => this.notifyState(),
        onTurnResolved: () => this.notifyState(),
        onTurnTimerTick: () => this.notifyState(),
        onMatchStateChanged: () => this.notifyState(),
      },
    });

    if (options.autoStart !== false) {
      this.director.start();
    }
  }

  public get mySlotIndex(): number | null {
    const active = this.engine.getActiveTankView();
    if (active && active.kind === 'human') {
      return active.slotIndex;
    }
    const firstHuman = this.engine.getReadView().combatants.find((c) => c.kind === 'human');
    return firstHuman ? firstHuman.slotIndex : null;
  }

  public start(): void {
    if (!this.disposed) {
      this.director.start();
    }
  }

  public getReadView(): ReadonlyMatchView | null {
    return this.engine.getReadView();
  }

  public subscribeEvents(listener: DomainEventListener): () => void {
    return this.engine.subscribe(listener);
  }

  public subscribeState(listener: (view: ReadonlyMatchView) => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  public move(dir: -1 | 1, dtSec: number): void {
    if (this.disposed) {
      return;
    }
    const active = this.engine.getActiveTankView();
    if (!active || active.kind !== 'human') {
      return;
    }
    this.engine.moveTank({ slotIndex: active.slotIndex, dir, dtSec });
  }

  public moveVertical(dirY: -1 | 1, dtSec: number): void {
    if (this.disposed) {
      return;
    }
    const active = this.engine.getActiveTankView();
    if (!active || active.kind !== 'human' || !active.airborne) {
      return;
    }
    this.engine.moveTankVertical({ slotIndex: active.slotIndex, dirY, dtSec });
  }

  public updateAim(
    slotIndex: number,
    updates: { facing?: 1 | -1; aimAngleDeg?: number; weaponSlot?: WeaponSlot },
  ): void {
    if (this.disposed) {
      return;
    }
    this.engine.updateAim({
      slotIndex,
      facing: updates.facing,
      aimAngleDeg: updates.aimAngleDeg,
      weaponSlot: updates.weaponSlot,
    });
  }

  public fire(params: {
    power: number;
    angleDeg: number;
    facing: 1 | -1;
    weaponSlot: WeaponSlot;
  }): void {
    if (this.disposed) {
      return;
    }
    const active = this.engine.getActiveTankView();
    if (!active || active.kind !== 'human') {
      return;
    }
    this.director.executeFire({
      slotIndex: active.slotIndex,
      power: params.power,
      angleDeg: params.angleDeg,
      facing: params.facing,
      weaponSlot: params.weaponSlot,
    });
  }

  public passTurn(): void {
    if (this.disposed) {
      return;
    }
    const active = this.engine.getActiveTankView();
    if (!active || active.kind !== 'human') {
      return;
    }
    this.director.executePass({ slotIndex: active.slotIndex });
  }

  public executeTrait(): void {
    if (this.disposed) {
      return;
    }
    const active = this.engine.getActiveTankView();
    if (!active || active.kind !== 'human') {
      return;
    }
    this.director.executeTrait({ slotIndex: active.slotIndex });
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.director.stop();
    this.stateListeners.clear();
  }

  private notifyState(): void {
    if (this.disposed || this.stateListeners.size === 0) {
      return;
    }
    const view = this.engine.getReadView();
    for (const listener of [...this.stateListeners]) {
      listener(view);
    }
  }
}
