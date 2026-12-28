import type { ReadonlyTankView, Tank } from '../../entities/Tank.js';
import type { TraitActionResult, TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';

export class SharkTrait extends BaseAnimalTrait {
  public static readonly WATER_ENTRY_TOLERANCE_PX = 40;
  public static readonly BLEED_TURNS = 3;
  public static readonly BLEED_DAMAGE_PER_TURN = 45;

  public readonly id = 'shark' as const;
  public readonly mode = 'active_move' as const;
  public readonly label = 'DIVE';

  public override getActionLabel(tank: ReadonlyTankView): string {
    return tank.submerged ? 'UP' : 'DIVE';
  }

  public override canActivate(tank: ReadonlyTankView, ctx: TraitContext): boolean {
    if (!tank.alive || tank.airborne || tank.burrowed) {
      return false;
    }
    return tank.submerged || tank.y >= ctx.terrain.waterLevelY - SharkTrait.WATER_ENTRY_TOLERANCE_PX;
  }

  public override executeActive(tank: Tank, ctx: TraitContext): TraitActionResult {
    if (!tank.alive) {
      return { ok: false, consumesShot: false, label: this.getActionLabel(tank), reason: 'dead' };
    }
    if (
      !tank.submerged &&
      tank.y < ctx.terrain.waterLevelY - SharkTrait.WATER_ENTRY_TOLERANCE_PX
    ) {
      return {
        ok: false,
        consumesShot: false,
        label: this.getActionLabel(tank),
        reason: 'too_far_from_water',
      };
    }

    const next = !tank.submerged;
    tank.setSubmerged(next);
    if (next) {
      let diveY = Math.min(ctx.terrain.height - 20, Math.max(tank.y, ctx.terrain.waterLevelY + 26));
      if (ctx.terrain.isSolidWorld(tank.x, diveY)) {
        diveY = Math.min(ctx.terrain.height - 20, ctx.terrain.waterLevelY + 8);
      }
      if (ctx.terrain.isSolidWorld(tank.x, diveY)) {
        tank.setSubmerged(false);
        return {
          ok: false,
          consumesShot: false,
          label: this.getActionLabel(tank),
          reason: 'solid_ground_below',
        };
      }
      tank.setPosition(tank.x, diveY, ctx.terrain);
    } else {
      const surfaceY = Math.max(0, ctx.terrain.waterLevelY - 4);
      tank.setPosition(tank.x, surfaceY, ctx.terrain);
    }

    const label = next ? 'DIVE' : 'UP';
    ctx.emitTraitActivated?.(tank.slotIndex, this.id, label);
    return {
      ok: true,
      consumesShot: false,
      label,
    };
  }

  public onDamageDealt(
    attacker: Tank,
    target: Tank,
    actualDamage: number,
    _ctx: TraitContext,
  ): void {
    if (actualDamage > 0 && target.alive && target.slotIndex !== attacker.slotIndex) {
      target.applyBleed(SharkTrait.BLEED_TURNS, SharkTrait.BLEED_DAMAGE_PER_TURN);
    }
  }
}

export const sharkTrait = new SharkTrait();
