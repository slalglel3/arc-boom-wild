import type { CrocodileGrabEffectDTO } from '../../core/ActiveWorldEffect.js';
import type { ReadonlyTankView } from '../../entities/Tank.js';
import type { TraitContext, TraitExecuteResult } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';

export class CrocodileTrait extends BaseAnimalTrait {
  public static readonly GRAB_RADIUS_PX = 48;
  public static readonly BITE_DAMAGE = 160;
  public static readonly THROW_MIN_OFFSET_PX = 120;
  public static readonly THROW_RANGE_PX = 100;
  public static readonly THRASH_DURATION_SEC = 0.72;
  public static readonly THROW_DURATION_SEC = 0.55;

  public readonly id = 'crocodile' as const;
  public readonly mode = 'active_attack' as const;
  public readonly label = 'BITE';

  private findNearestEnemy(tank: ReadonlyTankView, ctx: TraitContext): ReadonlyTankView | null {
    let best: ReadonlyTankView | null = null;
    let bestDist = CrocodileTrait.GRAB_RADIUS_PX;
    for (const other of ctx.allTanks) {
      if (
        !other.alive ||
        other.team === tank.team ||
        other.airborne ||
        other.burrowed ||
        other.submerged ||
        other.stealthed
      ) {
        continue;
      }
      const dist = Math.hypot(other.x - tank.x, other.y - tank.y);
      if (
        dist < bestDist ||
        (dist === bestDist && best !== null && other.slotIndex < best.slotIndex)
      ) {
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

  public override executeActive(tank: ReadonlyTankView, ctx: TraitContext): TraitExecuteResult {
    if (!tank.alive) {
      return { ok: false, consumesShot: false, label: this.label, reason: 'dead', effects: [] };
    }

    const victim = this.findNearestEnemy(tank, ctx);
    if (!victim) {
      return {
        ok: false,
        consumesShot: false,
        label: this.label,
        reason: 'no_target_in_range',
        effects: [],
      };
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

    const grabEffect: CrocodileGrabEffectDTO = {
      id: `grab_${ctx.turnNumber ?? 0}_${tank.slotIndex}_${victim.slotIndex}`,
      kind: 'crocodile_grab',
      attackerSlotIndex: tank.slotIndex,
      victimSlotIndex: victim.slotIndex,
      toX,
      toY,
      damage: CrocodileTrait.BITE_DAMAGE,
      elapsedSec: 0,
      thrashDurationSec: CrocodileTrait.THRASH_DURATION_SEC,
      thrown: false,
      throwStartX: victim.x,
      throwStartY: victim.y,
      throwElapsedSec: 0,
      throwDurationSec: CrocodileTrait.THROW_DURATION_SEC,
    };

    return {
      ok: true,
      consumesShot: true,
      label: this.label,
      effects: [
        { kind: 'start_world_effect', effect: grabEffect },
        { kind: 'activate', slotIndex: tank.slotIndex, traitId: this.id, label: this.label },
      ],
    };
  }
}

export const crocodileTrait = new CrocodileTrait();
