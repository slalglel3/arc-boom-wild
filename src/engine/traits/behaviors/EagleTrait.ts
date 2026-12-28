import type { ReadonlyTankView, Tank } from '../../entities/Tank.js';
import type { IncomingDamageModifier, TraitActionResult, TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';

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

  public override executeActive(tank: Tank, ctx: TraitContext): TraitActionResult {
    if (!tank.alive) {
      return { ok: false, consumesShot: false, label: this.getActionLabel(tank), reason: 'dead' };
    }
    const next = !tank.airborne;
    tank.setAirborne(next);
    if (next) {
      const liftY = Math.max(48, tank.y - EagleTrait.TAKEOFF_HEIGHT_PX);
      tank.setPosition(tank.x, liftY, ctx.terrain);
    } else {
      tank.settleImmediately(ctx.terrain);
    }
    const label = next ? 'FLY' : 'LAND';
    ctx.emitTraitActivated?.(tank.slotIndex, this.id, label);
    return {
      ok: true,
      consumesShot: false,
      label,
    };
  }

  public onIncomingDamage(
    target: Tank,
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
