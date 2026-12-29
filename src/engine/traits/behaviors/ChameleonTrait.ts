import type { ReadonlyTankView } from '../../entities/Tank.js';
import type { TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';
import type { TraitEffect } from '../TraitEffect.js';

export class ChameleonTrait extends BaseAnimalTrait {
  public readonly id = 'chameleon' as const;
  public readonly mode = 'passive' as const;
  public readonly label = 'CLOAK';

  public onTurnStart(tank: ReadonlyTankView, _ctx: TraitContext): TraitEffect[] {
    if (!tank.alive) {
      return [];
    }
    return [
      { kind: 'set_flag', slotIndex: tank.slotIndex, flag: 'stealthed', value: true },
      { kind: 'activate', slotIndex: tank.slotIndex, traitId: this.id, label: 'CLOAK' },
    ];
  }

  public onMoveStep(tank: ReadonlyTankView, movedDx: number, _ctx: TraitContext): TraitEffect[] {
    if (Math.abs(movedDx) > 0 && tank.stealthed) {
      return [{ kind: 'set_flag', slotIndex: tank.slotIndex, flag: 'stealthed', value: false }];
    }
    return [];
  }
}

export const chameleonTrait = new ChameleonTrait();
