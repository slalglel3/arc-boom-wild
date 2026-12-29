import type { ReadonlyTankView } from '../entities/Tank.js';
import type { ReadonlyTerrainView } from '../terrain/TerrainMask.js';
import type { TankId } from '../weapons/WeaponBehavior.js';
import type { TraitEffect, TremorDisplacement } from './TraitEffect.js';

export type { TremorDisplacement };

export type TraitMode = 'passive' | 'active_move' | 'active_attack';

export interface TraitContext {
  readonly terrain: ReadonlyTerrainView;
  readonly allTanks: readonly ReadonlyTankView[];
  readonly turnNumber?: number;
  nextRandom(): number;
}

export interface TraitActionResult {
  readonly ok: boolean;
  readonly consumesShot: boolean;
  readonly label: string;
  readonly reason?: string;
}

export interface TraitExecuteResult extends TraitActionResult {
  readonly effects: readonly TraitEffect[];
}

export interface FireTraitModifier {
  readonly damageScale: number;
  readonly isCrit: boolean;
  readonly effects?: readonly TraitEffect[];
}

export interface IncomingDamageModifier {
  readonly damage: number;
  readonly dropFromAir?: boolean;
  readonly effects?: readonly TraitEffect[];
}

export interface AnimalTrait {
  readonly id: TankId;
  readonly mode: TraitMode;
  readonly label: string;
  readonly showJumpPreview?: boolean;
  getActionLabel(tank: ReadonlyTankView): string;
  canActivate(tank: ReadonlyTankView, ctx: TraitContext): boolean;
  onTurnStart?(tank: ReadonlyTankView, ctx: TraitContext): TraitEffect[];
  onMoveStep?(tank: ReadonlyTankView, movedDx: number, ctx: TraitContext): TraitEffect[];
  onBeforeFire?(tank: ReadonlyTankView, ctx: TraitContext): FireTraitModifier;
  onDamageDealt?(
    attacker: ReadonlyTankView,
    target: ReadonlyTankView,
    actualDamage: number,
    ctx: TraitContext,
  ): TraitEffect[];
  onIncomingDamage?(
    target: ReadonlyTankView,
    rawDamage: number,
    ctx: TraitContext,
  ): IncomingDamageModifier;
  onTurnEnd?(tank: ReadonlyTankView, ctx: TraitContext): TraitEffect[];
  executeActive?(tank: ReadonlyTankView, ctx: TraitContext): TraitExecuteResult;
}

export abstract class BaseAnimalTrait implements AnimalTrait {
  public abstract readonly id: TankId;
  public abstract readonly mode: TraitMode;
  public abstract readonly label: string;

  public getActionLabel(_tank: ReadonlyTankView): string {
    return this.label;
  }

  public canActivate(_tank: ReadonlyTankView, _ctx: TraitContext): boolean {
    return false;
  }

  public executeActive(tank: ReadonlyTankView, _ctx: TraitContext): TraitExecuteResult {
    return {
      ok: false,
      consumesShot: false,
      label: this.getActionLabel(tank),
      reason: 'passive',
      effects: [],
    };
  }
}
