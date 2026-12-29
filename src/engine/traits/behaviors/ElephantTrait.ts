import type { ReadonlyTankView } from '../../entities/Tank.js';
import type { TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';
import type { TraitEffect, TremorDisplacement } from '../TraitEffect.js';

export class ElephantTrait extends BaseAnimalTrait {
  public static readonly TREMOR_RADIUS_PX = 260;
  public static readonly MAX_DISPLACEMENT_PX = 3;

  public readonly id = 'elephant' as const;
  public readonly mode = 'passive' as const;
  public readonly label = 'QUAKE';

  public onMoveStep(tank: ReadonlyTankView, movedDx: number, ctx: TraitContext): TraitEffect[] {
    if (Math.abs(movedDx) === 0 || !tank.alive) {
      return [];
    }

    const effects: TraitEffect[] = [];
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

      const checkY = Math.max(0, other.y - 14);
      const dir = Math.sign(dx);
      const maxSteps = Math.abs(dx);
      let safeX = other.x;
      let blocked = false;
      for (let s = 2; s <= maxSteps; s += 2) {
        const testX = Math.max(20, Math.min(ctx.terrain.width - 20, other.x + dir * s));
        if (ctx.terrain.isSolidWorld(testX, checkY)) {
          blocked = true;
          break;
        }
        safeX = testX;
      }
      if (!blocked) {
        const targetX = Math.max(20, Math.min(ctx.terrain.width - 20, other.x + dx));
        if (!ctx.terrain.isSolidWorld(targetX, checkY)) {
          safeX = targetX;
        }
      }

      const appliedDx = safeX - other.x;
      if (appliedDx !== 0) {
        effects.push({
          kind: 'displace_tank',
          slotIndex: other.slotIndex,
          dx: appliedDx,
          sourceSlotIndex: tank.slotIndex,
        });
      }

      const surface = ctx.terrain.findSurfaceBelow(safeX, Math.max(0, other.y - 6));
      const fell = surface === null || surface > other.y + 4;
      displacements.push({
        slotIndex: other.slotIndex,
        dx: appliedDx,
        fell,
      });
    }

    if (displacements.length > 0) {
      effects.push({
        kind: 'tremor',
        centerX: tank.x,
        radius: ElephantTrait.TREMOR_RADIUS_PX,
        displacements,
      });
    }

    return effects;
  }
}

export const elephantTrait = new ElephantTrait();
