/**
 * Serializable discriminated union for ongoing multi-tick world effects
 * (extracted from MatchEngine's private ActiveCrocodileGrab / ActiveLeopardJump).
 *
 * Current MatchEngine timing defaults:
 * - crocodile_grab: thrashDurationSec = 0.72, throwDurationSec = 0.55 (arcHeight = 95px)
 * - leopard_jump: durationSec = 0.42
 */
export interface CrocodileGrabEffectDTO {
  readonly id: string;
  readonly kind: 'crocodile_grab';
  readonly attackerSlotIndex: number;
  readonly victimSlotIndex: number;
  readonly toX: number;
  readonly toY: number;
  readonly damage: number;
  readonly elapsedSec: number;
  readonly thrashDurationSec: number;
  readonly thrown: boolean;
  readonly throwStartX: number;
  readonly throwStartY: number;
  readonly throwElapsedSec: number;
  readonly throwDurationSec: number;
}

export interface LeopardJumpEffectDTO {
  readonly id: string;
  readonly kind: 'leopard_jump';
  readonly slotIndex: number;
  readonly startX: number;
  readonly startY: number;
  readonly toX: number;
  readonly toY: number;
  readonly arcHeight: number;
  readonly elapsedSec: number;
  readonly durationSec: number;
}

export type ActiveWorldEffectDTO = CrocodileGrabEffectDTO | LeopardJumpEffectDTO;

export function isCrocodileGrabEffect(
  effect: ActiveWorldEffectDTO,
): effect is CrocodileGrabEffectDTO {
  return effect.kind === 'crocodile_grab';
}

export function isLeopardJumpEffect(
  effect: ActiveWorldEffectDTO,
): effect is LeopardJumpEffectDTO {
  return effect.kind === 'leopard_jump';
}

/**
 * Returns true if the given combatant is currently controlled by an active world effect
 * and should be skipped by regular gravity stepping (victim of grab, or jumping leopard).
 */
export function isTankLockedByEffect(
  effects: readonly ActiveWorldEffectDTO[],
  slotIndex: number,
): boolean {
  for (const effect of effects) {
    if (effect.kind === 'crocodile_grab' && effect.victimSlotIndex === slotIndex) {
      return true;
    }
    if (effect.kind === 'leopard_jump' && effect.slotIndex === slotIndex) {
      return true;
    }
  }
  return false;
}

export function cloneActiveWorldEffect(effect: ActiveWorldEffectDTO): ActiveWorldEffectDTO {
  return { ...effect };
}
