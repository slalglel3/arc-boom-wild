import type { ReadonlyTankView } from '../../entities/Tank.js';
import type { TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';
import type { TraitEffect } from '../TraitEffect.js';

export class WolfTrait extends BaseAnimalTrait {
  public static readonly MAX_PUPS_PER_OWNER = 5;
  public static readonly PUP_LIFETIME_TURNS = 5;
  public static readonly PUP_DAMAGE = 75;
  public static readonly PUP_CRATER_RADIUS = 26;
  public static readonly GAUGE_PER_PX = 1.1;

  public readonly id = 'wolf' as const;
  public readonly mode = 'passive' as const;
  public readonly label = 'PACK';

  public onMoveStep(tank: ReadonlyTankView, movedDx: number, _ctx: TraitContext): TraitEffect[] {
    if (!tank.alive || Math.abs(movedDx) === 0) {
      return [];
    }
    const delta = Math.abs(movedDx) * WolfTrait.GAUGE_PER_PX;
    const projectedGauge = tank.wolfGauge + delta;
    const effects: TraitEffect[] = [
      { kind: 'add_wolf_gauge', slotIndex: tank.slotIndex, amount: delta },
    ];
    if (projectedGauge >= 100) {
      effects.push({ kind: 'spawn_wolf_pup', ownerSlotIndex: tank.slotIndex });
      effects.push({ kind: 'reset_wolf_gauge', slotIndex: tank.slotIndex });
      effects.push({
        kind: 'activate',
        slotIndex: tank.slotIndex,
        traitId: this.id,
        label: this.label,
      });
    }
    return effects;
  }
}

export const wolfTrait = new WolfTrait();
