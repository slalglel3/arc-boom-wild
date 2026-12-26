import { describe, expect, it } from 'vitest';
import { VirtualClock } from '../../src/engine/core/Clock.js';
import type { CombatantConfig } from '../../src/engine/entities/Tank.js';
import { ChargeController } from '../../src/input/ChargeController.js';
import { InputController } from '../../src/input/InputController.js';
import { LocalMatchSession } from '../../src/net/LocalMatchSession.js';

function makeHumanVsAiCombatants(): CombatantConfig[] {
  return [
    {
      slotIndex: 0,
      id: 'p1',
      name: 'Player 1',
      kind: 'human',
      aiDifficulty: 'normal',
      tankId: 'crocodile',
      team: 0,
      color: '',
    },
    {
      slotIndex: 1,
      id: 'ai1',
      name: 'Bot 1',
      kind: 'ai',
      aiDifficulty: 'normal',
      tankId: 'turtle',
      team: 1,
      color: '',
    },
  ];
}

describe('ChargeController', () => {
  it('provides nonlinear low-end tap precision (~0.1s -> ~2%) and accelerates at higher power', () => {
    const charge = new ChargeController({ autoRaf: false });
    expect(charge.isCharging()).toBe(false);
    expect(charge.getPower()).toBe(1);

    charge.startCharge();
    expect(charge.isCharging()).toBe(true);

    const afterTap = charge.step(0.1);
    expect(afterTap).toBeGreaterThan(1.5);
    expect(afterTap).toBeLessThan(2.5);
    expect(Math.round(afterTap)).toBe(2);

    const lowDelta = afterTap - 1;

    // Step up to ~75% where rate = 8 + 0.68 * power is much steeper
    while (charge.getPower() < 75) {
      charge.step(1 / 60);
    }
    const beforeHigh = charge.getPower();
    const afterHigh = charge.step(0.1);
    const highDelta = afterHigh - beforeHigh;

    expect(highDelta).toBeGreaterThan(lowDelta * 4);
  });

  it('oscillates smoothly and bounces cleanly at 100 and 1', () => {
    const charge = new ChargeController({ autoRaf: false });
    charge.startCharge();

    let hitTop = false;
    let bouncedDown = false;
    let bouncedUp = false;
    let prev = charge.getPower();

    // Simulate ~8 seconds at 60fps: enough to go 1 -> 100 -> 1 -> rising again
    for (let i = 0; i < 480; i++) {
      const cur = charge.step(1 / 60);
      expect(cur).toBeGreaterThanOrEqual(1);
      expect(cur).toBeLessThanOrEqual(100);

      if (cur > 98) {
        hitTop = true;
      }
      if (hitTop && cur < prev) {
        bouncedDown = true;
      }
      if (bouncedDown && cur < 5 && cur > prev) {
        bouncedUp = true;
      }
      prev = cur;
    }

    expect(hitTop).toBe(true);
    expect(bouncedDown).toBe(true);
    expect(bouncedUp).toBe(true);
  });

  it('releaseCharge stops charging and returns clamped integer power, while cancelCharge resets charging state', () => {
    const charge = new ChargeController({ autoRaf: false });
    expect(charge.releaseCharge()).toBeNull();

    charge.startCharge();
    for (let i = 0; i < 45; i++) {
      charge.step(1 / 60);
    }

    const released = charge.releaseCharge();
    expect(released).not.toBeNull();
    expect(Number.isInteger(released)).toBe(true);
    expect(released!).toBeGreaterThanOrEqual(1);
    expect(released!).toBeLessThanOrEqual(100);
    expect(charge.isCharging()).toBe(false);
    expect(charge.releaseCharge()).toBeNull();

    // cancelCharge resets charging state and prevents releaseCharge from returning a shot
    charge.startCharge();
    charge.step(0.25);
    expect(charge.isCharging()).toBe(true);
    charge.cancelCharge();
    expect(charge.isCharging()).toBe(false);
    expect(charge.releaseCharge()).toBeNull();

    // setPreviewPower works only when not charging
    charge.setPreviewPower(150);
    expect(charge.getPower()).toBe(100);
    charge.setPreviewPower(42);
    expect(charge.getPower()).toBe(42);
  });

  it('notifies subscribers on every frame update without any UI framework', () => {
    const charge = new ChargeController({ autoRaf: false });
    const updates: Array<{ power: number; charging: boolean }> = [];
    const unsubscribe = charge.subscribe((state) => {
      updates.push(state);
    });

    charge.startCharge();
    const frameCount = 12;
    for (let i = 0; i < frameCount; i++) {
      charge.step(1 / 60);
    }
    const finalPower = charge.releaseCharge();

    // 1 startCharge + 12 step frames + 1 releaseCharge = 14 updates
    expect(updates.length).toBe(1 + frameCount + 1);
    expect(updates[0]).toEqual({ power: 1, charging: true });
    expect(updates[updates.length - 1]).toEqual({ power: finalPower, charging: false });

    unsubscribe();
    charge.startCharge();
    charge.step(0.1);
    expect(updates.length).toBe(14);
    charge.dispose();
  });
});

describe('InputController', () => {
  it('drives 50ms move/angle holds, keyboard Space charge-fire, and Pre-Aim via VirtualClock', () => {
    const clock = new VirtualClock();
    const session = new LocalMatchSession({
      clock,
      engineOptions: {
        seed: 777001,
        mapId: 'sunset_canyon',
        teamMode: 'teams2',
        combatants: makeHumanVsAiCombatants(),
      },
    });
    const charge = new ChargeController({ autoRaf: false });
    const input = new InputController({ session, charge, clock });

    const target = new EventTarget();
    input.attachWindow(target);

    const initialTank = session.getReadView()!.combatants[0]!;
    const initialX = initialTank.x;
    const initialAngle = initialTank.aimAngleDeg;

    // Hold move right + angle up for 150ms (3 x 50ms ticks)
    input.setMoveHold(1);
    input.setAngleHold(1);
    clock.advance(150);
    input.setMoveHold(0);
    input.setAngleHold(0);

    const movedTank = session.getReadView()!.combatants[0]!;
    expect(movedTank.x).toBeGreaterThan(initialX);
    expect(movedTank.aimAngleDeg).toBe(initialAngle + 3);

    // Weapon slot 2 and flip facing via keyboard
    target.dispatchEvent(Object.assign(new Event('keydown'), { key: '2' }));
    target.dispatchEvent(Object.assign(new Event('keydown'), { key: 'f' }));

    const aimedTank = session.getReadView()!.combatants[0]!;
    expect(aimedTank.selectedWeapon).toBe(2);
    expect(aimedTank.facing).toBe(-movedTank.facing);

    // Hold Space to charge, step, release Space to fire -> transitions to resolving!
    target.dispatchEvent(Object.assign(new Event('keydown'), { key: ' ', code: 'Space' }));
    expect(charge.isCharging()).toBe(true);
    charge.step(0.5);
    target.dispatchEvent(Object.assign(new Event('keyup'), { key: ' ', code: 'Space' }));

    expect(charge.isCharging()).toBe(false);
    expect(session.getReadView()!.phase).toBe('resolving');

    // Pre-Aim while phase === 'resolving' (not aiming, before turn finishes):
    target.dispatchEvent(Object.assign(new Event('keydown'), { key: '1' }));
    target.dispatchEvent(Object.assign(new Event('keydown'), { key: 'ArrowUp' }));
    clock.advance(100);
    target.dispatchEvent(Object.assign(new Event('keyup'), { key: 'ArrowUp' }));

    const preAimedTank = session.getReadView()!.combatants[0]!;
    expect(preAimedTank.selectedWeapon).toBe(1);
    expect(preAimedTank.aimAngleDeg).toBe(initialAngle + 5);

    input.dispose();
    charge.dispose();
    session.dispose();
    clock.clearAll();
  });
});
