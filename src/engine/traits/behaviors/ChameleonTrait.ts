import type { Tank } from '../../entities/Tank.js';
import type { TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';

export class ChameleonTrait extends BaseAnimalTrait {
  public readonly id = 'chameleon' as const;
  public readonly mode = 'passive' as const;
  public readonly label = 'CLOAK';

  public onTurnStart(tank: Tank, ctx: TraitContext): void {
    if (!tank.alive) {
      return;
    }
    tank.setStealthed(true);
    ctx.emitTraitActivated?.(tank.slotIndex, this.id, 'CLOAK');
  }

  public onMoveStep(tank: Tank, movedDx: number, _ctx: TraitContext): void {
    if (Math.abs(movedDx) > 0 && tank.stealthed) {
      tank.setStealthed(false);
    }
  }
}

export const chameleonTrait = new ChameleonTrait();
