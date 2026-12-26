import type { ReadonlyTankView, Tank } from '../../entities/Tank.js';
import type { TraitActionResult, TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';

export class CrocodileTrait extends BaseAnimalTrait {
  public static readonly GRAB_RADIUS_PX = 48;
  public static readonly BITE_DAMAGE = 160;
  public static readonly THROW_MIN_OFFSET_PX = 120;
  public static readonly THROW_RANGE_PX = 100;

  public readonly id = 'crocodile' as const;
  public readonly mode = 'active_attack' as const;
  public readonly label = 'BITE';

  private findNearestEnemy(tank: ReadonlyTankView, ctx: TraitContext): Tank | null {
    let best: Tank | null = null;
    let bestDist = CrocodileTrait.GRAB_RADIUS_PX;
    for (const other of ctx.allTanks) {
      if (
        !other.alive ||
        other.team === tank.team ||
        other.airborne ||
        other.burrowed ||
        other.submerged
      ) {
        continue;
      }
      const dist = Math.hypot(other.x - tank.x, other.y - tank.y);
      if (dist <= bestDist) {
        bestDist = dist;
        best = other;
      }
    }
    return best;
  }

  public override canActivate(tank: ReadonlyTankView, ctx: TraitContext): boolean {
    if (!tank.alive || tank.airborne || tank.burrowed || tank.submerged) {
      return false;
    }
    return this.findNearestEnemy(tank, ctx) !== null;
  }

  public override executeActive(tank: Tank, ctx: TraitContext): TraitActionResult {
    if (!tank.alive) {
      return { ok: false, consumesShot: false, label: this.label, reason: 'dead' };
    }

    const victim = this.findNearestEnemy(tank, ctx);
    if (!victim) {
      return { ok: false, consumesShot: false, label: this.label, reason: 'no_target_in_range' };
    }

    const sign = ctx.nextRandom() < 0.5 ? -1 : 1;
    const offset =
      CrocodileTrait.THROW_MIN_OFFSET_PX + ctx.nextRandom() * CrocodileTrait.THROW_RANGE_PX;
    const toX = Math.max(24, Math.min(ctx.terrain.width - 24, tank.x + sign * offset));
    const surface = ctx.terrain.findSurfaceBelow(toX, 0);
    const toY =
      surface !== null
        ? Math.min(surface, ctx.terrain.height - 20)
        : ctx.terrain.waterLevelY + 20;

    if (ctx.startCrocodileGrab) {
      ctx.startCrocodileGrab(tank, victim, toX, toY, CrocodileTrait.BITE_DAMAGE);
      ctx.emitTraitActivated?.(tank.slotIndex, this.id, 'BITE');
      return {
        ok: true,
        consumesShot: true,
        label: this.label,
      };
    }

    const applied = victim.applyDamage(CrocodileTrait.BITE_DAMAGE);
    if (victim.alive) {
      victim.setPosition(toX, Math.max(40, toY - 24), ctx.terrain);
      victim.applyKnockback(ctx.terrain, 0, -18);
    }

    ctx.emitCrocodileThrow?.(tank.slotIndex, victim.slotIndex, toX, toY, applied.actualDamage);
    ctx.emitTraitActivated?.(tank.slotIndex, this.id, 'BITE');
    return {
      ok: true,
      consumesShot: true,
      label: this.label,
    };
  }
}

export const crocodileTrait = new CrocodileTrait();
