import { TypedEventBus } from '../engine/core/DomainEvents.js';
import type { DomainEventListener } from '../engine/core/DomainEvents.js';
import type { ReadonlyMatchView } from '../engine/core/MatchViews.js';
import type { ServerMessage } from '../engine/protocol/Messages.js';
import { MapRegistry } from '../engine/terrain/MapRegistry.js';
import type { WeaponSlot } from '../engine/weapons/WeaponBehavior.js';
import { TankRegistry } from '../registry/TankRegistry.js';
import type { ArcBoomWsClient } from './ArcBoomWsClient.js';
import type { IMatchSession } from './MatchSession.js';
import { OnlineSyncController } from './OnlineSyncController.js';
import type { OnlineSyncState, PendingLocalAim } from './OnlineSyncController.js';

export interface OnlineMatchSessionOptions {
  readonly tankRegistry?: TankRegistry;
  readonly mapRegistry?: MapRegistry;
}

/**
 * Online multiplayer match session implementing IMatchSession on top of
 * ArcBoomWsClient and OnlineSyncController.
 */
export class OnlineMatchSession implements IMatchSession {
  public readonly mode = 'online' as const;

  private readonly client: ArcBoomWsClient;
  private readonly sync: OnlineSyncController;
  private readonly eventBus = new TypedEventBus();
  private readonly stateListeners = new Set<(view: ReadonlyMatchView) => void>();
  private readonly unsubClient: () => void;
  private disposed = false;

  constructor(client: ArcBoomWsClient, options: OnlineMatchSessionOptions = {}) {
    this.client = client;
    this.sync = new OnlineSyncController({
      tankRegistry: options.tankRegistry,
      mapRegistry: options.mapRegistry,
      callbacks: {
        onStateChanged: (view) => this.notifyState(view),
        onDomainEvent: (ev) => this.eventBus.emit(ev),
        onResendUnackedAim: (pending) => this.sendPendingAim(pending),
      },
    });

    this.sync.setIdentity(this.client.playerId, this.client.mySlotIndex);
    if (this.client.currentRoom) {
      this.sync.onRoomState(this.client.currentRoom);
    }

    this.unsubClient = this.client.onMessage((msg) => {
      this.handleServerMessage(msg);
    });
  }

  public get mySlotIndex(): number | null {
    return this.sync.getMySlotIndex();
  }

  public getSyncState(): OnlineSyncState {
    return this.sync.getSyncState();
  }

  public getReadView(): ReadonlyMatchView | null {
    return this.sync.getReadView();
  }

  public subscribeEvents(listener: DomainEventListener): () => void {
    return this.eventBus.subscribe(listener);
  }

  public subscribeState(listener: (view: ReadonlyMatchView) => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  public move(dir: -1 | 1, dtSec: number): void {
    if (this.disposed) {
      return;
    }
    const view = this.sync.getReadView();
    if (!view || this.sync.getSyncState() !== 'aiming' || view.activeSlotIndex !== this.mySlotIndex) {
      return;
    }
    this.client.send({ type: 'battle_move', dir, dtSec });
  }

  public moveVertical(dirY: -1 | 1, dtSec: number): void {
    if (this.disposed) {
      return;
    }
    const view = this.sync.getReadView();
    if (!view || this.sync.getSyncState() !== 'aiming' || view.activeSlotIndex !== this.mySlotIndex) {
      return;
    }
    this.client.send({ type: 'battle_move_vertical', dirY, dtSec });
  }

  public updateAim(
    slotIndex: number,
    updates: { facing?: 1 | -1; aimAngleDeg?: number; weaponSlot?: WeaponSlot },
  ): void {
    if (this.disposed) {
      return;
    }
    const pending = this.sync.recordLocalAim(slotIndex, updates);
    if (pending) {
      this.sendPendingAim(pending);
    }
  }

  public fire(params: {
    power: number;
    angleDeg: number;
    facing: 1 | -1;
    weaponSlot: WeaponSlot;
  }): void {
    if (this.disposed) {
      return;
    }
    this.client.send({
      type: 'battle_fire',
      power: params.power,
      angleDeg: params.angleDeg,
      facing: params.facing,
      weaponSlot: params.weaponSlot,
    });
  }

  public passTurn(): void {
    if (this.disposed) {
      return;
    }
    this.client.send({ type: 'battle_pass' });
  }

  public executeTrait(): void {
    if (this.disposed) {
      return;
    }
    this.client.send({ type: 'battle_trait' });
  }

  public stepVisualMirror(dtSec: number): void {
    if (this.disposed) {
      return;
    }
    this.sync.stepMirror(dtSec);
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.unsubClient();
    this.sync.reset();
    this.eventBus.clear();
    this.stateListeners.clear();
  }

  private handleServerMessage(msg: ServerMessage): void {
    if (this.disposed) {
      return;
    }

    switch (msg.type) {
      case 'welcome':
        this.sync.setIdentity(msg.playerId, this.client.mySlotIndex);
        return;

      case 'room_joined':
        this.sync.setIdentity(msg.myPlayerId, msg.mySlotIndex);
        this.sync.onRoomState(msg.state);
        return;

      case 'room_left':
        this.sync.reset();
        return;

      case 'room_state':
        this.sync.setIdentity(this.client.playerId, this.client.mySlotIndex);
        this.sync.onRoomState(msg.state);
        return;

      case 'tank_moved':
        this.sync.onTankMoved(msg);
        return;

      case 'aim_updated':
        this.sync.onAimUpdated(msg);
        return;

      case 'turn_launched':
        this.sync.onTurnLaunched(msg);
        return;

      case 'turn_resolved':
        this.sync.onTurnResolved(msg.resolution, msg.state);
        return;

      case 'turn_timer':
        this.sync.onTurnTimer(msg);
        return;

      case 'trait_executed':
        this.sync.onTraitExecuted(msg);
        return;
    }
  }

  private sendPendingAim(pending: PendingLocalAim): void {
    this.client.send({
      type: 'battle_aim',
      facing: pending.facing,
      aimAngleDeg: pending.aimAngleDeg,
      weaponSlot: pending.weaponSlot,
      aimRevision: pending.aimRevision,
    });
  }

  private notifyState(view: ReadonlyMatchView): void {
    if (this.disposed || this.stateListeners.size === 0) {
      return;
    }
    for (const listener of [...this.stateListeners]) {
      listener(view);
    }
  }
}
