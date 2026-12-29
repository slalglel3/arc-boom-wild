import type { ReadonlyTankView } from '../../entities/Tank.js';
import type { TraitContext, TraitExecuteResult } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';
import type { TraitEffect } from '../TraitEffect.js';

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

  public override executeActive(tank: ReadonlyTankView, ctx: TraitContext): TraitExecuteResult {
    if (!tank.alive) {
      return {
        ok: false,
        consumesShot: false,
        label: this.getActionLabel(tank),
        reason: 'dead',
        effects: [],
      };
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
        effects: [],
      };
    }

    const next = !tank.submerged;
    let targetY: number;
    if (next) {
      targetY = Math.min(ctx.terrain.height - 20, Math.max(tank.y, ctx.terrain.waterLevelY + 26));
      if (ctx.terrain.isSolidWorld(tank.x, targetY)) {
        targetY = Math.min(ctx.terrain.height - 20, ctx.terrain.waterLevelY + 8);
      }
      if (ctx.terrain.isSolidWorld(tank.x, targetY)) {
        return {
          ok: false,
          consumesShot: false,
          label: this.getActionLabel(tank),
          reason: 'solid_ground_below',
          effects: [],
        };
      }
    } else {
      targetY = Math.max(0, ctx.terrain.waterLevelY - 4);
    }

    const label = next ? 'DIVE' : 'UP';
    return {
      ok: true,
      consumesShot: false,
      label,
      effects: [
        { kind: 'set_flag', slotIndex: tank.slotIndex, flag: 'submerged', value: next },
        {
          kind: 'move_tank',
          slotIndex: tank.slotIndex,
          x: tank.x,
          y: targetY,
          refreshSlope: false,
          emitMove: true,
        },
        { kind: 'activate', slotIndex: tank.slotIndex, traitId: this.id, label },
      ],
    };
  }

  public onDamageDealt(
    attacker: ReadonlyTankView,
    target: ReadonlyTankView,
    actualDamage: number,
    _ctx: TraitContext,
  ): TraitEffect[] {
    if (actualDamage > 0 && target.alive && target.slotIndex !== attacker.slotIndex) {
      return [
        {
          kind: 'apply_bleed',
          targetSlotIndex: target.slotIndex,
          turns: SharkTrait.BLEED_TURNS,
          damagePerTurn: SharkTrait.BLEED_DAMAGE_PER_TURN,
        },
      ];
    }
    return [];
  }
}

export const sharkTrait = new SharkTrait();
