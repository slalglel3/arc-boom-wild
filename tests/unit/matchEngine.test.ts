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

  it('keeps ProjectileImpacted/applyImpact damage & killed strictly aligned with turtle defenseMode', () => {
    const flatReg = createCustomMapRegistry(1200, 800, (cells, cols, rows, cs) => {
      for (let cy = 0; cy < rows; cy++) {
        if (cy * cs >= 500) {
          for (let cx = 0; cx < cols; cx++) cells[cy * cols + cx] = 1;
        }
      }
    });
    const base = new MatchEngine({
      seed: 701,
      mapId: 'sky_citadel',
      teamMode: 'ffa',
      mapRegistry: flatReg,
      combatants: [
        { slotIndex: 0, id: 'p0', name: 'P0', kind: 'human', aiDifficulty: 'normal', tankId: 'lion', team: 0, color: '' },
        { slotIndex: 1, id: 'p1', name: 'P1', kind: 'human', aiDifficulty: 'normal', tankId: 'turtle', team: 1, color: '' },
      ],
    });
    const snap = base.toSnapshot();
    const engine = MatchEngine.fromSnapshot(
      {
        ...snap,
        activeSlotIndex: 0,
        combatants: [
          { ...snap.combatants[0]!, x: 250, y: 500, delay: 0 },
          { ...snap.combatants[1]!, x: 900, y: 500, hp: 200, defenseMode: true, delay: 100 },
        ],
      },
      tankRegistry,
      flatReg,
    );

    const events: DomainEvent[] = [];
    const priv = engine as unknown as {
      applyImpact(
        ownerSlotIndex: number,
        intent: {
          projectileId: string;
          x: number;
          y: number;
          outOfBounds: boolean;
          craters: [];
          damageIntents: Array<{
            targetSlotIndex: number;
            rawDamage: number;
            knockbackX: number;
            knockbackY: number;
            cause: 'projectile';
          }>;
        },
        stepEvents?: DomainEvent[],
      ): { damageEvents: Array<{ targetSlotIndex: number; damage: number; killed: boolean }> };
    };

    const hpBefore = engine.getReadView().combatants[1]!.hp;
    const outcome = priv.applyImpact(
      0,
      {
        projectileId: 'def_check_1',
        x: 900,
        y: 490,
        outOfBounds: false,
        craters: [],
        damageIntents: [
          { targetSlotIndex: 1, rawDamage: 300, knockbackX: 0, knockbackY: 0, cause: 'projectile' },
        ],
      },
      events,
    );

    const afterTurtle = engine.getReadView().combatants[1]!;
    expect(outcome.damageEvents).toHaveLength(1);
    expect(outcome.damageEvents[0]!.damage).toBe(120); // 300 * 0.4
    expect(outcome.damageEvents[0]!.damage).toBe(hpBefore - afterTurtle.hp);
    expect(outcome.damageEvents[0]!.killed).toBe(false);
    expect(afterTurtle.alive).toBe(true);
    expect(afterTurtle.hp).toBe(80);
  });

  it('drops airborne eagle on wolf pup detonation and shields burrowed/submerged/airborne units from ground hazards', () => {
    const waterReg = new MapRegistry();
    waterReg.register({
      definition: {
        id: 'sky_citadel',
        name: 'Hazard & Pup Test',
        subtitle: '',
        width: 1600,
        height: 900,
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
        waterLevelY: 650,
        bgAsset: '',
      },
      generate(cells, cols, rows, cs) {
        for (let cy = 0; cy < rows; cy++) {
          const wy = cy * cs;
          for (let cx = 0; cx < cols; cx++) {
            const wx = cx * cs;
            if (wy >= 500 && wx < 1100) {
              cells[cy * cols + cx] = 1;
            }
          }
        }
      },
    });

    const base = new MatchEngine({
      seed: 702,
      mapId: 'sky_citadel',
      teamMode: 'ffa',
      mapRegistry: waterReg,
      combatants: [
        { slotIndex: 0, id: 'p0', name: 'Wolf', kind: 'human', aiDifficulty: 'normal', tankId: 'wolf', team: 0, color: '' },
        { slotIndex: 1, id: 'p1', name: 'EaglePup', kind: 'human', aiDifficulty: 'normal', tankId: 'eagle', team: 1, color: '' },
        { slotIndex: 2, id: 'p2', name: 'MoleHazard', kind: 'human', aiDifficulty: 'normal', tankId: 'mole', team: 2, color: '' },
        { slotIndex: 3, id: 'p3', name: 'SharkHazard', kind: 'human', aiDifficulty: 'normal', tankId: 'shark', team: 3, color: '' },
        { slotIndex: 4, id: 'p4', name: 'EagleHazard', kind: 'human', aiDifficulty: 'normal', tankId: 'eagle', team: 4, color: '' },
      ],
    });

    const snap = base.toSnapshot();
    const engine = MatchEngine.fromSnapshot(
      {
        ...snap,
        activeSlotIndex: 0,
        combatants: [
          { ...snap.combatants[0]!, x: 200, y: 500, delay: 0, hp: 1000 },
          { ...snap.combatants[1]!, x: 600, y: 492, delay: 120, hp: 1000, airborne: true },
          { ...snap.combatants[2]!, x: 900, y: 520, delay: 140, hp: 1000, burrowed: true },
          { ...snap.combatants[3]!, x: 1300, y: 680, delay: 160, hp: 1000, submerged: true },
          { ...snap.combatants[4]!, x: 940, y: 440, delay: 180, hp: 1000, airborne: true },
        ],
        hazards: [
          {
            id: 'hz_big',
            x: 920,
            y: 490,
            radius: 140,
            damagePerTurn: 90,
            turnsRemaining: 3,
            ownerSlotIndex: 0,
            color: '#22c55e',
          },
          {
            id: 'hz_water',
            x: 1300,
            y: 680,
            radius: 140,
            damagePerTurn: 90,
            turnsRemaining: 3,
            ownerSlotIndex: 0,
            color: '#22c55e',
          },
        ],
        summons: [
          {
            id: 'pup_0_1',
            ownerSlotIndex: 0,
            team: 0,
            x: 582,
            y: 500,
            facing: 1,
            turnsRemaining: 4,
          },
        ],
      },
      tankRegistry,
      waterReg,
    );

    const events: DomainEvent[] = [];
    engine.subscribe((ev) => events.push(ev));

    // Pass wolf's turn (ticks hazards — burrowed/submerged/airborne stay immune), then pass eagle's turn so wolf's turn starts & ticks pup
    engine.passAndResolveSync({ slotIndex: 0 });
    const afterHazard = engine.getReadView();
    expect(afterHazard.combatants[2]!.hp).toBe(1000); // burrowed mole immune
    expect(afterHazard.combatants[3]!.hp).toBe(1000); // submerged shark immune
    expect(afterHazard.combatants[4]!.hp).toBe(1000); // airborne eagle immune

    // Invoke tickWolfPups for owner slot 0 (as selectNextActiveCombatant does on wolf's next turn)
    const privPup = engine as unknown as {
      tickWolfPups(ownerSlotIndex: number, stepEvents?: DomainEvent[]): void;
    };
    privPup.tickWolfPups(0, events);

    const afterPup = engine.getReadView();
    const eagleAfter = afterPup.combatants[1]!;
    expect(eagleAfter.hp).toBeLessThan(1000);
    expect(eagleAfter.airborne).toBe(false);
    expect(events.some((e) => e.kind === 'WolfPupExploded')).toBe(true);
  });

  it('emits TraitActivated exactly once per active trait execution', () => {
    const flatReg = createCustomMapRegistry(1200, 800, (cells, cols, rows, cs) => {
      for (let cy = 0; cy < rows; cy++) {
        if (cy * cs >= 500) {
          for (let cx = 0; cx < cols; cx++) cells[cy * cols + cx] = 1;
        }
      }
    });

    for (const tankId of ['turtle', 'eagle', 'mole'] as const) {
      const base = new MatchEngine({
        seed: 703,
        mapId: 'sky_citadel',
        teamMode: 'ffa',
        mapRegistry: flatReg,
        combatants: [
          { slotIndex: 0, id: 'p0', name: 'P0', kind: 'human', aiDifficulty: 'normal', tankId, team: 0, color: '' },
          { slotIndex: 1, id: 'p1', name: 'P1', kind: 'human', aiDifficulty: 'normal', tankId: 'lion', team: 1, color: '' },
        ],
      });
      const snap = base.toSnapshot();
      const engine = MatchEngine.fromSnapshot(
        {
          ...snap,
          activeSlotIndex: 0,
          combatants: [
            { ...snap.combatants[0]!, x: 400, y: 500, delay: 0 },
            { ...snap.combatants[1]!, x: 800, y: 500, delay: 100 },
          ],
        },
        tankRegistry,
        flatReg,
      );

      let traitEvents = 0;
      engine.subscribe((ev) => {
        if (ev.kind === 'TraitActivated') traitEvents += 1;
      });
      const res = engine.executeTrait({ slotIndex: 0 });
      expect(res.ok).toBe(true);
      expect(traitEvents).toBe(1);
    }
  });

  it('handles Eagle LAND over water without softlock (emits TankFell and advances turn)', () => {
    const waterReg = new MapRegistry();
    waterReg.register({
      definition: {
        id: 'sky_citadel',
        name: 'Eagle Drown Test',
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
        waterLevelY: 500,
        bgAsset: '',
      },
      generate(cells, cols, rows, cs) {
        for (let cy = 0; cy < rows; cy++) {
          const wy = cy * cs;
          for (let cx = 0; cx < cols; cx++) {
            const wx = cx * cs;
            // Land islands only on far left and right; center is open water
            if (wy >= 460 && (wx < 300 || wx > 900)) {
              cells[cy * cols + cx] = 1;
            }
          }
        }
      },
    });

    const base = new MatchEngine({
      seed: 704,
      mapId: 'sky_citadel',
      teamMode: 'ffa',
      mapRegistry: waterReg,
      combatants: [
        { slotIndex: 0, id: 'p0', name: 'Eagle', kind: 'human', aiDifficulty: 'normal', tankId: 'eagle', team: 0, color: '' },
        { slotIndex: 1, id: 'p1', name: 'P1', kind: 'human', aiDifficulty: 'normal', tankId: 'turtle', team: 1, color: '' },
        { slotIndex: 2, id: 'p2', name: 'P2', kind: 'human', aiDifficulty: 'normal', tankId: 'lion', team: 2, color: '' },
      ],
    });
    const snap = base.toSnapshot();
    const engine = MatchEngine.fromSnapshot(
      {
        ...snap,
        activeSlotIndex: 0,
        combatants: [
          { ...snap.combatants[0]!, x: 600, y: 400, airborne: true, delay: 0 },
          { ...snap.combatants[1]!, x: 180, y: 460, delay: 80 },
          { ...snap.combatants[2]!, x: 1020, y: 460, delay: 120 },
        ],
      },
      tankRegistry,
      waterReg,
    );

    const events: DomainEvent[] = [];
    engine.subscribe((ev) => events.push(ev));

    const res = engine.executeTrait({ slotIndex: 0 });
    expect(res.ok).toBe(true);
    expect(engine.getReadView().combatants[0]!.alive).toBe(false);
    expect(events.some((e) => e.kind === 'TankFell' && e.slotIndex === 0)).toBe(true);
    expect(engine.getActiveSlotIndex()).not.toBe(0);
    expect(engine.getPhase()).toBe('aiming');
  });

  it('emits StatusTicked when burrowed mole dies from suffocation', () => {
    const flatReg = createCustomMapRegistry(1200, 800, (cells, cols, rows, cs) => {
      for (let cy = 0; cy < rows; cy++) {
        if (cy * cs >= 500) {
          for (let cx = 0; cx < cols; cx++) cells[cy * cols + cx] = 1;
        }
      }
    });
    const base = new MatchEngine({
      seed: 705,
      mapId: 'sky_citadel',
      teamMode: 'ffa',
      mapRegistry: flatReg,
      combatants: [
        { slotIndex: 0, id: 'p0', name: 'P0', kind: 'human', aiDifficulty: 'normal', tankId: 'turtle', team: 0, color: '' },
        { slotIndex: 1, id: 'p1', name: 'Mole', kind: 'human', aiDifficulty: 'normal', tankId: 'mole', team: 1, color: '' },
        { slotIndex: 2, id: 'p2', name: 'P2', kind: 'human', aiDifficulty: 'normal', tankId: 'lion', team: 2, color: '' },
      ],
    });
    const snap = base.toSnapshot();
    const engine = MatchEngine.fromSnapshot(
      {
        ...snap,
        activeSlotIndex: 0,
        combatants: [
          { ...snap.combatants[0]!, x: 250, y: 500, delay: 0 },
          { ...snap.combatants[1]!, x: 600, y: 520, burrowed: true, burrowTurns: 3, hp: 100, delay: 50 },
          { ...snap.combatants[2]!, x: 950, y: 500, delay: 120 },
        ],
      },
      tankRegistry,
      flatReg,
    );

    const statusEvents: Array<Extract<DomainEvent, { kind: 'StatusTicked' }>> = [];
    engine.subscribe((ev) => {
      if (ev.kind === 'StatusTicked') statusEvents.push(ev);
    });

    engine.passAndResolveSync({ slotIndex: 0 });
    expect(statusEvents.some((e) => e.slotIndex === 1 && e.status === 'suffocation' && e.killed)).toBe(true);
    const moleAfter = engine.getReadView().combatants[1]!;
    expect(moleAfter.alive).toBe(false);
    expect(moleAfter.burrowed).toBe(false);
    expect(engine.getActiveSlotIndex()).toBe(2);
  });

  it('round-trips activeEffects (crocodile_grab & leopard_jump) and avoids nextPupSeq ID collisions', () => {
    const flatReg = createCustomMapRegistry(1200, 800, (cells, cols, rows, cs) => {
      for (let cy = 0; cy < rows; cy++) {
        if (cy * cs >= 500) {
          for (let cx = 0; cx < cols; cx++) cells[cy * cols + cx] = 1;
        }
      }
    });
    const base = new MatchEngine({
      seed: 706,
      mapId: 'sky_citadel',
      teamMode: 'ffa',
      mapRegistry: flatReg,
      combatants: [
        { slotIndex: 0, id: 'p0', name: 'Croc', kind: 'human', aiDifficulty: 'normal', tankId: 'crocodile', team: 0, color: '' },
        { slotIndex: 1, id: 'p1', name: 'Victim', kind: 'human', aiDifficulty: 'normal', tankId: 'turtle', team: 1, color: '' },
      ],
    });

    const baseSnap = base.toSnapshot();
    const grabEngine = MatchEngine.fromSnapshot(
      {
        ...baseSnap,
        activeSlotIndex: 0,
        combatants: [
          { ...baseSnap.combatants[0]!, x: 500, y: 500, facing: 1, delay: 0 },
          { ...baseSnap.combatants[1]!, x: 545, y: 500, facing: -1, hp: 1000, delay: 100 },
        ],
      },
      tankRegistry,
      flatReg,
    );

    const biteRes = grabEngine.executeTrait({ slotIndex: 0 });
    expect(biteRes.ok).toBe(true);
    expect(biteRes.consumesShot).toBe(true);
    expect(grabEngine.getActiveEffects()).toHaveLength(1);
    expect(grabEngine.getActiveEffects()[0]!.kind).toBe('crocodile_grab');

    // Step partway through thrash, snapshot, restore, and finish cleanly
    for (let i = 0; i < 10; i++) {
      grabEngine.stepSimulation(SIM_DT);
    }
    const midSnap = grabEngine.toSnapshot();
    expect(midSnap.activeEffects?.length).toBe(1);
    const restoredGrab = MatchEngine.fromSnapshot(midSnap, tankRegistry, flatReg);
    expect(restoredGrab.getActiveEffects()).toHaveLength(1);

    for (let i = 0; i < 400 && restoredGrab.getPhase() === 'resolving'; i++) {
      restoredGrab.stepSimulation(SIM_DT);
    }
    expect(restoredGrab.getPhase()).toBe('aiming');
    expect(restoredGrab.getActiveEffects()).toHaveLength(0);
    expect(restoredGrab.getReadView().combatants[1]!.hp).toBeLessThan(1000);

    // Leopard jump round-trip
    const leoBase = new MatchEngine({
      seed: 707,
      mapId: 'sky_citadel',
      teamMode: 'ffa',
      mapRegistry: flatReg,
      combatants: [
        { slotIndex: 0, id: 'p0', name: 'Leopard', kind: 'human', aiDifficulty: 'normal', tankId: 'leopard', team: 0, color: '' },
        { slotIndex: 1, id: 'p1', name: 'P1', kind: 'human', aiDifficulty: 'normal', tankId: 'turtle', team: 1, color: '' },
      ],
    });
    const leoSnap = leoBase.toSnapshot();
    const leoEngine = MatchEngine.fromSnapshot(
      {
        ...leoSnap,
        activeSlotIndex: 0,
        combatants: [
          { ...leoSnap.combatants[0]!, x: 400, y: 500, facing: 1, delay: 0 },
          { ...leoSnap.combatants[1]!, x: 900, y: 500, facing: -1, delay: 100 },
        ],
      },
      tankRegistry,
      flatReg,
    );
    const jumpRes = leoEngine.executeTrait({ slotIndex: 0 });
    expect(jumpRes.ok).toBe(true);
    const midJumpSnap = leoEngine.toSnapshot();
    const jumpEffect = midJumpSnap.activeEffects?.find((e) => e.kind === 'leopard_jump');
    expect(jumpEffect).toBeDefined();
    const targetJumpX = jumpEffect!.toX;
    const restoredLeo = MatchEngine.fromSnapshot(midJumpSnap, tankRegistry, flatReg);
    for (let i = 0; i < 120 && restoredLeo.getActiveEffects().length > 0; i++) {
      restoredLeo.stepAmbient(SIM_DT);
    }
    expect(restoredLeo.getActiveEffects()).toHaveLength(0);
    expect(restoredLeo.getReadView().combatants[0]!.x).toBeCloseTo(targetJumpX, 0);
  });

  it('prevents nextPupSeq ID collisions when restoring a snapshot containing only pup_0_2', () => {
    const flatReg = createCustomMapRegistry(1200, 800, (cells, cols, rows, cs) => {
      for (let cy = 0; cy < rows; cy++) {
        if (cy * cs >= 500) {
          for (let cx = 0; cx < cols; cx++) cells[cy * cols + cx] = 1;
        }
      }
    });
    const base = new MatchEngine({
      seed: 708,
      mapId: 'sky_citadel',
      teamMode: 'ffa',
      mapRegistry: flatReg,
      combatants: [
        { slotIndex: 0, id: 'p0', name: 'Wolf', kind: 'human', aiDifficulty: 'normal', tankId: 'wolf', team: 0, color: '' },
        { slotIndex: 1, id: 'p1', name: 'Turtle', kind: 'human', aiDifficulty: 'normal', tankId: 'turtle', team: 1, color: '' },
      ],
    });
    const baseSnap = base.toSnapshot();
    const pupEngine = MatchEngine.fromSnapshot(
      {
        ...baseSnap,
        nextPupSeq: 1,
        summons: [
          { id: 'pup_0_2', ownerSlotIndex: 0, team: 0, x: 520, y: 500, facing: 1, turnsRemaining: 4 },
        ],
      },
      tankRegistry,
      flatReg,
    );
    const privPup = pupEngine as unknown as {
      tanks: Array<{ slotIndex: number }>;
      spawnWolfPup(owner: { slotIndex: number }): void;
    };
    privPup.spawnWolfPup(privPup.tanks[0]!);
    const pupIds = pupEngine.getReadView().summons.map((p) => p.id);
    expect(new Set(pupIds).size).toBe(pupIds.length);
    expect(pupIds).toContain('pup_0_2');
    expect(pupIds).toContain('pup_0_3');
  });
});
