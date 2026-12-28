import type { ReadonlyTankView, Tank } from '../entities/Tank.js';
import type { TerrainMask } from '../terrain/TerrainMask.js';
import type { TankId } from '../weapons/WeaponBehavior.js';

export type TraitMode = 'passive' | 'active_move' | 'active_attack';

export interface TremorDisplacement {
  readonly slotIndex: number;
  readonly dx: number;
  readonly fell: boolean;
}

export interface TraitContext {
  readonly terrain: TerrainMask;
  readonly allTanks: readonly Tank[];
  nextRandom(): number;
  spawnWolfPup?(owner: Tank): void;
  emitTremor?(
    centerX: number,
    radius: number,
    displacements: ReadonlyArray<TremorDisplacement>,
  ): void;
  emitCrit?(slotIndex: number): void;
  emitCrocodileThrow?(
    attackerSlot: number,
    victimSlot: number,
    toX: number,
    toY: number,
    damage: number,
  ): void;
  startCrocodileGrab?(
    attacker: Tank,
    victim: Tank,
    toX: number,
    toY: number,
    damage: number,
  ): void;
  startLeopardJump?(
    tank: Tank,
    toX: number,
    toY: number,
    arcHeight: number,
  ): void;
  emitTankMoved?(tank: Tank): void;
  emitTraitActivated?(slotIndex: number, traitId: TankId, label: string): void;
}

export interface TraitActionResult {
  readonly ok: boolean;
  readonly consumesShot: boolean;
  readonly label: string;
  readonly reason?: string;
}

export interface FireTraitModifier {
  readonly damageScale: number;
  readonly isCrit: boolean;
}

export interface IncomingDamageModifier {
  readonly damage: number;
  readonly dropFromAir?: boolean;
}

export interface AnimalTrait {
  readonly id: TankId;
  readonly mode: TraitMode;
  readonly label: string;
  readonly showJumpPreview?: boolean;
  getActionLabel(tank: ReadonlyTankView): string;
  canActivate(tank: ReadonlyTankView, ctx: TraitContext): boolean;
  onTurnStart?(tank: Tank, ctx: TraitContext): void;
  onMoveStep?(tank: Tank, movedDx: number, ctx: TraitContext): void;
  onBeforeFire?(tank: Tank, ctx: TraitContext): FireTraitModifier;
  onDamageDealt?(attacker: Tank, target: Tank, actualDamage: number, ctx: TraitContext): void;
  onIncomingDamage?(target: Tank, rawDamage: number, ctx: TraitContext): IncomingDamageModifier;
  onTurnEnd?(tank: Tank, ctx: TraitContext): void;
  executeActive?(tank: Tank, ctx: TraitContext): TraitActionResult;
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

  public executeActive(tank: Tank, _ctx: TraitContext): TraitActionResult {
    return {
      ok: false,
      consumesShot: false,
      label: this.getActionLabel(tank),
      reason: 'passive',
    };
  }
}
