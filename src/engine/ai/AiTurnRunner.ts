import { TankRegistry, tankRegistry } from '../../registry/TankRegistry.js';
import type { ISimulationClock, TimerHandle } from '../core/Clock.js';
import type { MatchEngine } from '../core/MatchEngine.js';
import { AiTacticalPlanner } from './AiTacticalPlanner.js';
import type { AiMovePlan, AiShotPlan } from './AiTacticalPlanner.js';

export interface AiTurnRunnerOptions {
  readonly engine: MatchEngine;
  readonly clock: ISimulationClock;
  readonly planner?: AiTacticalPlanner;
  readonly tankRegistry?: TankRegistry;
}

const CAMERA_ARRIVAL_MS = 850;
const MOVE_STEP_MS = 55;
const AIM_SWEEP_STEPS = 6;
const AIM_SWEEP_STEP_MS = 48;
const LOCK_ON_MS = 280;

/**
 * Clock-driven AI turn state machine that executes movement first, then computes
 * the ballistic shot plan at the tank's final settled coordinates, sweeps aim, and fires.
 */
export class AiTurnRunner {
  private readonly engine: MatchEngine;
  private readonly clock: ISimulationClock;
  private readonly planner: AiTacticalPlanner;
  private readonly tankReg: TankRegistry;

  private activeTimer: TimerHandle | null = null;
  private runToken = 0;

  constructor(options: AiTurnRunnerOptions) {
    this.engine = options.engine;
    this.clock = options.clock;
    this.tankReg = options.tankRegistry ?? tankRegistry;
    this.planner = options.planner ?? new AiTacticalPlanner(this.tankReg);
  }

  public runTurn(slotIndex: number, onFire: (plan: AiShotPlan) => void): void {
    this.cancel();
    const token = ++this.runToken;

    this.schedule(token, CAMERA_ARRIVAL_MS, () => {
      if (!this.isTurnActive(token, slotIndex)) {
        return;
      }

      const movePlan = this.planner.planMovement(this.engine.getReadView(), slotIndex);
      this.executeMovementPhase(token, slotIndex, movePlan, 0, () => {
        if (!this.isTurnActive(token, slotIndex)) {
          return;
        }

        const shotPlan = this.planner.planShot(this.engine.getReadView(), slotIndex, this.tankReg);
        const activeTank = this.engine.getActiveTankView();
        const startAngle = activeTank ? activeTank.aimAngleDeg : shotPlan.angleDeg;

        this.engine.updateAim({
          slotIndex,
          facing: shotPlan.facing,
          weaponSlot: shotPlan.weaponSlot,
        });

        this.executeAimSweep(token, slotIndex, startAngle, shotPlan, 1, onFire);
      });
    });
  }

  public cancel(): void {
    this.runToken += 1;
    if (this.activeTimer) {
      this.activeTimer.cancel();
      this.activeTimer = null;
    }
  }

  private executeMovementPhase(
    token: number,
    slotIndex: number,
    movePlan: AiMovePlan,
    completedSteps: number,
    onDone: () => void,
  ): void {
    if (!this.isTurnActive(token, slotIndex)) {
      return;
    }
    if (movePlan.moveDir === 0 || completedSteps >= movePlan.moveSteps) {
      onDone();
      return;
    }

    this.schedule(token, MOVE_STEP_MS, () => {
      if (!this.isTurnActive(token, slotIndex)) {
        return;
      }
      const moved = this.engine.moveTank({
        slotIndex,
        dir: movePlan.moveDir as -1 | 1,
        dtSec: MOVE_STEP_MS / 1000,
      });
      if (!moved || !this.isTurnActive(token, slotIndex)) {
        onDone();
        return;
      }
      this.executeMovementPhase(token, slotIndex, movePlan, completedSteps + 1, onDone);
    });
  }

  private executeAimSweep(
    token: number,
    slotIndex: number,
    startAngle: number,
    shotPlan: AiShotPlan,
    step: number,
    onFire: (plan: AiShotPlan) => void,
  ): void {
    if (!this.isTurnActive(token, slotIndex)) {
      return;
    }

    if (step > AIM_SWEEP_STEPS) {
      this.schedule(token, LOCK_ON_MS, () => {
        if (!this.isTurnActive(token, slotIndex)) {
          return;
        }
        this.activeTimer = null;
        onFire(shotPlan);
      });
      return;
    }

    this.schedule(token, AIM_SWEEP_STEP_MS, () => {
      if (!this.isTurnActive(token, slotIndex)) {
        return;
      }
      const t = step / AIM_SWEEP_STEPS;
      const angleDeg = Math.round(startAngle + (shotPlan.angleDeg - startAngle) * t);
      this.engine.updateAim({
        slotIndex,
        aimAngleDeg: angleDeg,
      });
      this.executeAimSweep(token, slotIndex, startAngle, shotPlan, step + 1, onFire);
    });
  }

  private schedule(token: number, delayMs: number, fn: () => void): void {
    if (this.activeTimer) {
      this.activeTimer.cancel();
      this.activeTimer = null;
    }
    this.activeTimer = this.clock.setTimeout(() => {
      if (token !== this.runToken) {
        return;
      }
      this.activeTimer = null;
      fn();
    }, delayMs);
  }

  private isTurnActive(token: number, slotIndex: number): boolean {
    if (token !== this.runToken) {
      return false;
    }
    if (this.engine.getPhase() !== 'aiming' || this.engine.getActiveSlotIndex() !== slotIndex) {
      return false;
    }
    const active = this.engine.getActiveTankView();
    return active !== null && active.alive;
  }
}
