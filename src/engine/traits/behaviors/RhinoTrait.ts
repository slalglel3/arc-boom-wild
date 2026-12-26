import type { Tank } from '../../entities/Tank.js';
import type { TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';

export class RhinoTrait extends BaseAnimalTrait {
  public static readonly CONTACT_RADIUS_PX = 38;
  public static readonly PUSH_DISTANCE_PX = 28;
  public static readonly COLLISION_DAMAGE = 20;
  public static readonly PUSH_DAMAGE = 15;

  public readonly id = 'rhinoceros' as const;
  public readonly mode = 'passive' as const;
  public readonly label = 'RAM';

  private readonly hitTargetsThisTurn = new Map<number, Set<number>>();

  public onTurnStart(tank: Tank, _ctx: TraitContext): void {
    this.hitTargetsThisTurn.delete(tank.slotIndex);
  }

  public onMoveStep(tank: Tank, movedDx: number, ctx: TraitContext): void {
    if (Math.abs(movedDx) === 0 || !tank.alive) {
      return;
    }

    let hitSet = this.hitTargetsThisTurn.get(tank.slotIndex);
    if (!hitSet) {
      hitSet = new Set<number>();
      this.hitTargetsThisTurn.set(tank.slotIndex, hitSet);
    }

    const pushDir: -1 | 1 = movedDx > 0 ? 1 : -1;
    for (const other of ctx.allTanks) {
      if (
        !other.alive ||
        other.team === tank.team ||
        other.airborne ||
        other.burrowed ||
        other.submerged ||
        hitSet.has(other.slotIndex)
      ) {
        continue;
      }

      const dist = Math.hypot(other.x - tank.x, other.y - tank.y);
      if (dist > RhinoTrait.CONTACT_RADIUS_PX) {
        continue;
      }

      hitSet.add(other.slotIndex);

      // Push incrementally along slope or off ledges so gentle hills never block push
      let pushed = false;
      const stepPx = 4;
      for (let traveled = 0; traveled < RhinoTrait.PUSH_DISTANCE_PX; traveled += stepPx) {
        const nextX = Math.max(20, Math.min(ctx.terrain.width - 20, other.x + pushDir * stepPx));
        if (Math.abs(nextX - other.x) < 0.5) {
          break;
        }
        const probe = other.canClimb(ctx.terrain, nextX, pushDir, stepPx);
        if (probe.grounded) {
          other.setPosition(nextX, probe.y);
          pushed = true;
        } else if (!ctx.terrain.isSolidWorld(nextX, Math.max(0, other.y - 16))) {
          other.setPosition(nextX, other.y);
          pushed = true;
        } else {
          break;
        }
      }
      if (pushed) {
        other.refreshSlope(ctx.terrain);
        ctx.emitTankMoved?.(other);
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
