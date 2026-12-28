import type { Tank } from '../../entities/Tank.js';
import type { TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';

export class RhinoTrait extends BaseAnimalTrait {
  public static readonly CONTACT_RADIUS_PX = 40;
  public static readonly DAMAGE_PER_PX = 1.5;

  public readonly id = 'rhinoceros' as const;
  public readonly mode = 'passive' as const;
  public readonly label = 'RAM';

  public onMoveStep(tank: Tank, movedDx: number, ctx: TraitContext): void {
    if (Math.abs(movedDx) === 0 || !tank.alive) {
      return;
    }

    const pushDir: -1 | 1 = movedDx > 0 ? 1 : -1;
    const minPushPx = Math.max(Math.abs(movedDx) + 2, 4);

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

      const startX = other.x;
      // Continuously push enemy ahead of the rhino along slopes or off ledges
      const targetPushPx = Math.max(
        minPushPx,
        RhinoTrait.CONTACT_RADIUS_PX - Math.abs(other.x - tank.x) + 2,
      );
      const stepPx = 2;
      for (let traveled = 0; traveled < targetPushPx; traveled += stepPx) {
        const nextX = Math.max(20, Math.min(ctx.terrain.width - 20, other.x + pushDir * stepPx));
        if (Math.abs(nextX - other.x) < 0.25) {
          break;
        }
        const probe = other.canClimb(ctx.terrain, nextX, pushDir, stepPx);
        if (probe.grounded) {
          other.setPosition(nextX, probe.y);
        } else if (!ctx.terrain.isSolidWorld(nextX, Math.max(0, other.y - 16))) {
          other.setPosition(nextX, other.y);
        } else {
          break;
        }
      }

      const pushedDistPx = Math.abs(other.x - startX);
      if (pushedDistPx > 0) {
        other.refreshSlope(ctx.terrain);
        const damage = Math.max(1, Math.round(pushedDistPx * RhinoTrait.DAMAGE_PER_PX));
        other.applyDamage(damage);
        ctx.emitTankMoved?.(other);
        ctx.emitTraitActivated?.(tank.slotIndex, this.id, 'RAM');
      }
    }
  }
}

export const rhinoTrait = new RhinoTrait();
