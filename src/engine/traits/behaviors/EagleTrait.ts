import type { ReadonlyTankView } from '../../entities/Tank.js';
import type {
  IncomingDamageModifier,
  TraitContext,
  TraitExecuteResult,
} from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';
import type { TraitEffect } from '../TraitEffect.js';

export class EagleTrait extends BaseAnimalTrait {
  public static readonly TAKEOFF_HEIGHT_PX = 18;

  public readonly id = 'eagle' as const;
  public readonly mode = 'active_move' as const;
  public readonly label = 'FLY';

  public override getActionLabel(tank: ReadonlyTankView): string {
    return tank.airborne ? 'LAND' : 'FLY';
  }

  public override canActivate(tank: ReadonlyTankView, _ctx: TraitContext): boolean {
    return tank.alive && !tank.burrowed && !tank.submerged;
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

    const next = !tank.airborne;
    const label = next ? 'FLY' : 'LAND';
    const effects: TraitEffect[] = [
      { kind: 'set_flag', slotIndex: tank.slotIndex, flag: 'airborne', value: next },
    ];

    if (next) {
      const liftY = Math.max(48, tank.y - EagleTrait.TAKEOFF_HEIGHT_PX);
      effects.push({
        kind: 'move_tank',
        slotIndex: tank.slotIndex,
        x: tank.x,
        y: liftY,
        refreshSlope: false,
        emitMove: true,
      });
    } else {
      effects.push({ kind: 'settle_tank', slotIndex: tank.slotIndex });
    }

    effects.push({ kind: 'activate', slotIndex: tank.slotIndex, traitId: this.id, label });
    return {
      ok: true,
      consumesShot: false,
      label,
      effects,
    };
  }

  public onIncomingDamage(
    target: ReadonlyTankView,
    rawDamage: number,
    _ctx: TraitContext,
  ): IncomingDamageModifier {
    if (target.airborne) {
      return { damage: rawDamage, dropFromAir: true };
    }
    return { damage: rawDamage };
  }
}

export const eagleTrait = new EagleTrait();
