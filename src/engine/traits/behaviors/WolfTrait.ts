import type { Tank } from '../../entities/Tank.js';
import type { TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';

export class WolfTrait extends BaseAnimalTrait {
  public static readonly MAX_PUPS_PER_OWNER = 5;
  public static readonly PUP_LIFETIME_TURNS = 5;
  public static readonly PUP_DAMAGE = 75;
  public static readonly PUP_CRATER_RADIUS = 26;

  public readonly id = 'wolf' as const;
  public readonly mode = 'passive' as const;
  public readonly label = 'PACK';

  public onTurnStart(tank: Tank, ctx: TraitContext): void {
    if (!tank.alive) {
      return;
    }
    ctx.spawnWolfPup?.(tank);
  }
}

export const wolfTrait = new WolfTrait();
