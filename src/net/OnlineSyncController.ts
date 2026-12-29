import type { DomainEvent } from '../engine/core/DomainEvents.js';
import { MatchEngine } from '../engine/core/MatchEngine.js';
import type {
  MatchSnapshotDTO,
  ReadonlyMatchView,
  TurnLaunchPayload,
  TurnResolution,
} from '../engine/core/MatchViews.js';
import type { ServerMessage } from '../engine/protocol/Messages.js';
import type { RoomState } from '../engine/protocol/RoomTypes.js';
import type { WeaponSlot } from '../engine/weapons/WeaponBehavior.js';
import { MapRegistry, mapRegistry } from '../engine/terrain/MapRegistry.js';
import { TankRegistry, tankRegistry } from '../registry/TankRegistry.js';

export type OnlineSyncState =
  | 'idle'
  | 'aiming'
  | 'simulating_mirror'
  | 'awaiting_authoritative_resolve'
  | 'gameover';

export interface PendingLocalAim {
  readonly slotIndex: number;
  readonly aimRevision: number;
  readonly facing: 1 | -1;
  readonly aimAngleDeg: number;
  readonly weaponSlot: WeaponSlot;
}

export interface OnlineSyncCallbacks {
  onStateChanged?(view: ReadonlyMatchView): void;
  onDomainEvent?(event: DomainEvent): void;
  onResendUnackedAim?(pending: PendingLocalAim): void;
  onSyncStateChanged?(state: OnlineSyncState): void;
}

export interface OnlineSyncControllerOptions {
  readonly tankRegistry?: TankRegistry;
  readonly mapRegistry?: MapRegistry;
  readonly callbacks?: OnlineSyncCallbacks;
}

interface BufferedResolution {
  readonly resolution: TurnResolution;
  readonly roomState: RoomState;
}

/**
 * Finite state machine coordinating the client-side deterministic MatchEngine mirror
 * against authoritative server broadcasts and monotonic aimRevision acknowledgments.
 */
export class OnlineSyncController {
  private readonly tankReg: TankRegistry;
  private readonly mapReg: MapRegistry;
  private readonly callbacks: OnlineSyncCallbacks | undefined;

  private syncState: OnlineSyncState = 'idle';
  private mirror: MatchEngine | null = null;
  private unsubMirror: (() => void) | null = null;
  private myPlayerId: string | null = null;
  private mySlotIndex: number | null = null;
  private localAimRevision = 0;
  private pendingLocalAim: PendingLocalAim | null = null;
  private pendingAuthoritativeResolve: BufferedResolution | null = null;

  constructor(options: OnlineSyncControllerOptions = {}) {
    this.tankReg = options.tankRegistry ?? tankRegistry;
    this.mapReg = options.mapRegistry ?? mapRegistry;
    this.callbacks = options.callbacks;
  }

  public getSyncState(): OnlineSyncState {
    return this.syncState;
  }

  public getMySlotIndex(): number | null {
    return this.mySlotIndex;
  }

  public getLocalAimRevision(): number {
    return this.localAimRevision;
  }

  public getPendingLocalAim(): PendingLocalAim | null {
    return this.pendingLocalAim;
  }

  public getReadView(): ReadonlyMatchView | null {
    return this.mirror ? this.mirror.getReadView() : null;
  }

  public setIdentity(myPlayerId: string | null, mySlotIndex: number | null): void {
    this.myPlayerId = myPlayerId;
    this.mySlotIndex = mySlotIndex;
  }

  public reset(): void {
    this.detachMirror();
    this.pendingLocalAim = null;
    this.pendingAuthoritativeResolve = null;
    this.localAimRevision = 0;
    this.setSyncState('idle');
  }

  public recordLocalAim(
    slotIndex: number,
    updates: { facing?: 1 | -1; aimAngleDeg?: number; weaponSlot?: WeaponSlot },
  ): PendingLocalAim | null {
    if (!this.mirror || this.syncState === 'idle' || this.syncState === 'gameover') {
      return null;
    }
    if (this.mySlotIndex !== null && slotIndex !== this.mySlotIndex) {
      return null;
    }

    const nextRevision = this.localAimRevision + 1;
    const applied = this.mirror.updateAim({
      slotIndex,
      facing: updates.facing,
      aimAngleDeg: updates.aimAngleDeg,
      weaponSlot: updates.weaponSlot,
      aimRevision: nextRevision,
    });
    if (!applied) {
      return null;
    }

    const tank = this.mirror.getReadView().combatants.find((c) => c.slotIndex === slotIndex);
    if (!tank) {
      return null;
    }

    this.localAimRevision = nextRevision;
    const pending: PendingLocalAim = {
      slotIndex,
      aimRevision: nextRevision,
      facing: tank.facing,
      aimAngleDeg: tank.aimAngleDeg,
      weaponSlot: tank.selectedWeapon,
    };
    this.pendingLocalAim = pending;
    this.notifyStateChanged();
    return pending;
  }

  public onRoomState(roomState: RoomState): void {
    if (roomState.phase === 'lobby' || !roomState.match) {
      this.reset();
      return;
    }

    if (this.myPlayerId) {
      const combatant = roomState.match.combatants.find((c) => c.id === this.myPlayerId);
      if (combatant) {
        this.mySlotIndex = combatant.slotIndex;
      }
    }

    if (this.syncState === 'simulating_mirror' && roomState.match.phase === 'resolving') {
      return;
    }

    this.pendingAuthoritativeResolve = null;
    this.reconcile(roomState.match);
  }

  public onTankMoved(msg: Extract<ServerMessage, { type: 'tank_moved' }>): void {
    if (!this.mirror) {
      return;
    }
    const applied = this.mirror.applyRemoteTankMove({
      slotIndex: msg.slotIndex,
      x: msg.x,
      y: msg.y,
      facing: msg.facing,
      slopeDeg: msg.slopeDeg,
      fuel: msg.fuel,
      alive: msg.alive,
      deathReason: msg.deathReason,
      ...(msg.vx !== undefined ? { vx: msg.vx } : {}),
      ...(msg.vy !== undefined ? { vy: msg.vy } : {}),
      ...(msg.airborne !== undefined ? { airborne: msg.airborne } : {}),
      ...(msg.burrowed !== undefined ? { burrowed: msg.burrowed } : {}),
      ...(msg.submerged !== undefined ? { submerged: msg.submerged } : {}),
      ...(msg.stealthed !== undefined ? { stealthed: msg.stealthed } : {}),
      ...(msg.defenseMode !== undefined ? { defenseMode: msg.defenseMode } : {}),
      ...(msg.hp !== undefined ? { hp: msg.hp } : {}),
    });
    if (!applied) {
      return;
    }
    if (this.mirror.getPhase() === 'gameover') {
      this.setSyncState('gameover');
    }
    this.notifyStateChanged();
  }

  public onAimUpdated(msg: Extract<ServerMessage, { type: 'aim_updated' }>): void {
    if (!this.mirror) {
      return;
    }

    const isOwnSlot = this.mySlotIndex !== null && msg.slotIndex === this.mySlotIndex;
    if (isOwnSlot) {
      if (msg.aimRevision < this.localAimRevision) {
        return;
      }
      if (this.pendingLocalAim && msg.aimRevision >= this.pendingLocalAim.aimRevision) {
        this.pendingLocalAim = null;
      }
      if (msg.aimRevision > this.localAimRevision) {
        this.localAimRevision = msg.aimRevision;
      }
    }

    const updated = this.mirror.updateAim({
      slotIndex: msg.slotIndex,
      facing: msg.facing,
      aimAngleDeg: msg.aimAngleDeg,
      weaponSlot: msg.weaponSlot,
      aimRevision: msg.aimRevision,
    });
    if (updated) {
      this.notifyStateChanged();
    }
  }

  public onTurnLaunched(launch: TurnLaunchPayload): void {
    if (!this.mirror) {
      return;
    }
    this.pendingAuthoritativeResolve = null;
    this.setSyncState('simulating_mirror');
    this.mirror.beginFromLaunch(launch);
    this.notifyStateChanged();
  }

  public stepMirror(dtSec: number): void {
    if (!this.mirror || this.syncState !== 'simulating_mirror') {
      return;
    }

    const res = this.mirror.stepSimulation(dtSec);
    const hasPendingVisualState =
      res.stateChanged ||
      this.mirror.getReadView().liveProjectiles.length > 0 ||
      (this.mirror.toSnapshot().activeEffects?.length ?? 0) > 0;
    if (hasPendingVisualState) {
      this.notifyStateChanged();
    }

    if (res.turnFinished) {
      if (this.pendingAuthoritativeResolve) {
        const buffered = this.pendingAuthoritativeResolve;
        this.pendingAuthoritativeResolve = null;
        if (buffered.roomState.match) {
          this.reconcile(buffered.roomState.match);
        } else {
          this.setSyncState(this.mirror.getPhase() === 'gameover' ? 'gameover' : 'aiming');
        }
      } else {
        this.setSyncState('awaiting_authoritative_resolve');
      }
    }
  }

  public onTurnResolved(resolution: TurnResolution, roomState: RoomState): void {
    if (this.syncState === 'simulating_mirror') {
      this.pendingAuthoritativeResolve = { resolution, roomState };
      return;
    }

    this.pendingAuthoritativeResolve = null;
    if (roomState.match) {
      this.reconcile(roomState.match);
    } else if (this.mirror) {
      this.setSyncState(this.mirror.getPhase() === 'gameover' ? 'gameover' : 'aiming');
    }
  }

  public onTurnTimer(msg: Extract<ServerMessage, { type: 'turn_timer' }>): void {
    if (!this.mirror) {
      return;
    }
    this.mirror.setTurnTimeLeft(msg.timeLeftSec);
    this.notifyStateChanged();
  }

  public onTraitExecuted(msg: Extract<ServerMessage, { type: 'trait_executed' }>): void {
    if (
      msg.state.match &&
      !(this.syncState === 'simulating_mirror' && msg.state.match.phase === 'resolving')
    ) {
      this.pendingAuthoritativeResolve = null;
      this.reconcile(msg.state.match);
    }
    this.callbacks?.onDomainEvent?.({
      id: Date.now(),
      kind: 'TraitActivated',
      slotIndex: msg.slotIndex,
      traitId: msg.traitId,
      label: msg.label,
    });
  }

  public reconcile(snapshot: MatchSnapshotDTO): PendingLocalAim | null {
    this.attachMirror(snapshot);
    const mirror = this.mirror!;

    let unackedAimToResend: PendingLocalAim | null = null;
    if (this.mySlotIndex !== null) {
      const serverTank = mirror.getReadView().combatants.find((c) => c.slotIndex === this.mySlotIndex);
      if (serverTank) {
        this.localAimRevision = Math.max(this.localAimRevision, serverTank.aimRevision);
        if (this.pendingLocalAim !== null) {
          if (serverTank.alive && serverTank.aimRevision < this.pendingLocalAim.aimRevision) {
            mirror.updateAim({
              slotIndex: this.pendingLocalAim.slotIndex,
              facing: this.pendingLocalAim.facing,
              aimAngleDeg: this.pendingLocalAim.aimAngleDeg,
              weaponSlot: this.pendingLocalAim.weaponSlot,
              aimRevision: this.pendingLocalAim.aimRevision,
            });
            unackedAimToResend = this.pendingLocalAim;
            this.callbacks?.onResendUnackedAim?.(unackedAimToResend);
          } else {
            this.pendingLocalAim = null;
          }
        }
      }
    }

    this.notifyStateChanged();
    return unackedAimToResend;
  }

  private attachMirror(snapshot: MatchSnapshotDTO): void {
    this.detachMirror();
    this.mirror = MatchEngine.fromSnapshot(snapshot, this.tankReg, this.mapReg);
    this.unsubMirror = this.mirror.subscribe((ev) => {
      this.callbacks?.onDomainEvent?.(ev);
    });

    if (snapshot.phase === 'gameover') {
      this.setSyncState('gameover');
    } else if (snapshot.phase === 'aiming') {
      this.setSyncState('aiming');
    } else {
      this.setSyncState('awaiting_authoritative_resolve');
    }
  }

  private detachMirror(): void {
    if (this.unsubMirror) {
      this.unsubMirror();
      this.unsubMirror = null;
    }
    this.mirror = null;
  }

  private setSyncState(next: OnlineSyncState): void {
    if (this.syncState === next) {
      return;
    }
    this.syncState = next;
    this.callbacks?.onSyncStateChanged?.(next);
  }

  private notifyStateChanged(): void {
    if (this.mirror) {
      this.callbacks?.onStateChanged?.(this.mirror.getReadView());
    }
  }
}
