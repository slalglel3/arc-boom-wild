import { BaseBallisticBehavior } from '../WeaponBehavior.js';
import type {
  CombatantTargetView,
  DamageIntent,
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
    hitX: number,
    hitY: number,
    damageMultiplier: number,
    primaryIntents: readonly DamageIntent[],
    ctx: ProjectileBehaviorContext,
  ): PostImpactEffects {
    if (primaryIntents.length === 0) {
      return {};
    }

    const owner = ctx.targets.find((c) => c.slotIndex === seed.ownerSlotIndex);
    // Anchor the chain arc on the primary hit closest to (hitX, hitY); tie-break by slotIndex ascending.
    let primaryTarget: CombatantTargetView | null = null;
    let bestAnchorDist = Infinity;
    for (const intent of primaryIntents) {
      const candidate = ctx.targets.find((c) => c.slotIndex === intent.targetSlotIndex);
      if (!candidate) continue;
      const center = candidate.getCenter();
      const d = Math.hypot(center.x - hitX, center.y - hitY);
      if (
        d < bestAnchorDist ||
        (d === bestAnchorDist &&
          primaryTarget !== null &&
          candidate.slotIndex < primaryTarget.slotIndex)
      ) {
        bestAnchorDist = d;
        primaryTarget = candidate;
      }
    }
    if (!primaryTarget) {
      return {};
    }

    const hitSlots = new Set(primaryIntents.map((d) => d.targetSlotIndex));
    const primaryCenter = primaryTarget.getCenter();
    let bestChain: CombatantTargetView | null = null;
    let bestChainDist = 220;

    for (const candidate of ctx.targets) {
      if (!candidate.alive || hitSlots.has(candidate.slotIndex)) continue;
      // Chain arc only seeks exposed surface combatants (skip underground, concealed, or underwater units).
      if (candidate.burrowed || candidate.stealthed || candidate.submerged) continue;
      if (owner && candidate.team === owner.team) continue;
      if (candidate.slotIndex === seed.ownerSlotIndex) continue;

      const candidateCenter = candidate.getCenter();
      const d = Math.hypot(
        candidateCenter.x - primaryCenter.x,
        candidateCenter.y - primaryCenter.y,
      );
      if (
        d < bestChainDist ||
        (d === bestChainDist &&
          bestChain !== null &&
          candidate.slotIndex < bestChain.slotIndex)
      ) {
        bestChainDist = d;
        bestChain = candidate;
      }
    }

    if (!bestChain) {
      return {};
    }

    const chainDmg = Math.round(55 * damageMultiplier);
    return {
      extraDamageIntents: [
        {
          targetSlotIndex: bestChain.slotIndex,
          rawDamage: chainDmg,
          knockbackX: 0,
          knockbackY: -4,
          delayPenalty: 115,
          cause: 'projectile',
        },
      ],
    };
  }
}
