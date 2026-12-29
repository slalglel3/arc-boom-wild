import { describe, expect, it } from 'vitest';
import { VirtualClock } from '../../src/engine/core/Clock.js';
import type { DomainEvent } from '../../src/engine/core/DomainEvents.js';
import { MatchEngine } from '../../src/engine/core/MatchEngine.js';
import type { MatchSnapshotDTO, TurnLaunchPayload, TurnResolution } from '../../src/engine/core/MatchViews.js';
import { SIM_DT } from '../../src/engine/core/PhysicsConstants.js';
import { TurnDirector } from '../../src/engine/core/TurnDirector.js';
import type { RoomState } from '../../src/engine/protocol/RoomTypes.js';
import { MapRegistry } from '../../src/engine/terrain/MapRegistry.js';
import { OnlineSyncController } from '../../src/net/OnlineSyncController.js';
import type { OnlineSyncState, PendingLocalAim } from '../../src/net/OnlineSyncController.js';
import { tankRegistry } from '../../src/registry/TankRegistry.js';
import { RoomSession } from '../../server/RoomSession.js';

function createAuthoritativeEngine(seed = 4242): MatchEngine {
  return new MatchEngine({
    seed,
    mapId: 'sky_citadel',
    teamMode: 'ffa',
    combatants: [
      {
        slotIndex: 0,
        id: 'player_0',
        name: 'Alpha',
        kind: 'human',
        aiDifficulty: 'normal',
        tankId: 'turtle',
        team: 0,
        color: '',
      },
      {
        slotIndex: 1,
        id: 'player_1',
        name: 'Bravo',
        kind: 'human',
        aiDifficulty: 'normal',
        tankId: 'crocodile',
        team: 1,
        color: '',
      },
    ],
  });
}

function makeBattleRoomState(snapshot: MatchSnapshotDTO): RoomState {
  return {
    roomId: 'SYNC',
    name: 'Arc-Boom Sync Arena',
    hostPlayerId: 'player_0',
    mapId: snapshot.mapId,
    teamMode: snapshot.teamMode,
    phase: 'battle',
    slots: snapshot.combatants.map((c) => ({
      slotIndex: c.slotIndex,
      kind: c.kind,
      playerId: c.id,
      name: c.name,
      tankId: c.tankId,
      team: c.team,
      aiDifficulty: c.aiDifficulty,
      ready: true,
      connected: true,
    })),
    match: snapshot,
  };
}

function resolveAuthoritativeTurn(engine: MatchEngine): TurnResolution {
  const activeSlot = engine.getActiveSlotIndex()!;
  const activeTank = engine.getActiveTankView()!;
  const resolution = engine.fireAndResolveSync({
    slotIndex: activeSlot,
    power: 42,
    angleDeg: 40,
    facing: activeTank.facing,
    weaponSlot: 1,
  });
  if (!resolution) {
    throw new Error('Failed to fire and resolve authoritative turn');
  }
  return resolution;
}

describe('Phase 2 Integration: OnlineSyncController FSM & aimRevision Pre-Aim Reconciliation', () => {
  it('Case A: buffers server turn_resolved arriving before mirror finishes, then preserves unacked local pre-aim and resends it', () => {
    const serverEngine = createAuthoritativeEngine(1001);
    const syncStates: OnlineSyncState[] = [];
    const resentAims: PendingLocalAim[] = [];
    const domainEvents: DomainEvent[] = [];

    const sync = new OnlineSyncController({
      callbacks: {
        onSyncStateChanged: (state) => syncStates.push(state),
        onResendUnackedAim: (pending) => resentAims.push(pending),
        onDomainEvent: (ev) => domainEvents.push(ev),
      },
    });

    sync.setIdentity('player_0', 0);
    sync.onRoomState(makeBattleRoomState(serverEngine.toSnapshot()));
    expect(sync.getSyncState()).toBe('aiming');

    const activeSlot = serverEngine.getActiveSlotIndex()!;
    const activeTank = serverEngine.getActiveTankView()!;
    const launch = serverEngine.beginFire({
      slotIndex: activeSlot,
      power: 42,
      angleDeg: 40,
      facing: activeTank.facing,
      weaponSlot: 1,
    });
    expect(launch).not.toBeNull();

    // Start mirror on turn_launched
    sync.onTurnLaunched(launch!);
    expect(sync.getSyncState()).toBe('simulating_mirror');

    // While simulating, player pre-aims locally twice (rev = 1, then rev = 2)
    const preAim1 = sync.recordLocalAim(0, { aimAngleDeg: 67, weaponSlot: 2 });
    expect(preAim1).not.toBeNull();
    expect(preAim1!.aimRevision).toBe(1);
    expect(preAim1!.aimAngleDeg).toBe(67);
    expect(preAim1!.weaponSlot).toBe(2);

    const preAim2 = sync.recordLocalAim(0, { aimAngleDeg: 72 });
    expect(preAim2).not.toBeNull();
    expect(preAim2!.aimRevision).toBe(2);
    expect(preAim2!.aimAngleDeg).toBe(72);
    expect(preAim2!.weaponSlot).toBe(2);

    // Server resolves turn BEFORE mirror finishes with stale me.aimRevision = 0 (angle 40, weapon 1)
    let serverResolution: TurnResolution | null = null;
    for (let guard = 0; guard < 1200; guard++) {
      const step = serverEngine.stepSimulation(SIM_DT);
      if (step.turnFinished && step.resolution) {
        serverResolution = step.resolution;
        break;
      }
    }
    expect(serverResolution).not.toBeNull();

    const serverSnapshot = serverEngine.toSnapshot();
    const serverMe = serverSnapshot.combatants.find((c) => c.slotIndex === 0)!;
    expect(serverMe.aimRevision).toBe(0);
    expect(serverMe.aimAngleDeg).toBe(40);
    expect(serverMe.selectedWeapon).toBe(1);

    // Mid-simulation room_state('resolving') and early turn_resolved must NOT cut off visual mirror
    sync.onRoomState(makeBattleRoomState({ ...serverSnapshot, phase: 'resolving' }));
    expect(sync.getSyncState()).toBe('simulating_mirror');

    sync.onTurnResolved(serverResolution!, makeBattleRoomState(serverSnapshot));
    expect(sync.getSyncState()).toBe('simulating_mirror');
    expect(resentAims).toHaveLength(0);

    // Step mirror until local turn simulation finishes
    for (let guard = 0; guard < 1200; guard++) {
      sync.stepMirror(SIM_DT);
      if (sync.getSyncState() !== 'simulating_mirror') {
        break;
      }
    }

    expect(sync.getSyncState()).toBe('aiming');
    const reconciledView = sync.getReadView()!;
    expect(reconciledView.turnNumber).toBe(2);

    const mirrorMe = reconciledView.combatants.find((c) => c.slotIndex === 0)!;
    expect(mirrorMe.aimAngleDeg).toBe(72);
    expect(mirrorMe.selectedWeapon).toBe(2);
    expect(mirrorMe.aimRevision).toBe(2);

    expect(sync.getPendingLocalAim()).toEqual({
      slotIndex: 0,
      aimRevision: 2,
      facing: mirrorMe.facing,
      aimAngleDeg: 72,
      weaponSlot: 2,
    });
    expect(resentAims).toHaveLength(1);
    expect(resentAims[0]).toMatchObject({
      slotIndex: 0,
      aimRevision: 2,
      aimAngleDeg: 72,
      weaponSlot: 2,
    });
    expect(domainEvents.some((e) => e.kind === 'TurnResolved')).toBe(true);
    expect(syncStates).toContain('simulating_mirror');
  });

  it('Case B: transitions to awaiting_authoritative_resolve when mirror finishes first, then reconciles acked aim without resend', () => {
    const serverEngine = createAuthoritativeEngine(2002);
    const syncStates: OnlineSyncState[] = [];
    const resentAims: PendingLocalAim[] = [];

    const sync = new OnlineSyncController({
      callbacks: {
        onSyncStateChanged: (state) => syncStates.push(state),
        onResendUnackedAim: (pending) => resentAims.push(pending),
      },
    });

    sync.setIdentity('player_0', 0);
    sync.onRoomState(makeBattleRoomState(serverEngine.toSnapshot()));

    const activeSlot = serverEngine.getActiveSlotIndex()!;
    const activeTank = serverEngine.getActiveTankView()!;
    const launch = serverEngine.beginFire({
      slotIndex: activeSlot,
      power: 42,
      angleDeg: 40,
      facing: activeTank.facing,
      weaponSlot: 1,
    })!;

    sync.onTurnLaunched(launch);
    expect(sync.getSyncState()).toBe('simulating_mirror');

    // Local pre-aim rev = 1, rev = 2
    sync.recordLocalAim(0, { aimAngleDeg: 61, weaponSlot: 2 });
    sync.recordLocalAim(0, { aimAngleDeg: 68 });
    expect(sync.getLocalAimRevision()).toBe(2);

    // Step mirror to completion BEFORE server turn_resolved arrives
    for (let guard = 0; guard < 1200; guard++) {
      sync.stepMirror(SIM_DT);
      if (sync.getSyncState() !== 'simulating_mirror') {
        break;
      }
    }

    expect(sync.getSyncState()).toBe('awaiting_authoritative_resolve');
    const turnBeforeServerResolve = sync.getReadView()!.turnNumber;

    // Additional stepMirror calls while awaiting authoritative resolve must be no-ops (no double turn switch)
    sync.stepMirror(SIM_DT);
    sync.stepMirror(SIM_DT);
    expect(sync.getSyncState()).toBe('awaiting_authoritative_resolve');
    expect(sync.getReadView()!.turnNumber).toBe(turnBeforeServerResolve);

    // Server processes aim rev = 2 before finishing and sends turn_resolved
    serverEngine.updateAim({
      slotIndex: 0,
      aimAngleDeg: 68,
      weaponSlot: 2,
      aimRevision: 2,
    });
    let serverResolution: TurnResolution | null = null;
    for (let guard = 0; guard < 1200; guard++) {
      const step = serverEngine.stepSimulation(SIM_DT);
      if (step.turnFinished && step.resolution) {
        serverResolution = step.resolution;
        break;
      }
    }
    expect(serverResolution).not.toBeNull();

    const serverSnapshot = serverEngine.toSnapshot();
    const serverMe = serverSnapshot.combatants.find((c) => c.slotIndex === 0)!;
    expect(serverMe.aimRevision).toBe(2);

    sync.onTurnResolved(serverResolution!, makeBattleRoomState(serverSnapshot));

    expect(sync.getSyncState()).toBe('aiming');
    expect(sync.getReadView()!.turnNumber).toBe(2);
    expect(sync.getPendingLocalAim()).toBeNull();
    expect(resentAims).toHaveLength(0);

    const mirrorMe = sync.getReadView()!.combatants.find((c) => c.slotIndex === 0)!;
    expect(mirrorMe.aimAngleDeg).toBe(68);
    expect(mirrorMe.selectedWeapon).toBe(2);
    expect(mirrorMe.aimRevision).toBe(2);
    expect(syncStates).toEqual(['aiming', 'simulating_mirror', 'awaiting_authoritative_resolve', 'aiming']);
  });

  it('Case C: ignores stale aim_updated broadcast for own slot when local pre-aim revision is newer', () => {
    const serverEngine = createAuthoritativeEngine(3003);
    const sync = new OnlineSyncController();

    sync.setIdentity('player_0', 0);
    sync.onRoomState(makeBattleRoomState(serverEngine.toSnapshot()));

    const r1 = sync.recordLocalAim(0, { aimAngleDeg: 52, weaponSlot: 2 });
    const r2 = sync.recordLocalAim(0, { aimAngleDeg: 60 });
    const r3 = sync.recordLocalAim(0, { aimAngleDeg: 74 });
    expect(r1?.aimRevision).toBe(1);
    expect(r2?.aimRevision).toBe(2);
    expect(r3?.aimRevision).toBe(3);
    expect(sync.getLocalAimRevision()).toBe(3);

    // Stale aim_updated broadcast for own slot (rev = 1) must be ignored
    sync.onAimUpdated({
      type: 'aim_updated',
      slotIndex: 0,
      facing: -1,
      aimAngleDeg: 18,
      weaponSlot: 1,
      aimRevision: 1,
    });

    const meAfterStale = sync.getReadView()!.combatants.find((c) => c.slotIndex === 0)!;
    expect(meAfterStale.aimRevision).toBe(3);
    expect(meAfterStale.aimAngleDeg).toBe(74);
    expect(meAfterStale.selectedWeapon).toBe(2);
    expect(sync.getLocalAimRevision()).toBe(3);
    expect(sync.getPendingLocalAim()?.aimRevision).toBe(3);

    // Authoritative aim_updated matching rev = 3 acknowledges and clears pendingLocalAim
    sync.onAimUpdated({
      type: 'aim_updated',
      slotIndex: 0,
      facing: meAfterStale.facing,
      aimAngleDeg: 74,
      weaponSlot: 2,
      aimRevision: 3,
    });
    expect(sync.getPendingLocalAim()).toBeNull();
    expect(sync.getLocalAimRevision()).toBe(3);

    // Remote slot aim_updated applies without disturbing local slot revision
    sync.onAimUpdated({
      type: 'aim_updated',
      slotIndex: 1,
      facing: 1,
      aimAngleDeg: 55,
      weaponSlot: 2,
      aimRevision: 1,
    });
    const remoteTank = sync.getReadView()!.combatants.find((c) => c.slotIndex === 1)!;
    expect(remoteTank.aimAngleDeg).toBe(55);
    expect(remoteTank.selectedWeapon).toBe(2);
    expect(sync.getLocalAimRevision()).toBe(3);

    // Ensure helper resolveAuthoritativeTurn works cleanly as sanity check
    const resolved = resolveAuthoritativeTurn(serverEngine);
    expect(resolved.turnNumber).toBe(1);
  });

  it('Case D: supports RoomSession.handleMoveVertical and emits onTurnLaunched + single TraitActivated on crocodile BITE', () => {
    const clock = new VirtualClock();
    const sent: Array<{ type: string; [key: string]: unknown }> = [];
    const session = new RoomSession({
      seed: 9091,
      mapId: 'sky_citadel',
      teamMode: 'ffa',
      clock,
      combatants: [
        { slotIndex: 0, id: 'p0', name: 'Eagle', kind: 'human', aiDifficulty: 'normal', tankId: 'eagle', team: 0, color: '' },
        { slotIndex: 1, id: 'p1', name: 'Turtle', kind: 'human', aiDifficulty: 'normal', tankId: 'turtle', team: 1, color: '' },
      ],
      broadcasts: {
        broadcast: (msg) => sent.push(msg as { type: string; [key: string]: unknown }),
        buildRoomState: () => makeBattleRoomState(session.getSnapshot()),
      },
    });
    session.start();

    const activeSlot = session.getReadView().activeSlotIndex!;
    const activeTank = session.getReadView().combatants.find((c) => c.slotIndex === activeSlot)!;
    // Only eagle can fly vertically; ensure active slot is eagle or test guard rejects non-eagle / invalid dir
    if (activeTank.tankId === 'eagle') {
      expect(session.handleTrait(activeSlot).ok).toBe(true);
      const yBefore = session.getReadView().combatants.find((c) => c.slotIndex === activeSlot)!.y;
      expect(session.handleMoveVertical(activeSlot, -1, 0.05)).toBe(true);
      const yUp = session.getReadView().combatants.find((c) => c.slotIndex === activeSlot)!.y;
      expect(yUp).toBeLessThan(yBefore);
      expect(session.handleMoveVertical(activeSlot, 1, 0.05)).toBe(true);
      const yDown = session.getReadView().combatants.find((c) => c.slotIndex === activeSlot)!.y;
      expect(yDown).toBeGreaterThan(yUp);
      // Validation guards
      expect(session.handleMoveVertical(activeSlot, 0 as unknown as -1, 0.05)).toBe(false);
      expect(session.handleMoveVertical(activeSlot, -1, 0)).toBe(false);
      expect(session.handleMoveVertical(activeSlot === 0 ? 1 : 0, -1, 0.05)).toBe(false);
    } else {
      expect(session.handleMoveVertical(activeSlot, -1, 0.05)).toBe(false);
    }
    session.destroy();

    // TurnDirector.executeTrait for crocodile BITE (consumesShot: true) calls onTurnLaunched with activeEffects and fires TraitActivated once
    const flatReg = new MapRegistry();
    flatReg.register({
      definition: {
        id: 'sky_citadel',
        name: 'Flat Online Test',
        subtitle: '',
        width: 1200,
        height: 800,
        cellSize: 2,
        skyTop: '#000',
        skyBottom: '#111',
        groundFillTop: '#222',
        groundFillMid: '#333',
        groundFillBottom: '#444',
        crustColor: '#555',
        crustHighlight: '#666',
        charredColor: '#777',
        waterColor: '#0284c7',
        waterLevelY: 700,
        bgAsset: '',
      },
      generate(cells, cols, rows, cs) {
        for (let cy = 0; cy < rows; cy++) {
          if (cy * cs >= 500) {
            for (let cx = 0; cx < cols; cx++) cells[cy * cols + cx] = 1;
          }
        }
      },
    });
    const base = new MatchEngine({
      seed: 9092,
      mapId: 'sky_citadel',
      teamMode: 'ffa',
      mapRegistry: flatReg,
      combatants: [
        { slotIndex: 0, id: 'p0', name: 'Croc', kind: 'human', aiDifficulty: 'normal', tankId: 'crocodile', team: 0, color: '' },
        { slotIndex: 1, id: 'p1', name: 'Turtle', kind: 'human', aiDifficulty: 'normal', tankId: 'turtle', team: 1, color: '' },
      ],
    });
    const snap = base.toSnapshot();
    const engine = MatchEngine.fromSnapshot(
      {
        ...snap,
        activeSlotIndex: 0,
        combatants: [
          { ...snap.combatants[0]!, x: 500, y: 500, facing: 1, delay: 0 },
          { ...snap.combatants[1]!, x: 545, y: 500, facing: -1, delay: 100 },
        ],
      },
      tankRegistry,
      flatReg,
    );

    const launches: TurnLaunchPayload[] = [];
    const traits: Array<Extract<DomainEvent, { kind: 'TraitActivated' }>> = [];
    const dir = new TurnDirector({
      engine,
      clock: new VirtualClock(),
      callbacks: {
        onTurnLaunched: (launch) => launches.push(launch),
        onTraitExecuted: (ev) => traits.push(ev),
      },
    });
    dir.start();

    const biteRes = dir.executeTrait({ slotIndex: 0 });
    expect(biteRes.ok).toBe(true);
    expect(biteRes.consumesShot).toBe(true);
    expect(traits).toHaveLength(1);
    expect(launches).toHaveLength(1);
    expect(launches[0]!.activeEffects).toHaveLength(1);
    expect(launches[0]!.activeEffects![0]!.kind).toBe('crocodile_grab');

    dir.stop();
  });
});
