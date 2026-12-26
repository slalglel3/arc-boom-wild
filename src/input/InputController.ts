import { RealTimeClock } from '../engine/core/Clock.js';
import type { ISimulationClock, TimerHandle } from '../engine/core/Clock.js';
import type { ReadonlyMatchView } from '../engine/core/MatchViews.js';
import type { WeaponSlot } from '../engine/weapons/WeaponBehavior.js';
import type { IMatchSession } from '../net/MatchSession.js';
import type { ChargeController } from './ChargeController.js';

export type HoldDirection = -1 | 0 | 1;

export interface KeyboardEventTarget {
  addEventListener(type: string, listener: (ev: Event) => void): void;
  removeEventListener(type: string, listener: (ev: Event) => void): void;
}

interface KeyboardLikeEvent {
  readonly key?: string;
  readonly code?: string;
  readonly repeat?: boolean;
  readonly target?: { readonly tagName?: string } | null;
  preventDefault?(): void;
}

export interface InputControllerOptions {
  readonly session: IMatchSession;
  readonly charge: ChargeController;
  readonly clock?: ISimulationClock;
  readonly holdIntervalMs?: number;
  readonly angleStepDeg?: number;
}

const DEFAULT_HOLD_INTERVAL_MS = 50;
const DEFAULT_ANGLE_STEP_DEG = 1;
const MIN_AIM_ANGLE_DEG = 5;
const MAX_AIM_ANGLE_DEG = 85;

/**
 * Pure TypeScript unified keyboard and imperative hold controller bound to IMatchSession,
 * ChargeController, and ISimulationClock (50ms hold cadence + Pre-Aim support).
 */
export class InputController {
  private readonly session: IMatchSession;
  private readonly charge: ChargeController;
  private readonly clock: ISimulationClock;
  private readonly holdIntervalMs: number;
  private readonly angleStepDeg: number;

  private readonly pressedKeys = new Set<string>();
  private moveHold: HoldDirection = 0;
  private angleHold: HoldDirection = 0;
  private holdTimer: TimerHandle | null = null;
  private attachedTarget: KeyboardEventTarget | null = null;
  private unsubscribeEvents: (() => void) | null = null;
  private disposed = false;

  private readonly boundKeyDown = (ev: Event): void => {
    this.handleKeyDown(ev as unknown as KeyboardLikeEvent);
  };

  private readonly boundKeyUp = (ev: Event): void => {
    this.handleKeyUp(ev as unknown as KeyboardLikeEvent);
  };

  private readonly boundBlur = (): void => {
    this.resetActiveInputs();
  };

  constructor(options: InputControllerOptions) {
    this.session = options.session;
    this.charge = options.charge;
    this.clock = options.clock ?? new RealTimeClock();
    this.holdIntervalMs = Math.max(10, options.holdIntervalMs ?? DEFAULT_HOLD_INTERVAL_MS);
    this.angleStepDeg = Math.max(1, options.angleStepDeg ?? DEFAULT_ANGLE_STEP_DEG);

    this.unsubscribeEvents = this.session.subscribeEvents((ev) => {
      if (ev.kind === 'TurnStarted' || ev.kind === 'MatchEnded') {
        if (this.charge.isCharging()) {
          this.charge.cancelCharge();
        }
      }
    });
  }

  public setMoveHold(dir: HoldDirection): void {
    if (this.disposed) {
      return;
    }
    this.moveHold = dir;
    this.syncHoldTimer();
  }

  public setAngleHold(dir: HoldDirection): void {
    if (this.disposed) {
      return;
    }
    this.angleHold = dir;
    this.syncHoldTimer();
  }

  public getMoveHold(): HoldDirection {
    return this.moveHold;
  }

  public getAngleHold(): HoldDirection {
    return this.angleHold;
  }

  public triggerFire(overridePower?: number): boolean {
    if (this.disposed) {
      return false;
    }
    const view = this.session.getReadView();
    if (!view || !this.isMyActiveTurn(view) || view.activeSlotIndex === null) {
      return false;
    }

    const activeTank = view.combatants.find((c) => c.slotIndex === view.activeSlotIndex);
    if (!activeTank || !activeTank.alive) {
      return false;
    }

    let rawPower: number;
    if (overridePower !== undefined) {
      if (this.charge.isCharging()) {
        this.charge.cancelCharge();
      }
      rawPower = overridePower;
    } else if (this.charge.isCharging()) {
      rawPower = this.charge.releaseCharge() ?? this.charge.getPower();
    } else {
      rawPower = this.charge.getPower();
    }

    const power = Math.max(1, Math.min(100, Math.round(rawPower)));
    this.session.fire({
      power,
      angleDeg: activeTank.aimAngleDeg,
      facing: activeTank.facing,
      weaponSlot: activeTank.selectedWeapon,
    });
    return true;
  }

  public attachWindow(target: KeyboardEventTarget): void {
    if (this.disposed) {
      return;
    }
    this.detach();
    this.attachedTarget = target;
    target.addEventListener('keydown', this.boundKeyDown);
    target.addEventListener('keyup', this.boundKeyUp);
    target.addEventListener('blur', this.boundBlur);
  }

  public detach(): void {
    if (this.attachedTarget) {
      this.attachedTarget.removeEventListener('keydown', this.boundKeyDown);
      this.attachedTarget.removeEventListener('keyup', this.boundKeyUp);
      this.attachedTarget.removeEventListener('blur', this.boundBlur);
      this.attachedTarget = null;
    }
    this.resetActiveInputs();
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.detach();
    if (this.unsubscribeEvents) {
      this.unsubscribeEvents();
      this.unsubscribeEvents = null;
    }
  }

  private resetActiveInputs(): void {
    this.pressedKeys.clear();
    this.moveHold = 0;
    this.angleHold = 0;
    this.stopHoldTimer();
    if (this.charge.isCharging()) {
      this.charge.cancelCharge();
    }
  }

  private syncHoldTimer(): void {
    const needsTimer = !this.disposed && (this.moveHold !== 0 || this.angleHold !== 0);
    if (needsTimer && this.holdTimer === null) {
      this.holdTimer = this.clock.setInterval(() => {
        this.stepHoldTick();
      }, this.holdIntervalMs);
    } else if (!needsTimer && this.holdTimer !== null) {
      this.stopHoldTimer();
    }
  }

  private stopHoldTimer(): void {
    if (this.holdTimer !== null) {
      this.holdTimer.cancel();
      this.holdTimer = null;
    }
  }

  private stepHoldTick(): void {
    if (this.disposed) {
      this.stopHoldTimer();
      return;
    }
    const view = this.session.getReadView();
    if (!view || view.phase === 'gameover') {
      return;
    }

    if (this.moveHold !== 0 && this.isMyActiveTurn(view)) {
      this.session.move(this.moveHold, this.holdIntervalMs / 1000);
    }

    if (this.angleHold !== 0) {
      const activeTank =
        view.activeSlotIndex !== null
          ? view.combatants.find((c) => c.slotIndex === view.activeSlotIndex)
          : undefined;
      if (activeTank && activeTank.airborne && this.isMyActiveTurn(view)) {
        // Eagle airborne mode: ▲ moves UP (dirY = -1), ▼ moves DOWN (dirY = +1)
        this.session.moveVertical?.(
          this.angleHold > 0 ? -1 : 1,
          this.holdIntervalMs / 1000,
        );
      } else {
        this.adjustPreAimAngle(view, this.angleHold * this.angleStepDeg);
      }
    }
  }

  private adjustPreAimAngle(view: ReadonlyMatchView, deltaDeg: number): void {
    const slotIndex = this.resolvePreAimSlotIndex(view);
    if (slotIndex === null || view.phase === 'gameover') {
      return;
    }
    const tank = view.combatants.find((c) => c.slotIndex === slotIndex);
    if (!tank || !tank.alive) {
      return;
    }
    const nextAngle = Math.max(
      MIN_AIM_ANGLE_DEG,
      Math.min(MAX_AIM_ANGLE_DEG, tank.aimAngleDeg + deltaDeg),
    );
    if (nextAngle !== tank.aimAngleDeg) {
      this.session.updateAim(slotIndex, { aimAngleDeg: nextAngle });
    }
  }

  private selectWeaponSlot(weaponSlot: WeaponSlot): void {
    const view = this.session.getReadView();
    if (!view || view.phase === 'gameover') {
      return;
    }
    const slotIndex = this.resolvePreAimSlotIndex(view);
    if (slotIndex === null) {
      return;
    }
    const tank = view.combatants.find((c) => c.slotIndex === slotIndex);
    if (!tank || !tank.alive || tank.selectedWeapon === weaponSlot) {
      return;
    }
    this.session.updateAim(slotIndex, { weaponSlot });
  }

  private flipFacing(): void {
    const view = this.session.getReadView();
    if (!view || view.phase === 'gameover') {
      return;
    }
    const slotIndex = this.resolvePreAimSlotIndex(view);
    if (slotIndex === null) {
      return;
    }
    const tank = view.combatants.find((c) => c.slotIndex === slotIndex);
    if (!tank || !tank.alive) {
      return;
    }
    this.session.updateAim(slotIndex, { facing: tank.facing === 1 ? -1 : 1 });
  }

  private resolvePreAimSlotIndex(view: ReadonlyMatchView): number | null {
    return this.session.mySlotIndex ?? view.activeSlotIndex;
  }

  private isMyActiveTurn(view: ReadonlyMatchView): boolean {
    if (view.phase !== 'aiming' || view.activeSlotIndex === null) {
      return false;
    }
    return this.session.mySlotIndex === null || view.activeSlotIndex === this.session.mySlotIndex;
  }

  private handleKeyDown(ev: KeyboardLikeEvent): void {
    if (this.disposed || this.isEditableTarget(ev)) {
      return;
    }
    const key = ev.key ?? '';
    const isSpace = key === ' ' || key === 'Spacebar' || ev.code === 'Space';

    if (
      key === 'ArrowLeft' ||
      key === 'ArrowRight' ||
      key === 'ArrowUp' ||
      key === 'ArrowDown'
    ) {
      ev.preventDefault?.();
      this.pressedKeys.add(key);
      this.recomputeDirectionalHolds();
      return;
    }

    if (isSpace) {
      ev.preventDefault?.();
      if (ev.repeat) {
        return;
      }
      const view = this.session.getReadView();
      if (view && this.isMyActiveTurn(view)) {
        this.charge.startCharge();
      }
      return;
    }

    if (ev.repeat) {
      return;
    }

    if (key === '1') {
      ev.preventDefault?.();
      this.selectWeaponSlot(1);
      return;
    }

    if (key === '2') {
      ev.preventDefault?.();
      this.selectWeaponSlot(2);
      return;
    }

    if (key === 'f' || key === 'F') {
      ev.preventDefault?.();
      this.flipFacing();
      return;
    }

    if (key === 'p' || key === 'P') {
      ev.preventDefault?.();
      const view = this.session.getReadView();
      if (view && this.isMyActiveTurn(view)) {
        if (this.charge.isCharging()) {
          this.charge.cancelCharge();
        }
        this.session.passTurn();
      }
    }
  }

  private handleKeyUp(ev: KeyboardLikeEvent): void {
    if (this.disposed) {
      return;
    }
    const key = ev.key ?? '';
    const isSpace = key === ' ' || key === 'Spacebar' || ev.code === 'Space';

    if (
      key === 'ArrowLeft' ||
      key === 'ArrowRight' ||
      key === 'ArrowUp' ||
      key === 'ArrowDown'
    ) {
      this.pressedKeys.delete(key);
      this.recomputeDirectionalHolds();
      return;
    }

    if (isSpace) {
      ev.preventDefault?.();
      if (this.charge.isCharging()) {
        const releasedPower = this.charge.releaseCharge();
        if (releasedPower !== null) {
          this.triggerFire(releasedPower);
        }
      }
    }
  }

  private recomputeDirectionalHolds(): void {
    const left = this.pressedKeys.has('ArrowLeft');
    const right = this.pressedKeys.has('ArrowRight');
    const up = this.pressedKeys.has('ArrowUp');
    const down = this.pressedKeys.has('ArrowDown');

    this.moveHold = left === right ? 0 : right ? 1 : -1;
    this.angleHold = up === down ? 0 : up ? 1 : -1;
    this.syncHoldTimer();
  }

  private isEditableTarget(ev: KeyboardLikeEvent): boolean {
    const tag = ev.target?.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }
}
