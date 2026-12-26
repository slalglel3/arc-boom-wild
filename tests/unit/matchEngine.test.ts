import { describe, expect, it } from 'vitest';
import { AiTacticalPlanner } from '../../src/engine/ai/AiTacticalPlanner.js';
import type { DomainEvent } from '../../src/engine/core/DomainEvents.js';
import { MatchEngine } from '../../src/engine/core/MatchEngine.js';
import { SIM_DT } from '../../src/engine/core/PhysicsConstants.js';
import type { SeededRng } from '../../src/engine/core/SeededRng.js';
import type { CombatantConfig } from '../../src/engine/entities/Tank.js';
import type { IMapGenerator, MapDefinition, MapId } from '../../src/engine/terrain/MapGenerator.js';
import { MapRegistry } from '../../src/engine/terrain/MapRegistry.js';
import type { IShotModifier, LaunchTransformContext } from '../../src/engine/weapons/ShotModifier.js';
import type { TankId } from '../../src/engine/weapons/WeaponBehavior.js';
import { tankRegistry } from '../../src/registry/TankRegistry.js';

function createCustomMapRegistry(
  width: number,
  height: number,
  fillFn: (cells: Uint8Array, cols: number, rows: number, cellSize: number) => void,
  id: MapId = 'sky_citadel',
): MapRegistry {
  const def: MapDefinition = {
    id,
    name: 'Engine Test Map',
    subtitle: 'Synthetic terrain',
    width,
    height,
    cellSize: 2,
    skyTop: '#000',
    skyBottom: '#111',
    groundFillTop: '#222',
    groundFillMid: '#333',
    groundFillBottom: '#444',
    crustColor: '#555',
    crustHighlight: '#666',
    charredColor: '#777',
    waterColor: '#888',
    bgAsset: '',
  };
  const gen: IMapGenerator = {
    definition: def,
    generate(cells: Uint8Array, cols: number, rows: number, cellSize: number, _rng: SeededRng): void {
      fillFn(cells, cols, rows, cellSize);
    },
  };
  const reg = new MapRegistry();
  reg.register(gen);
  return reg;
}

function make8Combatants(kind: 'human' | 'ai' = 'human'): CombatantConfig[] {
  const tankIds: readonly TankId[] = [
    'crocodile',
    'turtle',
    'rhinoceros',
    'eagle',
    'lion',
    'chameleon',
    'mole',
    'leopard',
  ];
  return tankIds.map((tankId, i) => ({
    slotIndex: i,
    id: `c${i}`,
    name: `Bot ${i}`,
    kind,
    aiDifficulty: 'hard',
    tankId,
    team: i % 2,
    color: '',
  }));
}

describe('MatchEngine', () => {
  it('manages 8-combatant teams2 battle and delay turn queue advancement', () => {
    const engine = new MatchEngine({
      seed: 202601,
      mapId: 'volcano',
      teamMode: 'teams2',
      combatants: make8Combatants('human'),
    });

    const view = engine.getReadView();
    expect(view.combatants.length).toBe(8);
    expect(view.phase).toBe('aiming');
    expect(view.turnNumber).toBe(1);

    const preview = engine.getTurnOrderPreview(8);
    expect(preview.length).toBe(8);
    for (let i = 1; i < preview.length; i++) {
      const prev = preview[i - 1]!;
      const cur = preview[i]!;
      expect(
        prev.delay < cur.delay || (prev.delay === cur.delay && prev.slotIndex <= cur.slotIndex),
      ).toBe(true);
    }

    const firstSlot = engine.getActiveSlotIndex()!;
    expect(engine.getActiveTankView()!.delay).toBe(0);

    const resolution = engine.passAndResolveSync({ slotIndex: firstSlot });
    expect(resolution).not.toBeNull();
    expect(engine.getTurnNumber()).toBe(2);

    const afterView = engine.getReadView();
    const prevActiveAfter = afterView.combatants[firstSlot]!;
    const nextActive = engine.getActiveTankView()!;
    expect(nextActive.delay).toBe(0);
    expect(prevActiveAfter.delay).toBeGreaterThan(0);
    expect(nextActive.slotIndex).not.toBe(firstSlot);
  });

  it('guarantees strict determinism across two engines with the same seed and inputs', () => {
    const opts = {
      seed: 555777,
      mapId: 'sunset_canyon' as const,
      teamMode: 'teams2' as const,
      combatants: make8Combatants('human'),
    };
    const engA = new MatchEngine(opts);
    const engB = new MatchEngine(opts);

    for (let turn = 0; turn < 3; turn++) {
      const activeA = engA.getActiveSlotIndex()!;
      const activeB = engB.getActiveSlotIndex()!;
      expect(activeA).toBe(activeB);

      engA.moveTank({ slotIndex: activeA, dir: 1, dtSec: 0.05 });
      engB.moveTank({ slotIndex: activeB, dir: 1, dtSec: 0.05 });

      const resA = engA.fireAndResolveSync({
        slotIndex: activeA,
        weaponSlot: (turn % 2 === 0 ? 1 : 2) as 1 | 2,
        power: 55 + turn * 8,
        angleDeg: 40 + turn * 5,
        facing: 1,
      });
      const resB = engB.fireAndResolveSync({
        slotIndex: activeB,
        weaponSlot: (turn % 2 === 0 ? 1 : 2) as 1 | 2,
        power: 55 + turn * 8,
        angleDeg: 40 + turn * 5,
        facing: 1,
      });

      expect(resA).toEqual(resB);
    }

    expect(engA.toSnapshot()).toEqual(engB.toSnapshot());
  });

  it('preserves deterministic behavior across toSnapshot() and MatchEngine.fromSnapshot()', () => {
    const engA = new MatchEngine({
      seed: 888999,
      mapId: 'sky_citadel',
      teamMode: 'teams2',
      combatants: make8Combatants('human'),
    });

    for (let i = 0; i < 2; i++) {
      const slot = engA.getActiveSlotIndex()!;
      engA.fireAndResolveSync({
        slotIndex: slot,
        weaponSlot: 2,
        power: 62,
        angleDeg: 48,
        facing: 1,
      });
    }

    const snap = engA.toSnapshot();
    const engB = MatchEngine.fromSnapshot(snap);
    expect(engB.toSnapshot()).toEqual(snap);

    for (let i = 0; i < 2; i++) {
      const slotA = engA.getActiveSlotIndex()!;
      const slotB = engB.getActiveSlotIndex()!;
      expect(slotA).toBe(slotB);

      const resA = engA.fireAndResolveSync({
        slotIndex: slotA,
        weaponSlot: 1,
        power: 70,
        angleDeg: 35,
        facing: -1,
      });
      const resB = engB.fireAndResolveSync({
        slotIndex: slotB,
        weaponSlot: 1,
        power: 70,
        angleDeg: 35,
        facing: -1,
      });
      expect(resA).toEqual(resB);
    }

    expect(engA.toSnapshot()).toEqual(engB.toSnapshot());
  });

  it('emits wave-grouped MuzzleFired events cleanly for Stinger salvo, mock x2 modifier, and Cyclone burst', () => {
    const flatReg = createCustomMapRegistry(2200, 1100, (cells, cols, rows, cs) => {
      for (let cy = 0; cy < rows; cy++) {
        if (cy * cs >= 700) {
          for (let cx = 0; cx < cols; cx++) cells[cy * cols + cx] = 1;
        }
      }
    });

    const doubleBurstMod: IShotModifier = {
      id: 'mock_x2',
      transformLaunch(ctx: LaunchTransformContext): LaunchTransformContext {
        return { ...ctx, bursts: ctx.bursts * 2 };
      },
    };

    const runAndCollectMuzzleEvents = (
      tankId: TankId,
      weaponSlot: 1 | 2,
      modifiers?: readonly IShotModifier[],
    ) => {
      const engine = new MatchEngine({
        seed: 10,
        mapId: 'sky_citadel',
        teamMode: 'ffa',
        mapRegistry: flatReg,
        combatants: [
          {
            slotIndex: 0,
            id: 's0',
            name: 'Shooter',
            kind: 'human',
            aiDifficulty: 'normal',
            tankId,
            team: 0,
            color: '',
          },
          {
            slotIndex: 1,
            id: 's1',
            name: 'Target',
            kind: 'human',
            aiDifficulty: 'normal',
            tankId: 'turtle',
            team: 1,
            color: '',
          },
        ],
      });

      const events: DomainEvent[] = [];
      engine.subscribe((ev) => events.push(ev));

      const slot = engine.getActiveSlotIndex()!;
      expect(slot).toBe(0);
      engine.beginFire({
        slotIndex: 0,
        weaponSlot,
        power: 55,
        angleDeg: 45,
        facing: 1,
        modifiers,
      });

      for (let i = 0; i < 900 && engine.getPhase() === 'resolving'; i++) {
        engine.stepSimulation(SIM_DT);
      }

      return events.filter(
        (ev): ev is Extract<DomainEvent, { kind: 'MuzzleFired' }> => ev.kind === 'MuzzleFired',
      );
    };

    // 1. Stinger 4-shell simultaneous salvo -> exactly 1 MuzzleFired with 4 projectileIds on wave 0
    const stingerBase = runAndCollectMuzzleEvents('wolf', 1);
    expect(stingerBase.length).toBe(1);
    expect(stingerBase[0]!.waveIndex).toBe(0);
    expect(stingerBase[0]!.projectileIds.length).toBe(4);

    // 2. Stinger + mock x2 IShotModifier -> wave 0 (4 shells) & wave 1 (4 shells), exactly 1 MuzzleFired per wave
    const stingerDouble = runAndCollectMuzzleEvents('wolf', 1, [doubleBurstMod]);
    expect(stingerDouble.length).toBe(2);
    expect(stingerDouble[0]!.waveIndex).toBe(0);
    expect(stingerDouble[0]!.projectileIds.length).toBe(4);
    expect(stingerDouble[1]!.waveIndex).toBe(1);
    expect(stingerDouble[1]!.projectileIds.length).toBe(4);

    // 3. Cyclone 5-shell sequential burst -> 5 MuzzleFired events (waveIndex 0..4)
    const cycloneBurst = runAndCollectMuzzleEvents('leopard', 2);
    expect(cycloneBurst.length).toBe(5);
    expect(cycloneBurst.map((e) => e.waveIndex)).toEqual([0, 1, 2, 3, 4]);
    expect(cycloneBurst.every((e) => e.projectileIds.length === 1)).toBe(true);
  });

  it('enforces deferred impact semantics: HP, craters, and gameover occur only on collision and settling', () => {
    const flatReg = createCustomMapRegistry(1600, 800, (cells, cols, rows, cs) => {
      for (let cy = 0; cy < rows; cy++) {
        if (cy * cs >= 500) {
          for (let cx = 0; cx < cols; cx++) cells[cy * cols + cx] = 1;
        }
      }
    });

    const baseEngine = new MatchEngine({
      seed: 42,
      mapId: 'sky_citadel',
      teamMode: 'ffa',
      mapRegistry: flatReg,
      combatants: [
        {
          slotIndex: 0,
          id: 'p0',
          name: 'Attacker',
          kind: 'human',
          aiDifficulty: 'normal',
          tankId: 'rhinoceros',
          team: 0,
          color: '',
        },
        {
          slotIndex: 1,
          id: 'p1',
          name: 'Defender',
          kind: 'human',
          aiDifficulty: 'normal',
          tankId: 'turtle',
          team: 1,
          color: '',
        },
      ],
    });

    // Place tanks close with defender at low HP (60) so direct shot is lethal
    const snap = baseEngine.toSnapshot();
    const rigged = MatchEngine.fromSnapshot(
      {
        ...snap,
        wind: 0,
        activeSlotIndex: 0,
        combatants: [
          { ...snap.combatants[0]!, x: 400, y: 500, facing: 1, delay: 0 },
          { ...snap.combatants[1]!, x: 560, y: 500, facing: -1, hp: 60, delay: 100 },
        ],
      },
      tankRegistry,
      flatReg,
    );

    const events: DomainEvent[] = [];
    rigged.subscribe((ev) => events.push(ev));

    // Fire shot directly into enemy tank at x=560
    const launch = rigged.beginFire({
      slotIndex: 0,
      weaponSlot: 1,
      power: 15,
      angleDeg: 35,
      facing: 1,
    });
    expect(launch).not.toBeNull();

    // Immediately at fire time: NO craters, NO damage, NO gameover
    expect(rigged.getPhase()).toBe('resolving');
    expect(rigged.getTerrain().getCraters().length).toBe(0);
    expect(rigged.getReadView().combatants[1]!.hp).toBe(60);
    expect(rigged.getReadView().combatants[1]!.alive).toBe(true);
    expect(events.some((e) => e.kind === 'ProjectileImpacted' || e.kind === 'MatchEnded')).toBe(false);

    // Step until ProjectileImpacted occurs
    let impactObserved = false;
    for (let i = 0; i < 300; i++) {
      const res = rigged.stepSimulation(SIM_DT);
      if (res.events.some((e) => e.kind === 'ProjectileImpacted')) {
        impactObserved = true;
        break;
      }
    }
    expect(impactObserved).toBe(true);
    // At impact: damage & crater applied, yet phase stays 'resolving' during post-impact hold!
    expect(rigged.getReadView().combatants[1]!.alive).toBe(false);
    expect(rigged.getTerrain().getCraters().length).toBeGreaterThan(0);
    expect(rigged.getPhase()).toBe('resolving');
    expect(events.some((e) => e.kind === 'MatchEnded')).toBe(false);

    // Finish post-impact hold -> MatchEnded & gameover
    for (let i = 0; i < 300 && rigged.getPhase() === 'resolving'; i++) {
      rigged.stepSimulation(SIM_DT);
    }
    expect(rigged.getPhase()).toBe('gameover');
    expect(events.some((e) => e.kind === 'MatchEnded')).toBe(true);
  });

  it('applies only the strongest overlapping HazardZone tick per turn (non-stacking)', () => {
    const flatReg = createCustomMapRegistry(1400, 800, (cells, cols, rows, cs) => {
      for (let cy = 0; cy < rows; cy++) {
        if (cy * cs >= 500) {
          for (let cx = 0; cx < cols; cx++) cells[cy * cols + cx] = 1;
        }
      }
    });

    const base = new MatchEngine({
      seed: 12,
      mapId: 'sky_citadel',
      teamMode: 'ffa',
      mapRegistry: flatReg,
      combatants: [
        {
          slotIndex: 0,
          id: 'h0',
          name: 'P0',
          kind: 'human',
          aiDifficulty: 'normal',
          tankId: 'turtle',
          team: 0,
          color: '',
        },
        {
          slotIndex: 1,
          id: 'h1',
          name: 'P1',
          kind: 'human',
          aiDifficulty: 'normal',
          tankId: 'turtle',
          team: 1,
          color: '',
        },
      ],
    });

    const snap = base.toSnapshot();
    const target = snap.combatants[1]!;
    const rigged = MatchEngine.fromSnapshot(
      {
        ...snap,
        activeSlotIndex: 0,
        combatants: [
          { ...snap.combatants[0]!, x: 250, y: 500, delay: 0 },
          { ...target, x: 900, y: 500, hp: 1000, delay: 100 },
        ],
        hazards: [
          {
            id: 'acid_1',
            x: 900,
            y: 485,
            radius: 50,
            damagePerTurn: 55,
            turnsRemaining: 3,
            ownerSlotIndex: 0,
            color: '#22c55e',
          },
          {
            id: 'napalm_1',
            x: 900,
            y: 485,
            radius: 55,
            damagePerTurn: 85,
            turnsRemaining: 3,
            ownerSlotIndex: 0,
            color: '#f97316',
          },
        ],
      },
      tankRegistry,
      flatReg,
    );

    const hazardEvents: Array<Extract<DomainEvent, { kind: 'HazardTicked' }>> = [];
    rigged.subscribe((ev) => {
      if (ev.kind === 'HazardTicked') hazardEvents.push(ev);
    });

    rigged.passAndResolveSync({ slotIndex: 0 });
    expect(hazardEvents.length).toBe(1);
    expect(hazardEvents[0]!.ticks).toEqual([{ slotIndex: 1, damage: 85, killed: false }]);
    expect(rigged.getReadView().combatants[1]!.hp).toBe(915);
  });

  it('allows out-of-turn Pre-Aim via updateAim() while rejecting out-of-turn moveTank()', () => {
    const engine = new MatchEngine({
      seed: 333,
      mapId: 'sky_citadel',
      teamMode: 'ffa',
      combatants: make8Combatants('human').slice(0, 3),
    });

    const active = engine.getActiveSlotIndex()!;
    const waiting = (active + 1) % 3;
    const beforeWaitingX = engine.getReadView().combatants[waiting]!.x;

    // Out-of-turn Pre-Aim succeeds
    const aimed = engine.updateAim({
      slotIndex: waiting,
      facing: -1,
      aimAngleDeg: 67,
      weaponSlot: 2,
      aimRevision: 4,
    });
    expect(aimed).toBe(true);
    const waitingView = engine.getReadView().combatants[waiting]!;
    expect(waitingView.aimAngleDeg).toBe(67);
    expect(waitingView.facing).toBe(-1);
    expect(waitingView.selectedWeapon).toBe(2);
    expect(waitingView.aimRevision).toBe(4);

    // Out-of-turn moveTank rejected
    expect(engine.moveTank({ slotIndex: waiting, dir: 1, dtSec: 0.05 })).toBe(false);
    expect(engine.getReadView().combatants[waiting]!.x).toBe(beforeWaitingX);
  });

  it('advances turn cleanly without deadlock when active tank walks off a cliff into bungee in 3+ player match', () => {
    const cliffReg = createCustomMapRegistry(1200, 500, (cells, cols, rows, cs) => {
      for (let cy = 0; cy < rows; cy++) {
        const wy = cy * cs;
        for (let cx = 0; cx < cols; cx++) {
          const wx = cx * cs;
          // Solid platform from x=160..760 at y=280..380; void beyond x > 760
          if (wx >= 160 && wx <= 760 && wy >= 280 && wy < 380) {
            cells[cy * cols + cx] = 1;
          }
        }
      }
    });

    const base = new MatchEngine({
      seed: 77,
      mapId: 'sky_citadel',
      teamMode: 'ffa',
      mapRegistry: cliffReg,
      combatants: make8Combatants('human').slice(0, 3),
    });

    const snap = base.toSnapshot();
    const engine = MatchEngine.fromSnapshot(
      {
        ...snap,
        activeSlotIndex: 0,
        combatants: [
          { ...snap.combatants[0]!, x: 754, y: 280, facing: 1, delay: 0, fuel: 100 },
          { ...snap.combatants[1]!, x: 300, y: 280, delay: 100 },
          { ...snap.combatants[2]!, x: 500, y: 280, delay: 120 },
        ],
      },
      tankRegistry,
      cliffReg,
    );

    const events: DomainEvent[] = [];
    engine.subscribe((ev) => events.push(ev));

    for (let i = 0; i < 10 && engine.getReadView().combatants[0]!.alive; i++) {
      engine.moveTank({ slotIndex: 0, dir: 1, dtSec: 0.05 });
    }
    for (let i = 0; i < 160 && engine.getReadView().combatants[0]!.alive; i++) {
      engine.stepAmbient(0.02);
    }

    expect(engine.getReadView().combatants[0]!.alive).toBe(false);
    expect(engine.getReadView().combatants[0]!.deathReason).toBe('bungee');
    expect(events.some((e) => e.kind === 'TankFell' && e.slotIndex === 0)).toBe(true);

    // Match continues cleanly on Turn 2 with slot 1 active
    expect(engine.getPhase()).toBe('aiming');
    expect(engine.getTurnNumber()).toBe(2);
    expect(engine.getActiveSlotIndex()).toBe(1);
  });

  it('runs a full 8-AI team battle cleanly to gameover with zero deadlocks', () => {
    const engine = new MatchEngine({
      seed: 909090,
      mapId: 'sunset_canyon',
      teamMode: 'teams2',
      combatants: make8Combatants('ai'),
    });

    const planner = new AiTacticalPlanner();
    let safetyTurns = 0;

    while (engine.getPhase() !== 'gameover' && safetyTurns < 120) {
      const slot = engine.getActiveSlotIndex();
      expect(slot).not.toBeNull();
      const activeSlot = slot!;

      const movePlan = planner.planMovement(engine.getReadView(), activeSlot);
      if (movePlan.moveDir !== 0) {
        for (let s = 0; s < movePlan.moveSteps && engine.getPhase() === 'aiming'; s++) {
          if (!engine.moveTank({ slotIndex: activeSlot, dir: movePlan.moveDir, dtSec: 0.055 })) {
            break;
          }
        }
      }

      if (engine.getPhase() === 'aiming' && engine.getActiveSlotIndex() === activeSlot) {
        const shot = planner.planShot(engine.getReadView(), activeSlot);
        const res = engine.fireAndResolveSync({
          slotIndex: activeSlot,
          weaponSlot: shot.weaponSlot,
          power: shot.power,
          angleDeg: shot.angleDeg,
          facing: shot.facing,
        });
        expect(res).not.toBeNull();
      }

      safetyTurns++;
    }

    expect(engine.getPhase()).toBe('gameover');
    const winner = engine.getWinner();
    expect(winner.label).not.toBeNull();
  }, 15000);
});
