import { describe, expect, it } from 'vitest';
import { AiTacticalPlanner } from '../../src/engine/ai/AiTacticalPlanner.js';
import type { AiMovePlan, AiShotPlan } from '../../src/engine/ai/AiTacticalPlanner.js';
import { AiTurnRunner } from '../../src/engine/ai/AiTurnRunner.js';
import { VirtualClock } from '../../src/engine/core/Clock.js';
import type { DomainEvent } from '../../src/engine/core/DomainEvents.js';
import { MatchEngine } from '../../src/engine/core/MatchEngine.js';
import type { ReadonlyMatchView, TurnLaunchPayload, TurnResolution } from '../../src/engine/core/MatchViews.js';
import { DEFAULT_TURN_SECONDS } from '../../src/engine/core/PhysicsConstants.js';
import type { SeededRng } from '../../src/engine/core/SeededRng.js';
import { TurnDirector } from '../../src/engine/core/TurnDirector.js';
import { HazardZone } from '../../src/engine/entities/HazardZone.js';
import type { IMapGenerator, MapDefinition, MapId } from '../../src/engine/terrain/MapGenerator.js';
import { MapRegistry } from '../../src/engine/terrain/MapRegistry.js';
import { TankRegistry, tankRegistry } from '../../src/registry/TankRegistry.js';

function createFlatMapRegistry(width = 1600, height = 800, id: MapId = 'sky_citadel'): MapRegistry {
  const def: MapDefinition = {
    id,
    name: 'AI Runner Test Map',
    subtitle: 'Flat floor',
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
      for (let cy = 0; cy < rows; cy++) {
        if (cy * cellSize >= 500) {
          for (let cx = 0; cx < cols; cx++) cells[cy * cols + cx] = 1;
        }
      }
    },
  };
  const reg = new MapRegistry();
  reg.register(gen);
  return reg;
}

describe('VirtualClock + TurnDirector + Two-Phase AiTurnRunner', () => {
  it('moves AI out of a HazardZone in Phase 1 and plans the shot from final post-move coordinates in Phase 2', () => {
    const flatReg = createFlatMapRegistry();
    const base = new MatchEngine({
      seed: 101,
      mapId: 'sky_citadel',
      teamMode: 'ffa',
      mapRegistry: flatReg,
      combatants: [
        {
          slotIndex: 0,
          id: 'ai0',
          name: 'AI-0',
          kind: 'ai',
          aiDifficulty: 'hard',
          tankId: 'rhinoceros',
          team: 0,
          color: '',
        },
        {
          slotIndex: 1,
          id: 'enemy1',
          name: 'Enemy-1',
          kind: 'human',
          aiDifficulty: 'normal',
          tankId: 'turtle',
          team: 1,
          color: '',
        },
      ],
    });

    const preX = 420;
    const snap = base.toSnapshot();
    const engine = MatchEngine.fromSnapshot(
      {
        ...snap,
        activeSlotIndex: 0,
        combatants: [
          { ...snap.combatants[0]!, x: preX, y: 500, fuel: 100, delay: 0 },
          { ...snap.combatants[1]!, x: 950, y: 500, delay: 100 },
        ],
        hazards: [
          {
            id: 'haz_under_ai',
            x: 390,
            y: 485,
            radius: 42,
            damagePerTurn: 85,
            turnsRemaining: 3,
            ownerSlotIndex: 1,
            color: '#f97316',
          },
        ],
      },
      tankRegistry,
      flatReg,
    );

    const movedEvents: Array<Extract<DomainEvent, { kind: 'TankMoved' }>> = [];
    engine.subscribe((ev) => {
      if (ev.kind === 'TankMoved') movedEvents.push(ev);
    });

    let planMoveCalledAtX = -1;
    let planShotCalledAtX = -1;
    let plannedMove: AiMovePlan | null = null;

    class SpyPlanner extends AiTacticalPlanner {
      public override planMovement(view: ReadonlyMatchView, slotIndex: number): AiMovePlan {
        planMoveCalledAtX = view.combatants[slotIndex]!.x;
        const plan = super.planMovement(view, slotIndex);
        plannedMove = plan;
        return plan;
      }

      public override planShot(
        view: ReadonlyMatchView,
        slotIndex: number,
        tankReg?: TankRegistry,
      ): AiShotPlan {
        planShotCalledAtX = view.combatants[slotIndex]!.x;
        return super.planShot(view, slotIndex, tankReg);
      }
    }

    const clock = new VirtualClock();
    const runner = new AiTurnRunner({
      engine,
      clock,
      planner: new SpyPlanner(),
    });

    let firedPlan: AiShotPlan | null = null;
    runner.runTurn(0, (plan) => {
      firedPlan = plan;
    });

    // Advance past camera arrival (850ms) + 8 move steps (8 * 55ms = 440ms) + aim sweep & lock-on
    clock.advance(2500);

    expect(plannedMove).not.toBeNull();
    expect(plannedMove!.moveDir).toBe(1);
    expect(plannedMove!.moveSteps).toBe(8);
    expect(movedEvents.length).toBe(8);

    const finalAiX = engine.getReadView().combatants[0]!.x;
    expect(finalAiX).toBeGreaterThan(preX + 40);

    // AI must no longer stand inside the hazard zone
    const hazard = HazardZone.fromDTO(engine.getReadView().hazards[0]!);
    expect(hazard.containsPoint(finalAiX, 485, 14)).toBe(false);

    // Crucial invariant: Phase 1 saw preX, Phase 2 saw final post-move X (not stale preX!)
    expect(planMoveCalledAtX).toBe(preX);
    expect(planShotCalledAtX).toBe(finalAiX);
    expect(planShotCalledAtX).not.toBe(preX);
    expect(firedPlan).not.toBeNull();
  });

  it('drives AI turns to completion over the real 16ms SIM_DT loop via TurnDirector + VirtualClock', () => {
    const flatReg = createFlatMapRegistry();
    const engine = new MatchEngine({
      seed: 202,
      mapId: 'sky_citadel',
      teamMode: 'ffa',
      mapRegistry: flatReg,
      combatants: [
        {
          slotIndex: 0,
          id: 'ai0',
          name: 'AI-0',
          kind: 'ai',
          aiDifficulty: 'normal',
          tankId: 'rhinoceros', // baseDelay 280 -> moves first
          team: 0,
          color: '',
        },
        {
          slotIndex: 1,
          id: 'h1',
          name: 'Human-1',
          kind: 'human',
          aiDifficulty: 'normal',
          tankId: 'turtle', // baseDelay 320 -> waits
          team: 1,
          color: '',
        },
      ],
    });

    expect(engine.getActiveSlotIndex()).toBe(0);

    const clock = new VirtualClock();
    const launched: TurnLaunchPayload[] = [];
    const resolved: TurnResolution[] = [];

    const director = new TurnDirector({
      engine,
      clock,
      simIntervalMs: 16,
      timerIntervalMs: 1000,
      callbacks: {
        onTurnLaunched: (l) => launched.push(l),
        onTurnResolved: (r) => resolved.push(r),
      },
    });

    director.start();
    expect(director.isRunning()).toBe(true);

    // Step VirtualClock until AI turn launches, simulates in 16ms steps, and resolves
    for (let i = 0; i < 300 && resolved.length === 0; i++) {
      clock.advance(50);
    }

    expect(launched.length).toBe(1);
    expect(launched[0]!.shooterSlotIndex).toBe(0);
    expect(resolved.length).toBe(1);
    expect(engine.getTurnNumber()).toBe(2);
    expect(engine.getActiveSlotIndex()).toBe(1);

    director.stop();
    clock.clearAll();
  });

  it('auto-passes a human turn cleanly when turn timer expires in TurnDirector + VirtualClock', () => {
    const flatReg = createFlatMapRegistry();
    const engine = new MatchEngine({
      seed: 303,
      mapId: 'sky_citadel',
      teamMode: 'ffa',
      mapRegistry: flatReg,
      combatants: [
        {
          slotIndex: 0,
          id: 'h0',
          name: 'Human-0',
          kind: 'human',
          aiDifficulty: 'normal',
          tankId: 'rhinoceros', // moves first
          team: 0,
          color: '',
        },
        {
          slotIndex: 1,
          id: 'h1',
          name: 'Human-1',
          kind: 'human',
          aiDifficulty: 'normal',
          tankId: 'turtle',
          team: 1,
          color: '',
        },
      ],
    });

    expect(engine.getActiveSlotIndex()).toBe(0);

    const clock = new VirtualClock();
    const timerTicks: Array<{ slot: number; left: number }> = [];
    const launched: TurnLaunchPayload[] = [];
    const resolved: TurnResolution[] = [];

    const director = new TurnDirector({
      engine,
      clock,
      simIntervalMs: 16,
      timerIntervalMs: 1000,
      callbacks: {
        onTurnTimerTick: (slot, left) => timerTicks.push({ slot, left }),
        onTurnLaunched: (l) => launched.push(l),
        onTurnResolved: (r) => resolved.push(r),
      },
    });

    director.start();

    // Advance full turn countdown (DEFAULT_TURN_SECONDS * 1000ms)
    clock.advance(DEFAULT_TURN_SECONDS * 1000);

    expect(timerTicks.length).toBe(DEFAULT_TURN_SECONDS);
    expect(timerTicks[timerTicks.length - 1]).toEqual({ slot: 0, left: 0 });
    expect(launched.length).toBe(1);
    expect(launched[0]!.projectiles.length).toBe(0); // pass turn has 0 projectiles

    // Advance past PASS_HOLD_SEC (0.90s) via 16ms sim steps
    for (let i = 0; i < 40 && resolved.length === 0; i++) {
      clock.advance(50);
    }

    expect(resolved.length).toBe(1);
    expect(engine.getTurnNumber()).toBe(2);
    expect(engine.getActiveSlotIndex()).toBe(1);

    director.stop();
    clock.clearAll();
  });
});
