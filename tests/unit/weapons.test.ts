import { describe, expect, it } from 'vitest';
import {
  computeMuzzlePose,
  computeWorldAimDeg,
  computeWorldAimRad,
} from '../../src/engine/core/AimGeometry.js';
import { SIM_DT } from '../../src/engine/core/PhysicsConstants.js';
import type { SeededRng } from '../../src/engine/core/SeededRng.js';
import { Projectile } from '../../src/engine/entities/Projectile.js';
import { Tank } from '../../src/engine/entities/Tank.js';
import type { CombatantConfig } from '../../src/engine/entities/Tank.js';
import type { IMapGenerator, MapDefinition } from '../../src/engine/terrain/MapGenerator.js';
import { TerrainMask } from '../../src/engine/terrain/TerrainMask.js';
import type { IShotModifier, LaunchTransformContext } from '../../src/engine/weapons/ShotModifier.js';
import type {
  ProjectileBehaviorContext,
  ProjectileSeed,
  TankId,
  WeaponBehaviorId,
} from '../../src/engine/weapons/WeaponBehavior.js';
import { buildWeaponSeeds } from '../../src/engine/weapons/WeaponPipeline.js';
import { HazardDeployBehavior } from '../../src/engine/weapons/behaviors/HazardDeployBehavior.js';
import { isTargetableByHoming } from '../../src/engine/weapons/behaviors/HomingGuidanceBehavior.js';
import { getWeaponBehavior } from '../../src/engine/weapons/behaviors/index.js';
import { tankRegistry } from '../../src/registry/TankRegistry.js';

function createFlatOrCustomTerrain(
  width: number,
  height: number,
  fillFn: (cells: Uint8Array, cols: number, rows: number, cellSize: number) => void,
): TerrainMask {
  const def: MapDefinition = {
    id: 'sky_citadel',
    name: 'Weapon Test Map',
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
  return TerrainMask.create(gen, 1);
}

function makeTank(
  slotIndex: number,
  tankId: TankId,
  x: number,
  y: number,
  team = slotIndex,
  facing: 1 | -1 = 1,
): Tank {
  const config: CombatantConfig = {
    slotIndex,
    id: `t${slotIndex}`,
    name: `Tank ${slotIndex}`,
    kind: 'human',
    aiDifficulty: 'normal',
    tankId,
    team,
    color: '#38bdf8',
  };
  return new Tank(config, tankRegistry.get(tankId).chassis, { x, y, facing });
}

function makeSeed(overrides: Partial<ProjectileSeed> = {}): ProjectileSeed {
  return {
    id: 'test_proj',
    ownerSlotIndex: 0,
    tankId: 'turtle',
    weaponSlot: 1,
    behaviorId: 'standard',
    waveIndex: 0,
    x: 100,
    y: 300,
    vx: 300,
    vy: 0,
    windFactor: 0,
    damage: 200,
    explosionRadius: 40,
    color: '#ffffff',
    trailColor: '#ffffff',
    launchDelaySec: 0,
    ...overrides,
  };
}

describe('TankRegistry & All 11 WeaponBehavior Strategies', () => {
  it('registers all 12 TankModules each with 2 distinct weapons and tactical delay/role tradeoffs', () => {
    const expectedIds: readonly TankId[] = [
      'crocodile',
      'turtle',
      'rhinoceros',
      'eagle',
      'lion',
      'chameleon',
      'mole',
      'leopard',
      'wolf',
      'shark',
      'giraffe',
      'elephant',
    ];

    const modules = tankRegistry.list();
    expect(modules.length).toBe(12);
    for (const id of expectedIds) {
      expect(tankRegistry.has(id)).toBe(true);
      const mod = tankRegistry.get(id);
      expect(mod.weapons.length).toBe(2);
      const [w1, w2] = mod.weapons;
      expect(w1.slot).toBe(1);
      expect(w2.slot).toBe(2);
      expect(w1.name).not.toBe(w2.name);
      // Weapon 2 carries a tactical delay tradeoff vs Weapon 1
      expect(w2.delayCost).toBeGreaterThan(w1.delayCost);
      // Either behavior differs or weapon profile (radius/count/spread) differs meaningfully
      const distinctProfile =
        w1.behavior.id !== w2.behavior.id ||
        w1.projectileCount !== w2.projectileCount ||
        w1.explosionRadius !== w2.explosionRadius;
      expect(distinctProfile).toBe(true);
    }

    // All 11 behaviors must be represented across the 12 tanks
    const representedBehaviors = new Set<WeaponBehaviorId>();
    for (const mod of modules) {
      representedBehaviors.add(mod.weapons[0].behavior.id);
      representedBehaviors.add(mod.weapons[1].behavior.id);
    }
    expect(representedBehaviors.size).toBe(11);
  });

  it('standard behavior resolves circle crater and splash falloff >= 22%', () => {
    const terrain = createFlatOrCustomTerrain(600, 400, (cells, cols, rows, cs) => {
      for (let cy = 0; cy < rows; cy++) {
        if (cy * cs >= 320) {
          for (let cx = 0; cx < cols; cx++) cells[cy * cols + cx] = 1;
        }
      }
    });
    const behavior = getWeaponBehavior('standard');
    const targetDirect = makeTank(1, 'turtle', 300, 320, 1);
    const targetEdge = makeTank(2, 'turtle', 348, 320, 2);
    const seed = makeSeed({ behaviorId: 'standard', damage: 200, explosionRadius: 40 });
    const outcome = behavior.resolveImpact(seed, 300, 305, false, {
      terrain,
      targets: [targetDirect, targetEdge],
      wind: 0,
      suddenDeath: false,
    });

    expect(outcome.craters).toEqual([{ x: 300, y: 305, radius: 40, shape: 'circle' }]);
    const directHit = outcome.damageIntents.find((d) => d.targetSlotIndex === 1)!;
    const edgeHit = outcome.damageIntents.find((d) => d.targetSlotIndex === 2)!;
    expect(directHit.rawDamage).toBe(200);
    expect(directHit.cause).toBe('projectile');
    expect(edgeHit.rawDamage).toBeGreaterThanOrEqual(Math.round(200 * 0.22));
    expect(edgeHit.rawDamage).toBeLessThan(directHit.rawDamage);
  });

  it('ap behavior penetrates a thin 12px wall, explodes on thick rock, and guarantees >= 50% min damage ratio', () => {
    const terrain = createFlatOrCustomTerrain(800, 400, (cells, cols, rows, cs) => {
      for (let cy = 0; cy < rows; cy++) {
        const wy = cy * cs;
        for (let cx = 0; cx < cols; cx++) {
          const wx = cx * cs;
          // Thin 12px wall at x = 200..210 (12px thick)
          if (wx >= 200 && wx <= 210 && wy >= 100 && wy <= 350) {
            cells[cy * cols + cx] = 1;
          }
          // Thick rock wall at x = 400..480 (80px thick)
          if (wx >= 400 && wx <= 480 && wy >= 100 && wy <= 350) {
            cells[cy * cols + cx] = 1;
          }
        }
      }
    });

    const apSeed = makeSeed({
      behaviorId: 'ap',
      x: 150,
      y: 200,
      vx: 600,
      vy: 0,
      damage: 200,
      explosionRadius: 50,
    });
    const proj = new Projectile(apSeed);
    const ctx: ProjectileBehaviorContext = { terrain, targets: [], wind: 0, suddenDeath: false };

    let impactX = 0;
    for (let i = 0; i < 120; i++) {
      const step = proj.step(SIM_DT, ctx, null, true);
      if (step.impactedNow && step.impact) {
        impactX = step.impact.x;
        break;
      }
    }

    // Must have penetrated the thin 12px wall at x=200..210 and detonated inside thick rock at x>=400
    expect(proj.isImpacted()).toBe(true);
    expect(impactX).toBeGreaterThanOrEqual(400);
    expect(impactX).toBeLessThan(430);

    // Verify >= 50% min damage ratio at outer splash edge
    const apBehavior = getWeaponBehavior('ap');
    const edgeTank = makeTank(1, 'turtle', 465, 220, 1); // center at (465, 205), dist=65; effRadius = 50 + 21 + 10 = 81
    const edgeOutcome = apBehavior.resolveImpact(apSeed, 400, 205, false, {
      terrain,
      targets: [edgeTank],
      wind: 0,
      suddenDeath: false,
    });
    expect(edgeOutcome.damageIntents.length).toBe(1);
    expect(edgeOutcome.damageIntents[0]!.rawDamage).toBeGreaterThanOrEqual(100);
  });

  it('crossover behavior launches 3 shells with opposing crossSign that diverge and cross over', () => {
    const grizzly = tankRegistry.get('lion');
    const seeds = buildWeaponSeeds({
      turnNumber: 1,
      shooterSlotIndex: 0,
      tankId: 'lion',
      tankWindFactor: grizzly.chassis.windFactor,
      barrelPivotOffset: grizzly.chassis.barrelPivotOffset,
      barrelLength: grizzly.chassis.barrelLength,
      shooterX: 200,
      shooterY: 600,
      weapon: grizzly.weapons[1],
      power: 75,
      angleDeg: 45,
      facing: 1,
    });

    expect(seeds.length).toBe(3);
    expect(seeds.map((s) => s.crossSign)).toEqual([-1, 0, 1]);

    const openTerrain = createFlatOrCustomTerrain(2200, 1100, () => {});
    const ctx: ProjectileBehaviorContext = {
      terrain: openTerrain,
      targets: [],
      wind: 0,
      suddenDeath: false,
    };

    const projs = seeds.map((s) => new Projectile(s));
    const diffs: number[] = [];

    for (let step = 0; step < 95; step++) {
      for (const p of projs) {
        p.step(SIM_DT, ctx, null, true);
      }
      if (step === 20 || step === 75) {
        diffs.push(projs[0]!.getPosition().y - projs[2]!.getPosition().y);
      }
    }

    // Initially shells diverge vertically (nonzero separation), then oscillate and cross over (sign flips!)
    expect(Math.abs(diffs[0]!)).toBeGreaterThan(2);
    expect(Math.sign(diffs[0]!)).not.toBe(Math.sign(diffs[1]!));
  });

  it('homing behavior acquires enemy in 220px forward cone, ignores >300px enemy, and drops lock on overshoot', () => {
    const openTerrain = createFlatOrCustomTerrain(1200, 800, () => {});
    const shooter = makeTank(0, 'chameleon', 50, 400, 0, 1);

    // 1. Baseline vs distant (>300px) enemy: ignored
    const baseSeed = makeSeed({ behaviorId: 'homing', x: 100, y: 300, vx: 380, vy: -20 });
    const farEnemy = makeTank(1, 'turtle', 580, 320, 1);

    const pBase = new Projectile(baseSeed);
    const pFar = new Projectile(baseSeed);
    for (let i = 0; i < 30; i++) {
      pBase.step(SIM_DT, { terrain: openTerrain, targets: [shooter], wind: 0, suddenDeath: false }, null, true);
      pFar.step(
        SIM_DT,
        { terrain: openTerrain, targets: [shooter, farEnemy], wind: 0, suddenDeath: false },
        null,
        true,
      );
    }
    expect(pFar.getPosition().x).toBeCloseTo(pBase.getPosition().x, 6);
    expect(pFar.getPosition().y).toBeCloseTo(pBase.getPosition().y, 6);

    // 2. Enemy inside 220px forward cone: acquired and steered toward target
    const nearEnemy = makeTank(1, 'turtle', 320, 290, 1); // center (320, 275)
    const pNear = new Projectile(baseSeed);
    for (let i = 0; i < 30; i++) {
      pNear.step(
        SIM_DT,
        { terrain: openTerrain, targets: [shooter, nearEnemy], wind: 0, suddenDeath: false },
        null,
        true,
      );
    }
    expect(pNear.getPosition().y).toBeLessThan(pBase.getPosition().y);
    expect(pNear.toLiveView().vy).toBeLessThan(pBase.toLiveView().vy);

    // 3. Overshoot drops lock and stops steering toward passed enemy
    const fastSeed = makeSeed({ behaviorId: 'homing', x: 100, y: 300, vx: 550, vy: 0 });
    const passEnemy = makeTank(1, 'turtle', 270, 235, 1); // center (270, 220), ~80px above path
    const pPass = new Projectile(fastSeed);
    const ctxPass: ProjectileBehaviorContext = {
      terrain: openTerrain,
      targets: [shooter, passEnemy],
      wind: 0,
      suddenDeath: false,
    };

    // Step past x=270 (by step 24, x > 320)
    for (let i = 0; i < 24; i++) {
      pPass.step(SIM_DT, ctxPass, null, true);
    }
    expect(pPass.getPosition().x).toBeGreaterThan(290);

    // After overshoot, velocity must increase downward purely under standard gravity (no backward turn)
    const vyBefore = pPass.toLiveView().vy;
    const vxBefore = pPass.toLiveView().vx;
    pPass.step(SIM_DT, ctxPass, null, true);
    const vyAfter = pPass.toLiveView().vy;
    const vxAfter = pPass.toLiveView().vx;
    expect(vxAfter).toBeCloseTo(vxBefore, 5);
    expect(vyAfter - vyBefore).toBeCloseTo(460 * SIM_DT, 4);
  });

  it('hazard and napalm behaviors create 3-turn HazardZones with 55 and 85 dmg/turn', () => {
    const terrain = createFlatOrCustomTerrain(600, 400, () => {});
    const ctx: ProjectileBehaviorContext = { terrain, targets: [], wind: 0, suddenDeath: false };

    const hazardImpact = getWeaponBehavior('hazard').resolveImpact(
      makeSeed({ behaviorId: 'hazard', explosionRadius: 40 }),
      300,
      300,
      false,
      ctx,
    );
    expect(hazardImpact.hazardCreated).toBeDefined();
    expect(hazardImpact.hazardCreated!.turnsRemaining).toBe(3);
    expect(hazardImpact.hazardCreated!.damagePerTurn).toBe(55);

    const napalmImpact = getWeaponBehavior('napalm').resolveImpact(
      makeSeed({ behaviorId: 'napalm', explosionRadius: 50 }),
      300,
      300,
      false,
      ctx,
    );
    expect(napalmImpact.hazardCreated).toBeDefined();
    expect(napalmImpact.hazardCreated!.turnsRemaining).toBe(3);
    expect(napalmImpact.hazardCreated!.damagePerTurn).toBe(85);
  });

  it('orbital behavior creates vertical_beam crater and hits targets vertically above/below impact', () => {
    const terrain = createFlatOrCustomTerrain(600, 500, () => {});
    const aboveTank = makeTank(1, 'turtle', 300, 160, 1); // center y=145, 195px above impact y=340
    const belowTank = makeTank(2, 'turtle', 305, 480, 2); // center y=465, 125px below impact y=340
    const sideTank = makeTank(3, 'turtle', 420, 340, 3); // far horizontally

    const outcome = getWeaponBehavior('orbital').resolveImpact(
      makeSeed({ behaviorId: 'orbital', damage: 210, explosionRadius: 48 }),
      300,
      340,
      false,
      { terrain, targets: [aboveTank, belowTank, sideTank], wind: 0, suddenDeath: false },
    );

    expect(outcome.craters).toEqual([{ x: 300, y: 340, radius: 48, shape: 'vertical_beam' }]);
    const hitSlots = outcome.damageIntents.map((d) => d.targetSlotIndex);
    expect(hitSlots).toContain(1);
    expect(hitSlots).toContain(2);
    expect(hitSlots).not.toContain(3);
  });

  it('gravity behavior pulls targets inward toward the impact point', () => {
    const terrain = createFlatOrCustomTerrain(600, 400, () => {});
    const leftTank = makeTank(1, 'turtle', 250, 300, 1);
    const rightTank = makeTank(2, 'turtle', 360, 300, 2);

    const outcome = getWeaponBehavior('gravity').resolveImpact(
      makeSeed({ behaviorId: 'gravity', damage: 170, explosionRadius: 48 }),
      300,
      285,
      false,
      { terrain, targets: [leftTank, rightTank], wind: 0, suddenDeath: false },
    );

    const leftHit = outcome.damageIntents.find((d) => d.targetSlotIndex === 1)!;
    const rightHit = outcome.damageIntents.find((d) => d.targetSlotIndex === 2)!;
    expect(leftHit.knockbackX).toBeGreaterThan(0); // pulled right toward 300
    expect(rightHit.knockbackX).toBeLessThan(0); // pulled left toward 300
    expect(leftHit.knockbackY).toBe(-14);
    expect(rightHit.knockbackY).toBe(-14);
  });

  it('emp_chain behavior applies delay penalty and chains 55 dmg & +115 delay to nearby unhit enemy within 220px', () => {
    const terrain = createFlatOrCustomTerrain(800, 400, () => {});
    const owner = makeTank(0, 'rhinoceros', 100, 300, 0);
    const ally = makeTank(1, 'turtle', 360, 300, 0);
    const primaryEnemy = makeTank(2, 'turtle', 300, 300, 1);
    const chainEnemy = makeTank(3, 'turtle', 460, 300, 1); // 160px from primary (< 220px)
    const tooFarEnemy = makeTank(4, 'turtle', 600, 300, 1); // 300px from primary (>= 220px)

    const outcome = getWeaponBehavior('emp_chain').resolveImpact(
      makeSeed({ ownerSlotIndex: 0, behaviorId: 'emp_chain', damage: 165, explosionRadius: 50 }),
      300,
      285,
      false,
      {
        terrain,
        targets: [owner, ally, primaryEnemy, chainEnemy, tooFarEnemy],
        wind: 0,
        suddenDeath: false,
      },
    );

    const primaryHit = outcome.damageIntents.find((d) => d.targetSlotIndex === 2)!;
    expect(primaryHit.delayPenalty).toBe(205);

    const chainHit = outcome.damageIntents.find((d) => d.targetSlotIndex === 3)!;
    expect(chainHit).toBeDefined();
    expect(chainHit.rawDamage).toBe(55);
    expect(chainHit.delayPenalty).toBe(115);

    // Too far enemy must not be chained
    expect(outcome.damageIntents.find((d) => d.targetSlotIndex === 4)).toBeUndefined();
  });

  it('gatling_rain behavior produces 5 sequential waves (waveIndex 0..4) and seismic creates 76px crater + strong outward knockback', () => {
    const cyclone = tankRegistry.get('leopard');
    const rainSeeds = buildWeaponSeeds({
      turnNumber: 1,
      shooterSlotIndex: 0,
      tankId: 'leopard',
      tankWindFactor: cyclone.chassis.windFactor,
      barrelPivotOffset: cyclone.chassis.barrelPivotOffset,
      barrelLength: cyclone.chassis.barrelLength,
      shooterX: 200,
      shooterY: 500,
      weapon: cyclone.weapons[1],
      power: 65,
      angleDeg: 45,
      facing: 1,
    });

    expect(rainSeeds.length).toBe(5);
    expect(rainSeeds.map((s) => s.waveIndex)).toEqual([0, 1, 2, 3, 4]);
    for (let i = 1; i < rainSeeds.length; i++) {
      expect(rainSeeds[i]!.launchDelaySec).toBeGreaterThan(rainSeeds[i - 1]!.launchDelaySec);
    }

    const hammer = tankRegistry.get('elephant');
    const seismicWeapon = hammer.weapons[1];
    expect(seismicWeapon.explosionRadius).toBe(76);
    const terrain = createFlatOrCustomTerrain(600, 400, () => {});
    const target = makeTank(1, 'turtle', 325, 300, 1);
    const seismicImpact = seismicWeapon.behavior.resolveImpact(
      makeSeed({
        behaviorId: 'seismic',
        damage: seismicWeapon.damage,
        explosionRadius: seismicWeapon.explosionRadius,
      }),
      300,
      285,
      false,
      { terrain, targets: [target], wind: 0, suddenDeath: false },
    );

    expect(seismicImpact.craters).toEqual([{ x: 300, y: 285, radius: 76, shape: 'circle' }]);
    const hit = seismicImpact.damageIntents[0]!;
    expect(hit.knockbackX).toBeGreaterThanOrEqual(25);
    expect(hit.knockbackY).toBeLessThanOrEqual(-12);
  });

  it('supports IShotModifier Open/Closed extension hook with mock x2 burst and 1.35x power modifiers', () => {
    const doubleBurstModifier: IShotModifier = {
      id: 'mock_double_burst',
      transformLaunch(ctx: LaunchTransformContext): LaunchTransformContext {
        return { ...ctx, bursts: ctx.bursts * 2 };
      },
    };
    const powerBoostModifier: IShotModifier = {
      id: 'mock_power_boost',
      transformLaunch(ctx: LaunchTransformContext): LaunchTransformContext {
        return { ...ctx, damageScale: ctx.damageScale * 1.35 };
      },
    };

    const stinger = tankRegistry.get('wolf');
    const baseSeeds = buildWeaponSeeds({
      turnNumber: 2,
      shooterSlotIndex: 0,
      tankId: 'wolf',
      tankWindFactor: stinger.chassis.windFactor,
      barrelPivotOffset: stinger.chassis.barrelPivotOffset,
      barrelLength: stinger.chassis.barrelLength,
      shooterX: 200,
      shooterY: 500,
      weapon: stinger.weapons[0],
      power: 60,
      angleDeg: 45,
      facing: 1,
    });

    const modifiedSeeds = buildWeaponSeeds(
      {
        turnNumber: 2,
        shooterSlotIndex: 0,
        tankId: 'wolf',
        tankWindFactor: stinger.chassis.windFactor,
        barrelPivotOffset: stinger.chassis.barrelPivotOffset,
        barrelLength: stinger.chassis.barrelLength,
        shooterX: 200,
        shooterY: 500,
        weapon: stinger.weapons[0],
        power: 60,
        angleDeg: 45,
        facing: 1,
      },
      [doubleBurstModifier, powerBoostModifier],
    );

    expect(baseSeeds.length).toBe(4);
    expect(modifiedSeeds.length).toBe(8);
    expect(modifiedSeeds.slice(0, 4).every((s) => s.waveIndex === 0)).toBe(true);
    expect(modifiedSeeds.slice(4, 8).every((s) => s.waveIndex === 1)).toBe(true);
    expect(modifiedSeeds[4]!.launchDelaySec).toBeCloseTo(0.42, 6);
    expect(modifiedSeeds[0]!.damage).toBe(Math.round(stinger.weapons[0].damage * 1.35));
  });

  it('prevents tunneling through a 4px thin wall and catches barrel-pressed collisions', () => {
    // 4px thin wall at x = 250..252 (cells at cx=125,126 with cellSize=2 -> 4px thick)
    const wallTerrain = createFlatOrCustomTerrain(600, 400, (cells, cols, rows, cs) => {
      for (let cy = 0; cy < rows; cy++) {
        const wy = cy * cs;
        for (let cx = 0; cx < cols; cx++) {
          const wx = cx * cs;
          if (wx >= 250 && wx <= 252 && wy >= 100 && wy <= 350) {
            cells[cy * cols + cx] = 1;
          }
        }
      }
    });

    const fastSeed = makeSeed({
      behaviorId: 'standard',
      x: 150,
      y: 220,
      vx: 1040,
      vy: 0,
    });
    const fastProj = new Projectile(fastSeed);
    const ctx: ProjectileBehaviorContext = {
      terrain: wallTerrain,
      targets: [],
      wind: 0,
      suddenDeath: false,
    };

    let hitWall = false;
    for (let i = 0; i < 30; i++) {
      const res = fastProj.step(SIM_DT, ctx, null, true);
      if (res.impactedNow && res.impact) {
        hitWall = true;
        expect(res.impact.x).toBeGreaterThanOrEqual(250);
        expect(res.impact.x).toBeLessThanOrEqual(255);
        break;
      }
    }
    expect(hitWall).toBe(true);

    // Barrel-pressed launch sweep: solid rock directly in front of pivot along barrel
    const barrelTerrain = createFlatOrCustomTerrain(600, 400, (cells, cols, rows, cs) => {
      for (let cy = 0; cy < rows; cy++) {
        const wy = cy * cs;
        for (let cx = 0; cx < cols; cx++) {
          const wx = cx * cs;
          // Floor at y >= 300 plus rock wall right against tank barrel at x = 212..240
          if (wy >= 300 || (wx >= 212 && wx <= 240 && wy >= 220 && wy < 300)) {
            cells[cy * cols + cx] = 1;
          }
        }
      }
    });

    const pressedTank = makeTank(0, 'turtle', 200, 300, 0, 1);
    pressedTank.setAim({ facing: 1, aimAngleDeg: 25 });
    const titan = tankRegistry.get('turtle');
    const barrelSeeds = buildWeaponSeeds({
      turnNumber: 1,
      shooterSlotIndex: 0,
      tankId: 'turtle',
      tankWindFactor: titan.chassis.windFactor,
      barrelPivotOffset: titan.chassis.barrelPivotOffset,
      barrelLength: titan.chassis.barrelLength,
      shooterX: pressedTank.x,
      shooterY: pressedTank.y,
      weapon: titan.weapons[0],
      power: 80,
      angleDeg: 25,
      facing: 1,
    });

    const barrelProj = new Projectile(barrelSeeds[0]!);
    const launchStep = barrelProj.step(
      SIM_DT,
      { terrain: barrelTerrain, targets: [pressedTank], wind: 0, suddenDeath: false },
      pressedTank,
    );
    expect(launchStep.launchedNow).toBe(true);
    expect(launchStep.impactedNow).toBe(true);
    expect(launchStep.impact).not.toBeNull();
    expect(launchStep.impact!.x).toBeGreaterThanOrEqual(212);
    expect(launchStep.impact!.x).toBeLessThanOrEqual(240);
  });

  it('HazardDeployBehavior supports parameterized hazard and napalm instances with distinct radius/damage/color', () => {
    const terrain = createFlatOrCustomTerrain(600, 400, () => {});
    const ctx: ProjectileBehaviorContext = { terrain, targets: [], wind: 0, suddenDeath: false };

    const hazard = getWeaponBehavior('hazard');
    const napalm = getWeaponBehavior('napalm');
    expect(hazard).toBeInstanceOf(HazardDeployBehavior);
    expect(napalm).toBeInstanceOf(HazardDeployBehavior);
    expect(hazard.id).toBe('hazard');
    expect(napalm.id).toBe('napalm');

    const hImpact = hazard.resolveImpact(makeSeed({ behaviorId: 'hazard', explosionRadius: 50 }), 300, 300, false, ctx);
    expect(hImpact.hazardCreated?.radius).toBe(Math.round(50 * 1.2));
    expect(hImpact.hazardCreated?.damagePerTurn).toBe(55);
    expect(hImpact.hazardCreated?.turnsRemaining).toBe(3);
    expect(hImpact.hazardCreated?.color).toBe('#22c55e');

    const nImpact = napalm.resolveImpact(makeSeed({ behaviorId: 'napalm', explosionRadius: 50 }), 300, 300, false, ctx);
    expect(nImpact.hazardCreated?.radius).toBe(Math.round(50 * 1.24));
    expect(nImpact.hazardCreated?.damagePerTurn).toBe(85);
    expect(nImpact.hazardCreated?.turnsRemaining).toBe(3);
    expect(nImpact.hazardCreated?.color).toBe('#f97316');
  });

  it('homing skips stealthed, burrowed, and submerged targets during acquisition and drops lock if concealed', () => {
    const openTerrain = createFlatOrCustomTerrain(1200, 800, () => {});
    const shooter = makeTank(0, 'chameleon', 50, 400, 0, 1);

    const stealthed = makeTank(1, 'chameleon', 300, 290, 1);
    stealthed.setStealthed(true);
    const burrowed = makeTank(2, 'mole', 310, 290, 1);
    burrowed.setBurrowed(true);
    const submerged = makeTank(3, 'shark', 320, 290, 1);
    submerged.setSubmerged(true);
    const exposed = makeTank(4, 'turtle', 330, 290, 1);

    expect(isTargetableByHoming(stealthed, shooter.slotIndex, shooter.team)).toBe(false);
    expect(isTargetableByHoming(burrowed, shooter.slotIndex, shooter.team)).toBe(false);
    expect(isTargetableByHoming(submerged, shooter.slotIndex, shooter.team)).toBe(false);
    expect(isTargetableByHoming(exposed, shooter.slotIndex, shooter.team)).toBe(true);

    const baseSeed = makeSeed({ behaviorId: 'homing', x: 100, y: 300, vx: 380, vy: -20 });
    const pBase = new Projectile(baseSeed);
    const pConcealed = new Projectile(baseSeed);
    for (let i = 0; i < 30; i++) {
      pBase.step(SIM_DT, { terrain: openTerrain, targets: [shooter], wind: 0, suddenDeath: false }, null, true);
      pConcealed.step(
        SIM_DT,
        { terrain: openTerrain, targets: [shooter, stealthed, burrowed, submerged], wind: 0, suddenDeath: false },
        null,
        true,
      );
    }
    expect(pConcealed.getPosition().x).toBeCloseTo(pBase.getPosition().x, 6);
    expect(pConcealed.getPosition().y).toBeCloseTo(pBase.getPosition().y, 6);

    // Pre-locked target entering stealth must drop lock cleanly.
    const homing = getWeaponBehavior('homing');
    const state: Record<string, unknown> = { lockedTargetSlot: stealthed.slotIndex };
    const kin = { x: 200, y: 290, vx: 380, vy: 0, initFacing: 1 as const, flightTimeSec: 0.6, seed: baseSeed };
    const gravScale = homing.applyFlightForces(kin, state, SIM_DT, {
      terrain: openTerrain,
      targets: [shooter, stealthed],
      wind: 0,
      suddenDeath: false,
    });
    expect(gravScale).toBe(1);
    expect(state.lockedTargetSlot).toBeNull();
  });

  it('emp_chain anchors on the primary hit closest to impact point (not targets[0]) and skips burrowed/stealthed/submerged chain targets', () => {
    const terrain = createFlatOrCustomTerrain(1200, 400, () => {});
    const owner = makeTank(0, 'rhinoceros', 50, 300, 0);
    // primaryFar is FIRST in targets array, ~45px left of impact x=400.
    const primaryFar = makeTank(1, 'turtle', 355, 300, 1);
    // primaryClosest is SECOND in targets array, right at impact x=400.
    const primaryClosest = makeTank(2, 'turtle', 400, 300, 1);
    // chainNearClosest is 200px right of primaryClosest (600), 245px from primaryFar (>220).
    const chainNearClosest = makeTank(3, 'turtle', 600, 300, 1);
    // chainConcealed sits closer to primaryClosest (500) but must be skipped!
    const chainStealthed = makeTank(4, 'chameleon', 500, 300, 1);
    chainStealthed.setStealthed(true);
    const chainBurrowed = makeTank(5, 'mole', 510, 300, 1);
    chainBurrowed.setBurrowed(true);
    const chainSubmerged = makeTank(6, 'shark', 520, 300, 1);
    chainSubmerged.setSubmerged(true);

    const outcome = getWeaponBehavior('emp_chain').resolveImpact(
      makeSeed({ ownerSlotIndex: 0, behaviorId: 'emp_chain', damage: 165, explosionRadius: 50 }),
      400,
      285,
      false,
      {
        terrain,
        targets: [owner, primaryFar, primaryClosest, chainStealthed, chainBurrowed, chainSubmerged, chainNearClosest],
        wind: 0,
        suddenDeath: false,
      },
    );

    const hitSlots = outcome.damageIntents.map((d) => d.targetSlotIndex);
    expect(hitSlots).toContain(1);
    expect(hitSlots).toContain(2);
    expect(hitSlots).toContain(3);
    expect(hitSlots).not.toContain(4);
    expect(hitSlots).not.toContain(5);
    expect(hitSlots).not.toContain(6);
  });

  it('giraffe maxLocalAimDeg === 90 propagates through AimGeometry and buildWeaponSeeds without clamping at 85°/88°', () => {
    expect(computeWorldAimDeg(1, 90, 0, 85)).toBe(85);
    expect(computeWorldAimDeg(1, 90, 0, 90)).toBe(90);
    expect(computeWorldAimRad(1, 90, 0, 90)).toBeCloseTo(-Math.PI / 2, 6);

    const giraffe = tankRegistry.get('giraffe');
    const pose = computeMuzzlePose(
      200,
      500,
      1,
      90,
      0,
      giraffe.chassis.barrelPivotOffset,
      giraffe.chassis.barrelLength,
      6,
      giraffe.chassis.maxLocalAimDeg,
    );
    expect(pose.rad).toBeCloseTo(-Math.PI / 2, 6);

    const [exactSeed] = buildWeaponSeeds({
      turnNumber: 1,
      shooterSlotIndex: 0,
      tankId: 'giraffe',
      tankWindFactor: giraffe.chassis.windFactor,
      barrelPivotOffset: giraffe.chassis.barrelPivotOffset,
      barrelLength: giraffe.chassis.barrelLength,
      shooterX: 200,
      shooterY: 500,
      weapon: { ...giraffe.weapons[0], projectileCount: 1, spreadAngleDeg: 0 },
      power: 70,
      angleDeg: 90,
      facing: 1,
      maxLocalAimDeg: giraffe.chassis.maxLocalAimDeg,
    });
    expect(exactSeed!.vx).toBeCloseTo(0, 4);
    expect(exactSeed!.vy).toBeLessThan(0);

    // Real 2-shot twin mortar with spreadAngleDeg=2 fires at 89° and 90° (not clamped to 85°/88°).
    const twinSeeds = buildWeaponSeeds({
      turnNumber: 1,
      shooterSlotIndex: 0,
      tankId: 'giraffe',
      tankWindFactor: giraffe.chassis.windFactor,
      barrelPivotOffset: giraffe.chassis.barrelPivotOffset,
      barrelLength: giraffe.chassis.barrelLength,
      shooterX: 200,
      shooterY: 500,
      weapon: giraffe.weapons[0],
      power: 70,
      angleDeg: 90,
      facing: 1,
      maxLocalAimDeg: giraffe.chassis.maxLocalAimDeg,
    });
    const deg0 = (Math.atan2(-twinSeeds[0]!.vy, twinSeeds[0]!.vx) * 180) / Math.PI;
    const deg1 = (Math.atan2(-twinSeeds[1]!.vy, twinSeeds[1]!.vx) * 180) / Math.PI;
    expect(deg0).toBeCloseTo(89, 3);
    expect(deg1).toBeCloseTo(90, 3);
  });
});
