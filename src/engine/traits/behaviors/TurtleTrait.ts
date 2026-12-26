import type { ReadonlyTankView, Tank } from '../../entities/Tank.js';
import type { TraitActionResult, TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';

export class TurtleTrait extends BaseAnimalTrait {
  public readonly id = 'turtle' as const;
  public readonly mode = 'active_move' as const;
  public readonly label = 'DEF';

  public override getActionLabel(tank: ReadonlyTankView): string {
    return tank.defenseMode ? 'ATK' : 'DEF';
  }

  public override canActivate(tank: ReadonlyTankView, _ctx: TraitContext): boolean {
    return tank.alive;
  }

  public override executeActive(tank: Tank, ctx: TraitContext): TraitActionResult {
    if (!tank.alive) {
      return { ok: false, consumesShot: false, label: this.getActionLabel(tank), reason: 'dead' };
    }
    const next = !tank.defenseMode;
    tank.setDefenseMode(next);
    const label = next ? 'DEF' : 'ATK';
    ctx.emitTraitActivated?.(tank.slotIndex, this.id, label);
    return {
      ok: true,
      consumesShot: false,
      label,
    };
  }
}

export const turtleTrait = new TurtleTrait();
