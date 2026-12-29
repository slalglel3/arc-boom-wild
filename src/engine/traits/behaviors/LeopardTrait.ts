import type { LeopardJumpEffectDTO } from '../../core/ActiveWorldEffect.js';
import type { ReadonlyTankView } from '../../entities/Tank.js';
import type { ReadonlyTerrainView } from '../../terrain/TerrainMask.js';
import type { TraitContext, TraitExecuteResult } from '../AnimalTrait.js';
import { BaseAnimalTrait } from '../AnimalTrait.js';

export interface LeopardJumpPlan {
  readonly startX: number;
  readonly startY: number;
  readonly landedX: number;
  readonly landedY: number;
  readonly arcHeight: number;
}

export class LeopardTrait extends BaseAnimalTrait {
  public static readonly MAX_JUMP_DIST_PX = 80;
  public static readonly MAX_JUMP_HEIGHT_PX = 95;
  public static readonly FUEL_COST = 40;
  public static readonly JUMP_DURATION_SEC = 0.42;

  public readonly id = 'leopard' as const;
  public readonly mode = 'active_move' as const;
  public readonly label = 'JUMP';
  public readonly showJumpPreview = true;

  public static computeJumpPlan(
    tank: Pick<ReadonlyTankView, 'x' | 'y' | 'facing'>,
    terrain: ReadonlyTerrainView,
  ): LeopardJumpPlan | null {
    const startSearchY = Math.max(0, tank.y - LeopardTrait.MAX_JUMP_HEIGHT_PX);

    for (let dist = LeopardTrait.MAX_JUMP_DIST_PX; dist >= 16; dist -= 4) {
      const tx = Math.max(24, Math.min(terrain.width - 24, tank.x + tank.facing * dist));
      if (terrain.isSolidWorld(tx, startSearchY)) {
        continue;
      }
      const surface = terrain.findSurfaceBelow(tx, startSearchY);
      if (
        surface !== null &&
        surface >= startSearchY &&
        surface < terrain.height - 12 &&
        !terrain.isWaterWorld(tx, surface)
      ) {
        const dy = Math.abs(tank.y - surface);
        const arcHeight = Math.max(36, Math.min(72, dy * 0.45 + 36));
        return {
          startX: tank.x,
          startY: tank.y,
          landedX: tx,
          landedY: surface,
          arcHeight,
        };
      }
    }
    return null;
  }

  public override canActivate(tank: ReadonlyTankView, _ctx: TraitContext): boolean {
    return (
      tank.alive &&
      !tank.burrowed &&
      !tank.submerged &&
      tank.fuel >= LeopardTrait.FUEL_COST
    );
  }

  public override executeActive(tank: ReadonlyTankView, ctx: TraitContext): TraitExecuteResult {
    if (!tank.alive) {
      return { ok: false, consumesShot: false, label: this.label, reason: 'dead', effects: [] };
    }
    if (tank.burrowed || tank.submerged) {
      return {
        ok: false,
        consumesShot: false,
        label: this.label,
        reason: 'invalid_state',
        effects: [],
      };
    }
    if (tank.fuel < LeopardTrait.FUEL_COST) {
      return {
        ok: false,
        consumesShot: false,
        label: this.label,
        reason: 'insufficient_fuel',
        effects: [],
      };
    }

    const plan = LeopardTrait.computeJumpPlan(tank, ctx.terrain);
    if (!plan) {
      return {
        ok: false,
        consumesShot: false,
        label: this.label,
        reason: 'no_landing_spot',
        effects: [],
      };
    }

    const jumpEffect: LeopardJumpEffectDTO = {
      id: `jump_${ctx.turnNumber ?? 0}_${tank.slotIndex}`,
      kind: 'leopard_jump',
      slotIndex: tank.slotIndex,
      startX: plan.startX,
      startY: plan.startY,
      toX: plan.landedX,
      toY: plan.landedY,
      arcHeight: plan.arcHeight,
      elapsedSec: 0,
      durationSec: LeopardTrait.JUMP_DURATION_SEC,
    };

    return {
      ok: true,
      consumesShot: false,
      label: this.label,
      effects: [
        { kind: 'consume_fuel', slotIndex: tank.slotIndex, amount: LeopardTrait.FUEL_COST },
        { kind: 'start_world_effect', effect: jumpEffect },
        { kind: 'activate', slotIndex: tank.slotIndex, traitId: this.id, label: this.label },
      ],
    };
  }
}

export const leopardTrait = new LeopardTrait();
