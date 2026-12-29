import type { ReadonlyTankView } from '../../entities/Tank.js';
import type { TraitContext, TraitExecuteResult } from '../AnimalTrait.js';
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

  public override executeActive(tank: ReadonlyTankView, _ctx: TraitContext): TraitExecuteResult {
    if (!tank.alive) {
      return {
        ok: false,
        consumesShot: false,
        label: this.getActionLabel(tank),
        reason: 'dead',
        effects: [],
      };
    }
    const next = !tank.defenseMode;
    const label = next ? 'DEF' : 'ATK';
    return {
      ok: true,
      consumesShot: false,
      label,
      effects: [
        { kind: 'set_flag', slotIndex: tank.slotIndex, flag: 'defenseMode', value: next },
        { kind: 'activate', slotIndex: tank.slotIndex, traitId: this.id, label },
      ],
    };
  }
}

export const turtleTrait = new TurtleTrait();
