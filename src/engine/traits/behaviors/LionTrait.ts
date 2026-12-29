import type { ReadonlyTankView } from '../../entities/Tank.js';
import type { FireTraitModifier, TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';

export class LionTrait extends BaseAnimalTrait {
  public static readonly CRIT_CHANCE = 0.2;
  public static readonly CRIT_DAMAGE_SCALE = 2;

  public readonly id = 'lion' as const;
  public readonly mode = 'passive' as const;
  public readonly label = 'CRIT';

  public onBeforeFire(tank: ReadonlyTankView, ctx: TraitContext): FireTraitModifier {
    if (ctx.nextRandom() < LionTrait.CRIT_CHANCE) {
      return {
        damageScale: LionTrait.CRIT_DAMAGE_SCALE,
        isCrit: true,
        effects: [{ kind: 'crit', slotIndex: tank.slotIndex }],
      };
    }
    return { damageScale: 1, isCrit: false };
  }
}

export const lionTrait = new LionTrait();
