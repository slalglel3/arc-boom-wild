import type { IShotModifier } from '../weapons/ShotModifier.js';
import type { WeaponSlot } from '../weapons/WeaponBehavior.js';

export interface MoveTankCommand {
  readonly slotIndex: number;
  readonly dir: -1 | 1;
  readonly dtSec: number;
}

export interface MoveTankVerticalCommand {
  readonly slotIndex: number;
  readonly dirY: -1 | 1;
  readonly dtSec: number;
}

export interface UpdateAimCommand {
  readonly slotIndex: number;
  readonly facing?: 1 | -1;
  readonly aimAngleDeg?: number;
  readonly weaponSlot?: WeaponSlot;
  readonly aimRevision?: number;
}

export interface FireCommand {
  readonly slotIndex: number;
  readonly weaponSlot: WeaponSlot;
  readonly power: number;
  readonly angleDeg: number;
  readonly facing: 1 | -1;
  readonly modifiers?: readonly IShotModifier[];
}

export interface PassTurnCommand {
  readonly slotIndex: number;
}

export interface ExecuteTraitCommand {
  readonly slotIndex: number;
}
