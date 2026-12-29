import type { ReadonlyTankView } from '../../entities/Tank.js';
import type { TraitContext, TraitExecuteResult } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';
import type { TraitEffect } from '../TraitEffect.js';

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

    const next = !tank.burrowed;
    const label = next ? 'DIG' : 'UP';
    const effects: TraitEffect[] = [];

    if (next) {
      const digY = Math.min(ctx.terrain.height - 20, tank.y + 18);
      if (!ctx.terrain.isSolidWorld(tank.x, digY) || ctx.terrain.isWaterWorld(tank.x, digY)) {
        return {
          ok: false,
          consumesShot: false,
          label: this.getActionLabel(tank),
          reason: 'no_solid_ground',
          effects: [],
        };
      }
      effects.push(
        { kind: 'set_flag', slotIndex: tank.slotIndex, flag: 'burrowed', value: true },
        {
          kind: 'move_tank',
          slotIndex: tank.slotIndex,
          x: tank.x,
          y: digY,
          refreshSlope: false,
          emitMove: true,
        },
        { kind: 'activate', slotIndex: tank.slotIndex, traitId: this.id, label },
      );
    } else {
      effects.push(
        { kind: 'set_flag', slotIndex: tank.slotIndex, flag: 'burrowed', value: false },
        { kind: 'reset_burrow_turns', slotIndex: tank.slotIndex },
      );
      const surface = ctx.terrain.findSurfaceBelow(tank.x, Math.max(0, tank.y - 60));
      if (surface !== null) {
        effects.push({
          kind: 'move_tank',
          slotIndex: tank.slotIndex,
          x: tank.x,
          y: surface,
          refreshSlope: true,
          emitMove: true,
        });
      }
      effects.push({ kind: 'activate', slotIndex: tank.slotIndex, traitId: this.id, label });
    }

    return {
      ok: true,
      consumesShot: false,
      label,
      effects,
    };
  }

  public onTurnStart(tank: ReadonlyTankView, _ctx: TraitContext): TraitEffect[] {
    if (!tank.alive || !tank.burrowed) {
      return [];
    }
    const effects: TraitEffect[] = [
      { kind: 'increment_burrow_turns', slotIndex: tank.slotIndex },
    ];
    if (tank.burrowTurns + 1 > MoleTrait.MAX_SAFE_BURROW_TURNS) {
      effects.push(
        {
          kind: 'status_tick',
          slotIndex: tank.slotIndex,
          status: 'suffocation',
          rawDamage: MoleTrait.SUFFOCATION_DAMAGE,
        },
        {
          kind: 'activate',
          slotIndex: tank.slotIndex,
          traitId: this.id,
          label: 'SUFFOCATE',
        },
      );
    }
    return effects;
  }
}

export const moleTrait = new MoleTrait();
