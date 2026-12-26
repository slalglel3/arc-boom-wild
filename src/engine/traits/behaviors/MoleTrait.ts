import type { ReadonlyTankView, Tank } from '../../entities/Tank.js';
import type { TraitActionResult, TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';

export class MoleTrait extends BaseAnimalTrait {
  public static readonly MAX_SAFE_BURROW_TURNS = 3;
  public static readonly SUFFOCATION_DAMAGE = 120;

  public readonly id = 'mole' as const;
  public readonly mode = 'active_move' as const;
  public readonly label = 'DIG';

  public override getActionLabel(tank: ReadonlyTankView): string {
    return tank.burrowed ? 'UP' : 'DIG';
  }

  public override canActivate(tank: ReadonlyTankView, _ctx: TraitContext): boolean {
    return tank.alive && !tank.airborne && !tank.submerged;
  }

  public override executeActive(tank: Tank, ctx: TraitContext): TraitActionResult {
    if (!tank.alive) {
      return { ok: false, consumesShot: false, label: this.getActionLabel(tank), reason: 'dead' };
    }
    const next = !tank.burrowed;
    tank.setBurrowed(next);
    if (next) {
      tank.setPosition(tank.x, Math.min(ctx.terrain.height - 20, tank.y + 18), ctx.terrain);
    } else {
      tank.resetBurrowTurns();
      const surface = ctx.terrain.findSurfaceBelow(tank.x, Math.max(0, tank.y - 60));
      if (surface !== null) {
        tank.setPosition(tank.x, surface, ctx.terrain);
        tank.refreshSlope(ctx.terrain);
      }
    }
    const label = next ? 'DIG' : 'UP';
    ctx.emitTraitActivated?.(tank.slotIndex, this.id, label);
    return {
      ok: true,
      consumesShot: false,
      label,
    };
  }

  public onTurnStart(tank: Tank, ctx: TraitContext): void {
    if (!tank.alive || !tank.burrowed) {
      return;
    }
    tank.incrementBurrowTurns();
    if (tank.burrowTurns > MoleTrait.MAX_SAFE_BURROW_TURNS) {
      const applied = tank.applyDamage(MoleTrait.SUFFOCATION_DAMAGE);
      ctx.emitTraitActivated?.(tank.slotIndex, this.id, 'SUFFOCATE');
      if (applied.killed) {
        tank.setBurrowed(false);
      }
    }
  }
}

export const moleTrait = new MoleTrait();
