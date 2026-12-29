import { HOMING_ACQUIRE_RADIUS, HOMING_DROP_RADIUS } from '../../core/PhysicsConstants.js';
import { BaseBallisticBehavior } from '../WeaponBehavior.js';
import type {
  CombatantTargetView,
  MutableProjectileKinematics,
  ProjectileBehaviorContext,
  WeaponBehaviorId,
} from '../WeaponBehavior.js';

export function isTargetableByHoming(
  candidate: CombatantTargetView,
  ownerSlotIndex: number,
  ownerTeam?: number,
): boolean {
  if (!candidate.alive || candidate.slotIndex === ownerSlotIndex) return false;
  if (ownerTeam !== undefined && candidate.team === ownerTeam) return false;
  if (candidate.stealthed || candidate.burrowed || candidate.submerged) return false;
  return true;
}

export class HomingGuidanceBehavior extends BaseBallisticBehavior {
  public readonly id: WeaponBehaviorId = 'homing';

  public override applyFlightForces(
    kin: MutableProjectileKinematics,
    state: Record<string, unknown>,
    dtSec: number,
    ctx: ProjectileBehaviorContext,
  ): number {
    const t = kin.flightTimeSec;
    // Wait until missile has left cannon cleanly before arming seeker head
    if (t < 0.24 || (kin.vy <= -95 && t < 0.42)) {
      return 1;
    }

    const speed = Math.hypot(kin.vx, kin.vy);
    if (speed <= 1) {
      return 1;
    }

    const overshotSlots = this.getOrCreateOvershotSet(state);
    const owner = ctx.targets.find((c) => c.slotIndex === kin.seed.ownerSlotIndex);
    let activeTarget: CombatantTargetView | null = null;

    const lockedSlot = typeof state.lockedTargetSlot === 'number' ? state.lockedTargetSlot : null;
    if (lockedSlot !== null) {
      const candidate = ctx.targets.find((c) => c.slotIndex === lockedSlot);
      if (candidate && isTargetableByHoming(candidate, kin.seed.ownerSlotIndex, owner?.team)) {
        const center = candidate.getCenter();
        const dist = Math.hypot(center.x - kin.x, center.y - kin.y);
        const dot =
          dist > 1
            ? ((center.x - kin.x) * kin.vx + (center.y - kin.y) * kin.vy) / (dist * speed)
            : 1;
        if (dist <= HOMING_DROP_RADIUS && dot >= 0.22) {
          activeTarget = candidate;
        } else {
          overshotSlots.add(candidate.slotIndex);
          state.lockedTargetSlot = null;
        }
      } else {
        state.lockedTargetSlot = null;
      }
    }

    if (!activeTarget) {
      let bestDist = HOMING_ACQUIRE_RADIUS;
      for (const candidate of ctx.targets) {
        if (!isTargetableByHoming(candidate, kin.seed.ownerSlotIndex, owner?.team)) continue;
        if (overshotSlots.has(candidate.slotIndex)) continue;

        const center = candidate.getCenter();
        const d = Math.hypot(center.x - kin.x, center.y - kin.y);
        if (d > bestDist || d <= 1) continue;

        const dot = ((center.x - kin.x) * kin.vx + (center.y - kin.y) * kin.vy) / (d * speed);
        if (dot < 0.42) continue;

        bestDist = d;
        activeTarget = candidate;
      }
      if (activeTarget) {
        state.lockedTargetSlot = activeTarget.slotIndex;
      }
    }

    if (!activeTarget) {
      return 1;
    }

    const targetCenter = activeTarget.getCenter();
    const dist = Math.hypot(targetCenter.x - kin.x, targetCenter.y - kin.y);
    if (dist <= 1) {
      return 1;
    }

    const desiredAngle = Math.atan2(targetCenter.y - kin.y, targetCenter.x - kin.x);
    const curAngle = Math.atan2(kin.vy, kin.vx);
    let diff = desiredAngle - curAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    const rangeBlend = Math.max(0, Math.min(1, (HOMING_ACQUIRE_RADIUS - dist) / 130));
    const maxTurnRate = 0.90 + 1.35 * rangeBlend;
    const maxTurn = maxTurnRate * dtSec;
    const newAngle = curAngle + Math.max(-maxTurn, Math.min(maxTurn, diff));

    kin.vx = Math.cos(newAngle) * speed;
    kin.vy = Math.sin(newAngle) * speed;
    return 0.72 + 0.28 * (1 - rangeBlend);
  }

  private getOrCreateOvershotSet(state: Record<string, unknown>): Set<number> {
    if (state.overshotSlots instanceof Set) {
      return state.overshotSlots as Set<number>;
    }
    const created = new Set<number>();
    state.overshotSlots = created;
    return created;
  }
}
