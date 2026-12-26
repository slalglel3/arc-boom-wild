import type { Tank } from '../../entities/Tank.js';
import type { TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';

export class RhinoTrait extends BaseAnimalTrait {
  public static readonly CONTACT_RADIUS_PX = 36;
  public static readonly PUSH_DISTANCE_PX = 28;
  public static readonly COLLISION_DAMAGE = 45;
  public static readonly PUSH_DAMAGE = 35;

  public readonly id = 'rhinoceros' as const;
  public readonly mode = 'passive' as const;
  public readonly label = 'RAM';

  public onMoveStep(tank: Tank, movedDx: number, ctx: TraitContext): void {
    if (Math.abs(movedDx) === 0 || !tank.alive) {
      return;
    }

    const pushDir = movedDx > 0 ? 1 : -1;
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
      if (dist > RhinoTrait.CONTACT_RADIUS_PX) {
        continue;
      }

      const nx = Math.max(
        20,
        Math.min(ctx.terrain.width - 20, other.x + pushDir * RhinoTrait.PUSH_DISTANCE_PX),
      );
      if (!ctx.terrain.isSolidWorld(nx, Math.max(0, other.y - 14))) {
        other.setPosition(nx, other.y, ctx.terrain);
        other.refreshSlope(ctx.terrain);
      }

      other.applyDamage(RhinoTrait.COLLISION_DAMAGE);
      if (other.alive) {
        other.applyDamage(RhinoTrait.PUSH_DAMAGE);
      }
      ctx.emitTraitActivated?.(tank.slotIndex, this.id, 'RAM');
    }
  }
}

export const rhinoTrait = new RhinoTrait();
