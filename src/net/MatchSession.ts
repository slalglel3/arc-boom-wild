import type { DomainEventListener } from '../engine/core/DomainEvents.js';
import type { ReadonlyMatchView } from '../engine/core/MatchViews.js';
import type { WeaponSlot } from '../engine/weapons/WeaponBehavior.js';

export interface IMatchSession {
  readonly mode: 'local' | 'online';
  readonly mySlotIndex: number | null;
  getReadView(): ReadonlyMatchView | null;
  subscribeEvents(listener: DomainEventListener): () => void;
  subscribeState(listener: (view: ReadonlyMatchView) => void): () => void;
  move(dir: -1 | 1, dtSec: number): void;
  moveVertical?(dirY: -1 | 1, dtSec: number): void;
  updateAim(
    slotIndex: number,
    updates: { facing?: 1 | -1; aimAngleDeg?: number; weaponSlot?: WeaponSlot },
  ): void;
  fire(params: { power: number; angleDeg: number; facing: 1 | -1; weaponSlot: WeaponSlot }): void;
  passTurn(): void;
  executeTrait(): void;
  stepVisualMirror?(dtSec: number): void;
  dispose(): void;
}
