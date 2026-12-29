import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/engine/core/MatchEngine.js';
import type { DomainEvent } from '../../src/engine/core/DomainEvents.js';
import {
  UNDERWATER_LAUNCH_DAMAGE_MUL,
  UNDERWATER_LAUNCH_SPEED_MUL,
} from '../../src/engine/core/PhysicsConstants.js';
import { SeededRng } from '../../src/engine/core/SeededRng.js';
import { Crater } from '../../src/engine/entities/Crater.js';
import { Projectile } from '../../src/engine/entities/Projectile.js';
import { Tank } from '../../src/engine/entities/Tank.js';
import { mapRegistry } from '../../src/engine/terrain/MapRegistry.js';
import { TerrainMask } from '../../src/engine/terrain/TerrainMask.js';
import { buildWeaponSeeds } from '../../src/engine/weapons/WeaponPipeline.js';
import { tankRegistry } from '../../src/registry/TankRegistry.js';

function makeTank(
  slotIndex: number,
  tankId: 'lion' | 'eagle' | 'shark' | 'turtle',
  x: number,
  y: number,
  team = 0,
  facing: 1 | -1 = 1,
): Tank {
  const mod = tankRegistry.get(tankId);
  return new Tank(
    {
      slotIndex,
      id: `p${slotIndex}`,
      name: `P${slotIndex}`,
      kind: 'human',
      aiDifficulty: 'normal',
      tankId,
      team,
      color: '#000000',
    },
    mod.chassis,
    { x, y, facing },
  );
}

describe('Water Plane & Hydrodynamic Physics', () => {
  it('defines canonical waterLevelY across all 3 maps and preserves it through snapshot round-trip', () => {
    const expected: Record<string, number> = {
      sky_citadel: 820,
      volcano: 840,
      sunset_canyon: 830,
    };

    for (const [mapId, waterLevelY] of Object.entries(expected)) {
      const gen = mapRegistry.get(mapId as 'sky_citadel' | 'volcano' | 'sunset_canyon');
      expect(gen.definition.waterLevelY).toBe(waterLevelY);

      const terrain = TerrainMask.create(gen, 12345);
      expect(terrain.waterLevelY).toBe(waterLevelY);

      const restored = TerrainMask.fromSnapshot(terrain.serialize(), mapRegistry);
      expect(restored.waterLevelY).toBe(waterLevelY);
    }
  });

  it('automatically marks carved empty cells below waterLevelY as water', () => {
    const gen = mapRegistry.get('sky_citadel');
    const terrain = TerrainMask.create(gen, 42);
    const wx = Math.floor(terrain.width / 2);
    const wyBelow = terrain.waterLevelY + 24;
    const wyAbove = terrain.waterLevelY - 24;

    terrain.carveCrater(new Crater(wx, wyBelow, 48, 'circle'));

    expect(terrain.isSolidWorld(wx, wyBelow)).toBe(false);
    expect(terrain.isWaterWorld(wx, wyBelow)).toBe(true);
    expect(terrain.isWaterWorld(wx, wyAbove)).toBe(false);
  });

  it('decays horizontal velocity sharply underwater and emits enteredWaterNow / WaterEntered', () => {
    const gen = mapRegistry.get('sky_citadel');
    const terrain = TerrainMask.create(gen, 7);
    const basinX = 950;
    for (let y = terrain.waterLevelY - 120; y <= terrain.waterLevelY + 140; y += 60) {
      terrain.carveCrater(new Crater(basinX, y, 120, 'circle'));
    }

    const shooter = makeTank(0, 'lion', basinX - 40, terrain.waterLevelY - 80, 0, 1);
    const mod = tankRegistry.get('lion');
    const [seed] = buildWeaponSeeds({
      turnNumber: 1,
      shooterSlotIndex: shooter.slotIndex,
      tankId: shooter.tankId,
      tankWindFactor: mod.chassis.windFactor,
      barrelPivotOffset: mod.chassis.barrelPivotOffset,
      barrelLength: mod.chassis.barrelLength,
      shooterX: shooter.x,
      shooterY: shooter.y,
      weapon: mod.weapons[0],
      power: 55,
      angleDeg: 10,
      facing: 1,
    });
    expect(seed).toBeDefined();

    const proj = new Projectile({
      ...seed!,
      x: basinX - 20,
      y: terrain.waterLevelY - 6,
      vx: 420,
      vy: 160,
      launchDelaySec: 0,
    });

    const ctx = {
      terrain,
      wind: 0,
      targets: [],
      rng: new SeededRng(100),
    };

    let sawWaterEntry = false;
    let vxAtEntry = 0;
    for (let i = 0; i < 60; i++) {
      const step = proj.step(1 / 60, ctx, null, true);
      if (step.enteredWaterNow) {
        sawWaterEntry = true;
        vxAtEntry = proj.toLiveView().vx;
      }
      if (step.impactedNow) break;
    }

    expect(sawWaterEntry).toBe(true);
    expect(proj.isInWater()).toBe(true);
    expect(Math.abs(proj.toLiveView().vx)).toBeLessThan(Math.abs(vxAtEntry) * 0.25);
    expect(proj.toLiveView().vy).toBeGreaterThan(0);

    // Verify MatchEngine emits WaterEntered domain event when a shot enters water.
    const engine = new MatchEngine({
      mapId: 'sky_citadel',
      seed: 99,
      combatants: [
        { slotIndex: 0, id: 'p0', name: 'P0', kind: 'human', aiDifficulty: 'normal', tankId: 'lion', team: 0, color: '#000' },
        { slotIndex: 1, id: 'p1', name: 'P1', kind: 'human', aiDifficulty: 'normal', tankId: 'turtle', team: 1, color: '#111' },
      ],
    });
    const priv = engine as unknown as { terrain: TerrainMask; tanks: Tank[] };
    const activeSlot = engine.getReadView().activeSlotIndex;
    const active = engine.getReadView().combatants.find((c) => c.slotIndex === activeSlot)!;
    const sinkX = Math.max(200, Math.min(priv.terrain.width - 200, active.x + active.facing * 90));
    priv.terrain.carveCrater(new Crater(sinkX, priv.terrain.waterLevelY - 60, 180, 'circle'));
    priv.terrain.carveCrater(new Crater(sinkX, priv.terrain.waterLevelY + 60, 180, 'circle'));
    const tankObj = priv.tanks.find((t) => t.slotIndex === activeSlot)!;
    tankObj.setPosition(sinkX - active.facing * 80, priv.terrain.waterLevelY - 30);

    const launch = engine.beginFire({
      slotIndex: activeSlot,
      weaponSlot: 1,
      power: 20,
      angleDeg: 5,
      facing: active.facing,
    });
    expect(launch).not.toBeNull();

    const events: DomainEvent[] = [];
    for (let tick = 0; tick < 240; tick++) {
      events.push(...engine.stepSimulation(1 / 60).events);
      if (events.some((e) => e.kind === 'WaterEntered')) break;
    }
    expect(events.some((e) => e.kind === 'WaterEntered')).toBe(true);
  });

  it('scales Shark underwater launch seeds to 0.65x speed and 0.75x damage with launchedUnderwater: true', () => {
    const mod = tankRegistry.get('shark');
    const baseParams = {
      turnNumber: 1,
      shooterSlotIndex: 0,
      tankId: 'shark' as const,
      tankWindFactor: mod.chassis.windFactor,
      barrelPivotOffset: mod.chassis.barrelPivotOffset,
      barrelLength: mod.chassis.barrelLength,
      shooterX: 400,
      shooterY: 850,
      weapon: mod.weapons[0],
      power: 70,
      angleDeg: 45,
      facing: 1 as const,
    };

    const airSeeds = buildWeaponSeeds({ ...baseParams, launchedUnderwater: false });
    const waterSeeds = buildWeaponSeeds({ ...baseParams, launchedUnderwater: true });

    expect(waterSeeds.length).toBe(airSeeds.length);
    for (let i = 0; i < airSeeds.length; i++) {
      const a = airSeeds[i]!;
      const w = waterSeeds[i]!;
      expect(w.launchedUnderwater).toBe(true);
      expect(w.vx).toBeCloseTo(a.vx * UNDERWATER_LAUNCH_SPEED_MUL, 5);
      expect(w.vy).toBeCloseTo(a.vy * UNDERWATER_LAUNCH_SPEED_MUL, 5);
      expect(w.damage).toBe(Math.max(1, Math.round(a.damage * UNDERWATER_LAUNCH_DAMAGE_MUL)));
      if (a.launchSpeed !== undefined) {
        expect(w.launchSpeed).toBeCloseTo(a.launchSpeed * UNDERWATER_LAUNCH_SPEED_MUL, 5);
      }
    }
  });

  it('drowns non-shark grounded units below waterLevelY, while submerged Shark moves underwater and airborne Eagle passes above', () => {
    const gen = mapRegistry.get('sky_citadel');
    const terrain = TerrainMask.create(gen, 55);
    const poolX = 800;
    terrain.carveCrater(new Crater(poolX, terrain.waterLevelY - 40, 120, 'circle'));
    terrain.carveCrater(new Crater(poolX, terrain.waterLevelY + 50, 120, 'circle'));

    // Non-shark grounded unit falling into water drowns.
    const turtle = makeTank(0, 'turtle', poolX, terrain.waterLevelY - 10, 0, 1);
    let drowned = false;
    for (let i = 0; i < 60; i++) {
      const res = turtle.stepGravity(terrain, 1 / 60);
      if (res.bungeeKilled) {
        drowned = true;
        break;
      }
    }
    expect(drowned).toBe(true);
    expect(turtle.alive).toBe(false);
    expect(turtle.deathReason).toBe('drown');

    // Shark submerged below waterLevelY survives and moves freely underwater.
    const shark = makeTank(1, 'shark', poolX, terrain.waterLevelY + 18, 0, 1);
    shark.setSubmerged(true);
    const sharkStartX = shark.x;
    const sharkGrav = shark.stepGravity(terrain, 1 / 60);
    expect(sharkGrav.bungeeKilled).toBe(false);
    expect(shark.alive).toBe(true);
    const moveRes = shark.move(terrain, 1, 0.25);
    expect(moveRes.moved).toBe(true);
    expect(moveRes.bungeeKilled).toBe(false);
    expect(shark.x).toBeGreaterThan(sharkStartX);
    expect(shark.alive).toBe(true);

    // Eagle airborne above water skips gravity and stays alive over the carved pool.
    const eagle = makeTank(2, 'eagle', poolX, terrain.waterLevelY - 60, 1, 1);
    eagle.setAirborne(true);
    const eagleStartY = eagle.y;
    for (let i = 0; i < 30; i++) {
      const res = eagle.stepGravity(terrain, 1 / 60);
      expect(res.falling).toBe(false);
      expect(res.bungeeKilled).toBe(false);
    }
    expect(eagle.alive).toBe(true);
    expect(eagle.y).toBe(eagleStartY);
  });

  it('findWaterSpawnPosition returns clear in-bounds water coordinates across all 3 maps and multiple seeds', () => {
    const seeds = [1, 42, 1337, 90909, 424242];
    for (const id of mapRegistry.listIds()) {
      const gen = mapRegistry.get(id);
      for (const seed of seeds) {
        const terrain = TerrainMask.create(gen, seed);
        const pos = terrain.findWaterSpawnPosition(terrain.width / 2, 28);
        expect(pos).not.toBeNull();
        expect(pos!.x).toBeGreaterThanOrEqual(90);
        expect(pos!.x).toBeLessThanOrEqual(terrain.width - 90);
        expect(pos!.y).toBeGreaterThanOrEqual(terrain.waterLevelY);
        expect(pos!.y).toBeLessThanOrEqual(terrain.height - 24);
        expect(terrain.isSolidWorld(pos!.x, pos!.y)).toBe(false);
        expect(terrain.isWaterWorld(pos!.x, pos!.y)).toBe(true);
        // Edge-void preferredX must still resolve inside [90, width - 90]
        const edgeLeft = terrain.findWaterSpawnPosition(10, 28);
        const edgeRight = terrain.findWaterSpawnPosition(terrain.width - 10, 28);
        expect(edgeLeft).not.toBeNull();
        expect(edgeLeft!.x).toBeGreaterThanOrEqual(90);
        expect(edgeRight).not.toBeNull();
        expect(edgeRight!.x).toBeLessThanOrEqual(terrain.width - 90);
      }
    }
  });

  it('findWaterSpawnPosition returns null on solid-filled, dry, narrow, or roofed synthetic maps', () => {
    const baseDef = {
      id: 'volcano' as const,
      name: 'Synthetic Water Test',
      subtitle: '',
      width: 600,
      height: 400,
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
      waterLevelY: 250,
      bgAsset: '',
    };

    const solidMask = TerrainMask.create(
      { definition: baseDef, generate: (cells) => { cells.fill(1); } },
      1,
    );
    expect(solidMask.findWaterSpawnPosition()).toBeNull();

    const dryMask = TerrainMask.create(
      { definition: { ...baseDef, waterLevelY: 390 }, generate: () => {} },
      1,
    );
    expect(dryMask.findWaterSpawnPosition()).toBeNull();

    const narrowMask = TerrainMask.create(
      { definition: { ...baseDef, width: 160 }, generate: () => {} },
      1,
    );
    expect(narrowMask.findWaterSpawnPosition()).toBeNull();

    const roofedMask = TerrainMask.create(
      {
        definition: baseDef,
        generate: (cells, cols, rows, cellSize) => {
          for (let cy = 0; cy < rows; cy++) {
            const wy = cy * cellSize;
            if (wy >= 250 && wy <= 270) {
              for (let cx = 0; cx < cols; cx++) cells[cy * cols + cx] = 1;
            }
          }
        },
      },
      1,
    );
    expect(roofedMask.findWaterSpawnPosition(300, 28)).toBeNull();
  });
});
