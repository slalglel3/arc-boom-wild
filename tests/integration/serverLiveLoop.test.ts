import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createArcBoomServer } from '../../server/index.js';
import { VirtualClock } from '../../src/engine/core/Clock.js';
import type { DomainEvent } from '../../src/engine/core/DomainEvents.js';
import type { MatchSnapshotDTO } from '../../src/engine/core/MatchViews.js';
import type { ClientMessage, ServerMessage } from '../../src/engine/protocol/Messages.js';
import type { RoomState } from '../../src/engine/protocol/RoomTypes.js';
import { LocalMatchSession } from '../../src/net/LocalMatchSession.js';

interface Waiter {
  readonly predicate: (msg: ServerMessage) => boolean;
  readonly resolve: (msg: ServerMessage) => void;
  readonly reject: (err: Error) => void;
}

class WsTestClient {
  public readonly messages: ServerMessage[] = [];
  private ws: WebSocket;
  private readCursor = 0;
  private readonly waiters = new Set<Waiter>();
  private closed = false;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as ServerMessage;
      this.messages.push(msg);
      for (const waiter of [...this.waiters]) {
        if (waiter.predicate(msg)) {
          this.waiters.delete(waiter);
          waiter.resolve(msg);
        }
      }
    });
    this.ws.on('close', () => {
      this.closed = true;
      for (const waiter of [...this.waiters]) {
        this.waiters.delete(waiter);
        waiter.reject(new Error('WebSocket closed before expected message arrived'));
      }
    });
  }

  public static connect(url: string): Promise<WsTestClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.once('open', () => resolve(new WsTestClient(ws)));
      ws.once('error', (err) => reject(err));
    });
  }

  public send(msg: ClientMessage): void {
    this.ws.send(JSON.stringify(msg));
  }

  public getCursor(): number {
    return this.messages.length;
  }

  public hasSince<T extends ServerMessage['type']>(
    sinceCursor: number,
    type: T,
    predicate?: (msg: Extract<ServerMessage, { type: T }>) => boolean,
  ): Extract<ServerMessage, { type: T }> | null {
    for (let i = sinceCursor; i < this.messages.length; i++) {
      const msg = this.messages[i]!;
      if (msg.type === type) {
        const typed = msg as Extract<ServerMessage, { type: T }>;
        if (!predicate || predicate(typed)) {
          return typed;
        }
      }
    }
    return null;
  }

  public indexOfSince(sinceCursor: number, type: ServerMessage['type']): number {
    for (let i = sinceCursor; i < this.messages.length; i++) {
      if (this.messages[i]!.type === type) {
        return i;
      }
    }
    return -1;
  }

  public waitFor<T extends ServerMessage['type']>(
    type: T,
    predicate?: (msg: Extract<ServerMessage, { type: T }>) => boolean,
    timeoutMs = 5000,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    for (let i = this.readCursor; i < this.messages.length; i++) {
      const msg = this.messages[i]!;
      if (msg.type === type) {
        const typed = msg as Extract<ServerMessage, { type: T }>;
        if (!predicate || predicate(typed)) {
          this.readCursor = i + 1;
          return Promise.resolve(typed);
        }
      }
    }

    if (this.closed) {
      return Promise.reject(new Error(`Cannot wait for ${type}: WebSocket is closed`));
    }

    return new Promise<Extract<ServerMessage, { type: T }>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(waiter);
        reject(new Error(`Timed out waiting for message type: ${type}`));
      }, timeoutMs);

      const waiter: Waiter = {
        predicate: (msg) => {
          if (msg.type !== type) return false;
          const typed = msg as Extract<ServerMessage, { type: T }>;
          return !predicate || predicate(typed);
        },
        resolve: (msg) => {
          clearTimeout(timer);
          const idx = this.messages.indexOf(msg, this.readCursor);
          if (idx >= 0) {
            this.readCursor = idx + 1;
          }
          resolve(msg as Extract<ServerMessage, { type: T }>);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      };
      this.waiters.add(waiter);
    });
  }

  public close(): void {
    if (!this.closed) {
      this.ws.close();
    }
  }
}

function flushLoopbackIo(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function advanceClockUntil(
  clock: VirtualClock,
  stepMs: number,
  maxSteps: number,
  done: () => boolean,
): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    if (done()) {
      return;
    }
    clock.advance(stepMs);
    await flushLoopbackIo();
    await flushLoopbackIo();
  }
  if (!done()) {
    throw new Error(`advanceClockUntil did not satisfy condition within ${maxSteps * stepMs}ms`);
  }
}

describe('Phase 2 Integration: Live Server Simulation Loop & LocalMatchSession', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('runs an 8-slot Human(2)+AI(6) team match over WebSocket with VirtualClock, turn timeout auto-pass, and clientToken reconnect', async () => {
    const virtualClock = new VirtualClock();
    const server = createArcBoomServer({
      port: 0,
      clock: virtualClock,
      simIntervalMs: 16,
      timerIntervalMs: 1000,
    });
    const port = await server.start();
    const url = `ws://127.0.0.1:${port}`;
    const openClients: WsTestClient[] = [];

    cleanups.push(async () => {
      for (const c of openClients) {
        c.close();
      }
      virtualClock.clearAll();
      await server.close();
    });

    const c1 = await WsTestClient.connect(url);
    const c2 = await WsTestClient.connect(url);
    openClients.push(c1, c2);

    c1.send({ type: 'hello', playerName: 'CommanderAlpha' });
    await c1.waitFor('welcome');
    await c1.waitFor('room_list');

    c2.send({ type: 'hello', playerName: 'CommanderBravo' });
    const welcome2 = await c2.waitFor('welcome');
    await c2.waitFor('room_list');
    const c2Token = welcome2.clientToken;

    c1.send({
      type: 'create_room',
      roomName: 'Arc-Boom Arena',
      mapId: 'sky_citadel',
      teamMode: 'teams2',
      tankId: 'turtle',
    });
    const joined1 = await c1.waitFor('room_joined');
    const roomId = joined1.roomId;

    c2.send({ type: 'join_room', roomId, tankId: 'crocodile' });
    const joined2 = await c2.waitFor('room_joined');
    expect(joined2.roomId).toBe(roomId);
    const c2SlotIndex = joined2.mySlotIndex;

    // Fill the remaining 5 open slots with AI -> total 2 Humans + 6 AI
    for (const slotIndex of [3, 4, 5, 6, 7]) {
      c1.send({ type: 'set_slot_ai', slotIndex, action: 'add' });
    }

    const filledRoomState = await c1.waitFor(
      'room_state',
      (m) =>
        m.state.slots.filter((s) => s.kind === 'human').length === 2 &&
        m.state.slots.filter((s) => s.kind === 'ai').length === 6,
    );
    expect(filledRoomState.state.slots.length).toBe(8);

    c1.send({ type: 'start_match' });
    const battleStart = await c1.waitFor('room_state', (m) => m.state.phase === 'battle');
    expect(battleStart.state.match).not.toBeNull();
    expect(battleStart.state.match!.combatants).toHaveLength(8);
    expect(battleStart.state.match!.combatants.filter((c) => c.kind === 'human')).toHaveLength(2);
    expect(battleStart.state.match!.combatants.filter((c) => c.kind === 'ai')).toHaveLength(6);

    let currentState: RoomState = battleStart.state;
    let currentMatch: MatchSnapshotDTO = battleStart.state.match!;
    let aiTurnsResolved = 0;

    const resolveSingleTurn = async (match: MatchSnapshotDTO): Promise<RoomState> => {
      const cursor = c1.getCursor();
      const active = match.combatants.find((c) => c.slotIndex === match.activeSlotIndex);
      expect(active).toBeDefined();

      if (active!.kind === 'human') {
        const sender = active!.slotIndex === joined1.mySlotIndex ? c1 : c2;
        sender.send({
          type: 'battle_fire',
          power: 55,
          angleDeg: 45,
          facing: active!.facing,
          weaponSlot: 1,
        });
        await c1.waitFor('turn_launched');
      } else {
        aiTurnsResolved += 1;
      }

      await advanceClockUntil(
        virtualClock,
        50,
        600,
        () => c1.hasSince(cursor, 'turn_resolved') !== null,
      );

      const launchedIdx = c1.indexOfSince(cursor, 'turn_launched');
      const resolvedIdx = c1.indexOfSince(cursor, 'turn_resolved');
      expect(launchedIdx).toBeGreaterThanOrEqual(0);
      expect(resolvedIdx).toBeGreaterThan(launchedIdx);

      const resolvedMsg = c1.hasSince(cursor, 'turn_resolved')!;
      return resolvedMsg.state;
    };

    // Turn 1: resolve whether first active combatant is human or AI
    currentState = await resolveSingleTurn(currentMatch);
    currentMatch = currentState.match!;
    expect(currentMatch.turnNumber).toBe(2);

    // Ensure we reach a human turn (stepping any AI turns in 50ms VirtualClock increments)
    for (let guard = 0; guard < 8; guard++) {
      const active = currentMatch.combatants.find((c) => c.slotIndex === currentMatch.activeSlotIndex);
      if (active?.kind === 'human') {
        break;
      }
      currentState = await resolveSingleTurn(currentMatch);
      currentMatch = currentState.match!;
    }

    const activeHuman = currentMatch.combatants.find(
      (c) => c.slotIndex === currentMatch.activeSlotIndex,
    );
    expect(activeHuman?.kind).toBe('human');

    // Test human turn timeout auto-pass by advancing VirtualClock 25 seconds
    const turnBeforeTimeout = currentMatch.turnNumber;
    const timeoutCursor = c1.getCursor();

    for (let sec = 0; sec < 25; sec++) {
      virtualClock.advance(1000);
      await flushLoopbackIo();
    }

    await advanceClockUntil(
      virtualClock,
      50,
      100,
      () => c1.hasSince(timeoutCursor, 'turn_resolved') !== null,
    );

    const timeoutLaunchedIdx = c1.indexOfSince(timeoutCursor, 'turn_launched');
    const timeoutResolvedIdx = c1.indexOfSince(timeoutCursor, 'turn_resolved');
    expect(timeoutLaunchedIdx).toBeGreaterThanOrEqual(0);
    expect(timeoutResolvedIdx).toBeGreaterThan(timeoutLaunchedIdx);

    const timeoutResolved = c1.hasSince(timeoutCursor, 'turn_resolved')!;
    expect(timeoutResolved.state.match?.turnNumber).toBe(turnBeforeTimeout + 1);
    currentState = timeoutResolved.state;
    currentMatch = currentState.match!;

    // Guarantee at least one full AI turn (camera beat -> move -> shot solve -> sweep -> fire -> 16ms sim) ran
    if (aiTurnsResolved === 0) {
      for (let guard = 0; guard < 8; guard++) {
        const active = currentMatch.combatants.find((c) => c.slotIndex === currentMatch.activeSlotIndex);
        if (active?.kind === 'ai') {
          currentState = await resolveSingleTurn(currentMatch);
          currentMatch = currentState.match!;
          break;
        }
        currentState = await resolveSingleTurn(currentMatch);
        currentMatch = currentState.match!;
      }
    }
    expect(aiTurnsResolved).toBeGreaterThanOrEqual(1);

    // Test disconnect & reconnect via clientToken
    const disconnectCursor = c1.getCursor();
    c2.close();

    await c1.waitFor(
      'room_state',
      (m) =>
        m.state.slots[c2SlotIndex]?.connected === false &&
        c1.messages.indexOf(m) >= disconnectCursor,
    );

    const c2Reconnected = await WsTestClient.connect(url);
    openClients.push(c2Reconnected);
    c2Reconnected.send({
      type: 'hello',
      playerName: 'CommanderBravo',
      clientToken: c2Token,
    });

    const welcomeRe = await c2Reconnected.waitFor('welcome');
    expect(welcomeRe.playerId).toBeTruthy();

    const rejoined = await c2Reconnected.waitFor('room_joined');
    expect(rejoined.roomId).toBe(roomId);
    expect(rejoined.mySlotIndex).toBe(c2SlotIndex);
    expect(rejoined.state.phase).toBe('battle');
  });

  it('runs a full turn in LocalMatchSession with VirtualClock emitting MuzzleFired, ProjectileImpacted, and TurnResolved', () => {
    const virtualClock = new VirtualClock();
    const events: DomainEvent[] = [];

    const session = new LocalMatchSession({
      clock: virtualClock,
      simIntervalMs: 16,
      timerIntervalMs: 1000,
      engineOptions: {
        seed: 202604,
        mapId: 'sky_citadel',
        teamMode: 'ffa',
        combatants: [
          {
            slotIndex: 0,
            id: 'local_p1',
            name: 'Local Titan',
            kind: 'human',
            aiDifficulty: 'normal',
            tankId: 'turtle',
            team: 0,
            color: '',
          },
          {
            slotIndex: 1,
            id: 'local_p2',
            name: 'Local Venom',
            kind: 'human',
            aiDifficulty: 'normal',
            tankId: 'crocodile',
            team: 1,
            color: '',
          },
        ],
      },
    });

    cleanups.push(() => {
      session.dispose();
      virtualClock.clearAll();
    });

    const unsub = session.subscribeEvents((ev) => {
      events.push(ev);
    });

    const initialView = session.getReadView();
    expect(initialView).not.toBeNull();
    expect(initialView!.phase).toBe('aiming');

    const active = initialView!.combatants.find((c) => c.slotIndex === initialView!.activeSlotIndex)!;
    session.fire({
      power: 58,
      angleDeg: 45,
      facing: active.facing,
      weaponSlot: 1,
    });

    for (let step = 0; step < 600; step++) {
      virtualClock.advance(50);
      if (events.some((ev) => ev.kind === 'TurnResolved')) {
        break;
      }
    }

    unsub();

    const muzzleIdx = events.findIndex((ev) => ev.kind === 'MuzzleFired');
    const impactIdx = events.findIndex((ev) => ev.kind === 'ProjectileImpacted');
    const resolvedIdx = events.findIndex((ev) => ev.kind === 'TurnResolved');

    expect(muzzleIdx).toBeGreaterThanOrEqual(0);
    expect(impactIdx).toBeGreaterThan(muzzleIdx);
    expect(resolvedIdx).toBeGreaterThan(impactIdx);

    const postView = session.getReadView()!;
    expect(postView.turnNumber).toBe(2);
    expect(postView.phase).toBe('aiming');
  });
});
