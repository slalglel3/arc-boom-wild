import type { Tank } from '../../entities/Tank.js';
import type { TraitContext, TremorDisplacement } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';

export class ElephantTrait extends BaseAnimalTrait {
  public static readonly TREMOR_RADIUS_PX = 260;
  public static readonly MAX_DISPLACEMENT_PX = 3;

  public readonly id = 'elephant' as const;
  public readonly mode = 'passive' as const;
  public readonly label = 'QUAKE';

  public onMoveStep(tank: Tank, movedDx: number, ctx: TraitContext): void {
    if (Math.abs(movedDx) === 0 || !tank.alive) {
      return;
    }

    const displacements: TremorDisplacement[] = [];
    for (const other of ctx.allTanks) {
      if (
        !other.alive ||
        other.slotIndex === tank.slotIndex ||
        other.airborne ||
        other.burrowed ||
        other.submerged
      ) {
        continue;
      }

      if (Math.abs(other.x - tank.x) > ElephantTrait.TREMOR_RADIUS_PX) {
        continue;
      }

      const rawShift = Math.round(
        (ctx.nextRandom() * 2 - 1) * ElephantTrait.MAX_DISPLACEMENT_PX,
      );
      const dx = Math.max(
        -ElephantTrait.MAX_DISPLACEMENT_PX,
        Math.min(ElephantTrait.MAX_DISPLACEMENT_PX, rawShift),
      );
      if (dx === 0) {
        continue;
      }

      const nx = Math.max(20, Math.min(ctx.terrain.width - 20, other.x + dx));
      const blocked = ctx.terrain.isSolidWorld(nx, Math.max(0, other.y - 14));
      let appliedDx = 0;
      if (!blocked) {
        appliedDx = nx - other.x;
        other.setPosition(nx, other.y, ctx.terrain);
        other.refreshSlope(ctx.terrain);
      }

      const surface = ctx.terrain.findSurfaceBelow(other.x, Math.max(0, other.y - 6));
      const fell = surface === null || surface > other.y + 4;
      displacements.push({
        slotIndex: other.slotIndex,
        dx: appliedDx,
        fell,
      });
    }

    if (displacements.length > 0) {
      ctx.emitTremor?.(tank.x, ElephantTrait.TREMOR_RADIUS_PX, displacements);
    }
  }
}

export const elephantTrait = new ElephantTrait();
