import type { ReadonlyTankView, Tank } from '../../entities/Tank.js';
import type { TraitActionResult, TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';

export class LeopardTrait extends BaseAnimalTrait {
  public static readonly MAX_JUMP_DIST_PX = 80;
  public static readonly MAX_JUMP_HEIGHT_PX = 95;
  public static readonly FUEL_COST = 40;

  public readonly id = 'leopard' as const;
  public readonly mode = 'active_move' as const;
  public readonly label = 'JUMP';

  public override canActivate(tank: ReadonlyTankView, _ctx: TraitContext): boolean {
    return (
      tank.alive &&
      !tank.burrowed &&
      !tank.submerged &&
      tank.fuel >= LeopardTrait.FUEL_COST
    );
  }

  public override executeActive(tank: Tank, ctx: TraitContext): TraitActionResult {
    if (!tank.alive) {
      return { ok: false, consumesShot: false, label: this.label, reason: 'dead' };
    }
    if (tank.burrowed || tank.submerged) {
      return { ok: false, consumesShot: false, label: this.label, reason: 'invalid_state' };
    }
    if (tank.fuel < LeopardTrait.FUEL_COST) {
      return { ok: false, consumesShot: false, label: this.label, reason: 'insufficient_fuel' };
    }

    const startSearchY = Math.max(0, tank.y - LeopardTrait.MAX_JUMP_HEIGHT_PX);
    let landedX: number | null = null;
    let landedY: number | null = null;

    for (let dist = LeopardTrait.MAX_JUMP_DIST_PX; dist >= 20; dist -= 4) {
      const tx = Math.max(24, Math.min(ctx.terrain.width - 24, tank.x + tank.facing * dist));
      if (ctx.terrain.isSolidWorld(tx, startSearchY)) {
        continue;
      }
      const surface = ctx.terrain.findSurfaceBelow(tx, startSearchY);
      if (
        surface !== null &&
        surface >= startSearchY &&
        surface < ctx.terrain.height - 12 &&
        !ctx.terrain.isWaterWorld(tx, surface)
      ) {
        landedX = tx;
        landedY = surface;
        break;
      }
    }

    if (landedX === null || landedY === null) {
      return { ok: false, consumesShot: false, label: this.label, reason: 'no_landing_spot' };
    }

    tank.setPosition(landedX, landedY, ctx.terrain);
    tank.refreshSlope(ctx.terrain);
    tank.consumeFuel(LeopardTrait.FUEL_COST);
    ctx.emitTraitActivated?.(tank.slotIndex, this.id, 'JUMP');
    return {
      ok: true,
      consumesShot: false,
      label: this.label,
    };
  }
}

export const leopardTrait = new LeopardTrait();
