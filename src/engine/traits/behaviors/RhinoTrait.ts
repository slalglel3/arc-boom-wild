import type { ReadonlyTankView } from '../../entities/Tank.js';
import type { TraitContext } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';
import type { TraitEffect } from '../TraitEffect.js';

export class RhinoTrait extends BaseAnimalTrait {
  public static readonly CONTACT_RADIUS_PX = 40;
  public static readonly DAMAGE_PER_PX = 1.5;

  public readonly id = 'rhinoceros' as const;
  public readonly mode = 'passive' as const;
  public readonly label = 'RAM';

  public onMoveStep(tank: ReadonlyTankView, movedDx: number, ctx: TraitContext): TraitEffect[] {
    if (Math.abs(movedDx) === 0 || !tank.alive) {
      return [];
    }

    const pushDir: -1 | 1 = movedDx > 0 ? 1 : -1;
    const minPushPx = Math.max(Math.abs(movedDx) + 2, 4);
    const effects: TraitEffect[] = [];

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

      const deltaX = other.x - tank.x;
      // Only ram enemies in front of movement direction (allow minor overlap tolerance).
      if (Math.sign(deltaX) !== pushDir && Math.abs(deltaX) > 6) {
        continue;
      }

      const dist = Math.hypot(deltaX, other.y - tank.y);
      if (dist > RhinoTrait.CONTACT_RADIUS_PX) {
        continue;
      }

      const targetPushPx = Math.max(
        minPushPx,
        RhinoTrait.CONTACT_RADIUS_PX - Math.abs(deltaX) + 2,
      );
      const stepPx = 2;
      let curX = other.x;
      const checkY = Math.max(0, other.y - 16);
      for (let traveled = 0; traveled < targetPushPx; traveled += stepPx) {
        const nextX = Math.max(20, Math.min(ctx.terrain.width - 20, curX + pushDir * stepPx));
        if (Math.abs(nextX - curX) < 0.25) {
          break;
        }
        if (ctx.terrain.isSolidWorld(nextX, checkY)) {
          break;
        }
        curX = nextX;
      }

      const pushedDistPx = Math.abs(curX - other.x);
      if (pushedDistPx > 0) {
        const damage = Math.max(1, Math.round(pushedDistPx * RhinoTrait.DAMAGE_PER_PX));
        effects.push({
          kind: 'displace_tank',
          slotIndex: other.slotIndex,
          dx: pushDir * pushedDistPx,
          sourceSlotIndex: tank.slotIndex,
        });
        effects.push({
          kind: 'apply_damage',
          intent: {
            targetSlotIndex: other.slotIndex,
            rawDamage: damage,
            knockbackX: 0,
            knockbackY: 0,
            cause: 'rhino_ram',
            triggerOnDamageDealt: true,
          },
        });
        effects.push({
          kind: 'activate',
          slotIndex: tank.slotIndex,
          traitId: this.id,
          label: 'RAM',
        });
      }
    }

    return effects;
  }
}

export const rhinoTrait = new RhinoTrait();
