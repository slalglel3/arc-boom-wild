import { BaseBallisticBehavior } from '../WeaponBehavior.js';
import type {
  CombatantTargetView,
  DamageOutcome,
  PostImpactEffects,
  ProjectileBehaviorContext,
  ProjectileSeed,
  WeaponBehaviorId,
} from '../WeaponBehavior.js';

export class EmpChainBehavior extends BaseBallisticBehavior {
  public readonly id: WeaponBehaviorId = 'emp_chain';

  protected override getRadiusPadding(): number {
    return 24;
  }

  protected override computeDelayPenalty(ratio: number): number {
    return Math.round(205 * ratio);
  }

  protected override collectPostImpactEffects(
    seed: ProjectileSeed,
    _hitX: number,
    _hitY: number,
    damageMultiplier: number,
    primaryEvents: readonly DamageOutcome[],
    ctx: ProjectileBehaviorContext,
  ): PostImpactEffects {
    if (primaryEvents.length === 0) {
      return {};
    }

    const owner = ctx.targets.find((c) => c.slotIndex === seed.ownerSlotIndex);
    const primaryTarget = ctx.targets.find(
      (c) => c.slotIndex === primaryEvents[0]!.targetSlotIndex,
    );
    if (!primaryTarget) {
      return {};
    }

    const hitSlots = new Set(primaryEvents.map((d) => d.targetSlotIndex));
    const primaryCenter = primaryTarget.getCenter();
    let bestChain: CombatantTargetView | null = null;
    let bestChainDist = 220;

    for (const candidate of ctx.targets) {
      if (!candidate.alive || hitSlots.has(candidate.slotIndex)) continue;
      if (owner && candidate.team === owner.team && candidate.slotIndex !== owner.slotIndex) continue;
      if (candidate.slotIndex === seed.ownerSlotIndex) continue;

      const candidateCenter = candidate.getCenter();
      const d = Math.hypot(
        candidateCenter.x - primaryCenter.x,
        candidateCenter.y - primaryCenter.y,
      );
      if (d < bestChainDist) {
        bestChainDist = d;
        bestChain = candidate;
      }
    }

    if (!bestChain) {
      return {};
    }

    const chainDmg = Math.round(55 * damageMultiplier);
    return {
      extraDamageEvents: [
        {
          targetSlotIndex: bestChain.slotIndex,
          damage: chainDmg,
          knockbackX: 0,
          knockbackY: -4,
          delayPenalty: 115,
          killed: bestChain.hp - chainDmg <= 0,
        },
      ],
    };
  }
}
