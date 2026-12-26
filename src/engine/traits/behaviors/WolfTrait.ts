import type { Tank } from '../../entities/Tank.js';
import type { TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';

export class WolfTrait extends BaseAnimalTrait {
  public static readonly MAX_PUPS_PER_OWNER = 5;
  public static readonly PUP_LIFETIME_TURNS = 5;
  public static readonly PUP_DAMAGE = 75;
  public static readonly PUP_CRATER_RADIUS = 26;
  public static readonly GAUGE_PER_PX = 1.1;

  public readonly id = 'wolf' as const;
  public readonly mode = 'passive' as const;
  public readonly label = 'PACK';

  public onMoveStep(tank: Tank, movedDx: number, ctx: TraitContext): void {
    if (!tank.alive || Math.abs(movedDx) === 0) {
      return;
    }
    const nextGauge = tank.addWolfGauge(Math.abs(movedDx) * WolfTrait.GAUGE_PER_PX);
    if (nextGauge >= 100) {
      ctx.spawnWolfPup?.(tank);
      tank.resetWolfGauge();
    }
  }
}

export const wolfTrait = new WolfTrait();
