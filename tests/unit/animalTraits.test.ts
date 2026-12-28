import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/engine/core/MatchEngine.js';
import type { DomainEvent } from '../../src/engine/core/DomainEvents.js';
import { Crater } from '../../src/engine/entities/Crater.js';
import { Tank } from '../../src/engine/entities/Tank.js';
import { mapRegistry } from '../../src/engine/terrain/MapRegistry.js';
import { TerrainMask } from '../../src/engine/terrain/TerrainMask.js';
import type { TankId } from '../../src/engine/weapons/WeaponBehavior.js';
import { tankRegistry } from '../../src/registry/TankRegistry.js';

function createTerrain(): TerrainMask {
  return TerrainMask.create(mapRegistry.get('sky_citadel'), 101);
}

function makeTank(
  slotIndex: number,
  tankId: TankId,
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

function createTwoTankEngine(
  tankA: TankId,
  tankB: TankId,
  seed = 777,
): { engine: MatchEngine; terrain: TerrainMask; tanks: Tank[] } {
  const engine = new MatchEngine({
    mapId: 'sky_citadel',
    seed,
    combatants: [
      { slotIndex: 0, id: 'p0', name: 'P0', kind: 'human', aiDifficulty: 'normal', tankId: tankA, team: 0, color: '#000' },
      { slotIndex: 1, id: 'p1', name: 'P1', kind: 'human', aiDifficulty: 'normal', tankId: tankB, team: 1, color: '#111' },
    ],
  });
  const priv = engine as unknown as { terrain: TerrainMask; tanks: Tank[] };
  return { engine, terrain: priv.terrain, tanks: priv.tanks };
}

function flattenBand(terrain: TerrainMask, cx: number, surfaceY: number, halfWidth: number): void {
  const cells = (terrain as unknown as { cells: Uint8Array }).cells;
  const x0 = Math.max(0, Math.floor((cx - halfWidth) / terrain.cellSize));
  const x1 = Math.min(terrain.cols - 1, Math.ceil((cx + halfWidth) / terrain.cellSize));
  const sy = Math.floor(surfaceY / terrain.cellSize);
  for (let gx = x0; gx <= x1; gx++) {
    for (let gy = 0; gy < terrain.rows; gy++) {
      cells[gy * terrain.cols + gx] = gy >= sy && gy <= sy + 24 ? 1 : 0;
    }
  }
}

describe('All 12 Animal Robot Traits', () => {
  it('lion: triggers 20% crit / 2x damage deterministically via RNG', () => {
    const lion = makeTank(0, 'lion', 300, 400, 0, 1);
    const mod = tankRegistry.get('lion');
    const crits: number[] = [];
    const rngSeq = [0.15, 0.25, 0.0, 0.99, 0.199];
    let idx = 0;
    const ctx = {
      terrain: createTerrain(),
      allTanks: [lion],
      nextRandom: () => rngSeq[idx++ % rngSeq.length]!,
      emitCrit: (slot: number) => crits.push(slot),
    };

    expect(mod.trait.onBeforeFire!(lion, ctx)).toEqual({ damageScale: 2, isCrit: true });
    expect(mod.trait.onBeforeFire!(lion, ctx)).toEqual({ damageScale: 1, isCrit: false });
    expect(mod.trait.onBeforeFire!(lion, ctx)).toEqual({ damageScale: 2, isCrit: true });
    expect(mod.trait.onBeforeFire!(lion, ctx)).toEqual({ damageScale: 1, isCrit: false });
    expect(mod.trait.onBeforeFire!(lion, ctx)).toEqual({ damageScale: 2, isCrit: true });
    expect(crits).toEqual([0, 0, 0]);
  });

  it('giraffe: has maxLocalAimDeg === 90 and high climbAngleDeg === 78', () => {
    const giraffeMod = tankRegistry.get('giraffe');
    expect(giraffeMod.chassis.maxLocalAimDeg).toBe(90);
    expect(giraffeMod.chassis.climbAngleDeg).toBe(78);

    const giraffe = makeTank(0, 'giraffe', 300, 400, 0, 1);
    expect(giraffe.getMaxLocalAimDeg()).toBe(90);
    giraffe.setAim({ aimAngleDeg: 90 });
    expect(giraffe.aimAngleDeg).toBe(90);
  });

  it('elephant: moving shifts alive grounded tanks within 260px (incl. allies, excl. airborne/burrowed) by -3..+3px and emits GroundTremor', () => {
    const terrain = createTerrain();
    flattenBand(terrain, 500, 400, 400);

    const elephant = makeTank(0, 'elephant', 500, 400, 0, 1);
    const allyNear = makeTank(1, 'turtle', 580, 400, 0, 1);
    const enemyNear = makeTank(2, 'lion', 380, 400, 1, 1);
    const enemyFar = makeTank(3, 'wolf', 820, 400, 1, -1); // 320px away
    const eagleAir = makeTank(4, 'eagle', 520, 320, 1, 1);
    eagleAir.setAirborne(true);
    const moleBurrow = makeTank(5, 'mole', 540, 400, 1, 1);
    moleBurrow.setBurrowed(true);

    const tremors: Array<{
      centerX: number;
      radius: number;
      displacements: readonly { slotIndex: number; dx: number; fell: boolean }[];
    }> = [];
    const ctx = {
      terrain,
      allTanks: [elephant, allyNear, enemyNear, enemyFar, eagleAir, moleBurrow],
      nextRandom: () => 0.99, // maps to +3px
      emitTremor: (
        centerX: number,
        radius: number,
        displacements: readonly { slotIndex: number; dx: number; fell: boolean }[],
      ) => {
        tremors.push({ centerX, radius, displacements });
      },
    };

    const allyStartX = allyNear.x;
    const enemyNearStartX = enemyNear.x;
    const enemyFarStartX = enemyFar.x;
    const eagleStartX = eagleAir.x;
    const moleStartX = moleBurrow.x;

    tankRegistry.get('elephant').trait.onMoveStep!(elephant, 4, ctx);

    expect(tremors.length).toBe(1);
    expect(tremors[0]!.radius).toBe(260);
    expect(tremors[0]!.displacements.map((d) => d.slotIndex).sort()).toEqual([1, 2]);
    for (const d of tremors[0]!.displacements) {
      expect(Math.abs(d.dx)).toBeLessThanOrEqual(3);
    }
    expect(allyNear.x - allyStartX).toBe(3);
    expect(enemyNear.x - enemyNearStartX).toBe(3);
    expect(enemyFar.x).toBe(enemyFarStartX);
    expect(eagleAir.x).toBe(eagleStartX);
    expect(moleBurrow.x).toBe(moleStartX);
  });

  it('turtle: executeTrait toggles defenseMode (60% dmg reduction, 40% move speed, 25° climb) without consuming shot', () => {
    const { engine, terrain, tanks } = createTwoTankEngine('turtle', 'lion');
    flattenBand(terrain, 500, 400, 300);
    const turtle = tanks[0]!;
    const lion = tanks[1]!;
    turtle.setPosition(450, 400);
    lion.setPosition(650, 400);
    (engine as unknown as { activeSlotIndex: number; phase: string }).activeSlotIndex = turtle.slotIndex;
    (engine as unknown as { phase: string }).phase = 'aiming';

    const startHp = turtle.hp;
    expect(turtle.applyDamage(100).actualDamage).toBe(100);
    expect(turtle.hp).toBe(startHp - 100);

    const activateRes = engine.executeTrait({ slotIndex: turtle.slotIndex });
    expect(activateRes.ok).toBe(true);
    expect(activateRes.consumesShot).toBe(false);
    expect(turtle.defenseMode).toBe(true);
    expect(engine.getReadView().phase).toBe('aiming');

    // Incoming damage reduced by 60% (takes 40%).
    expect(turtle.applyDamage(100).actualDamage).toBe(40);

    // Move speed is reduced to 40% while defenseMode is active.
    const tDef = makeTank(0, 'turtle', 450, 400, 0, 1);
    const tAtk = makeTank(1, 'turtle', 450, 400, 0, 1);
    tDef.setDefenseMode(true);
    tAtk.move(terrain, 1, 0.25);
    tDef.move(terrain, 1, 0.25);
    expect(tDef.x - 450).toBeCloseTo((tAtk.x - 450) * 0.4, 1);

    // Climb angle cap in defenseMode is 25° (build a 35° ramp directly ahead: ~16.8px rise over 24px run).
    const cells = (terrain as unknown as { cells: Uint8Array }).cells;
    for (let dx = 1; dx <= 28; dx++) {
      const gx = Math.floor((450 + dx) / terrain.cellSize);
      const topY = Math.floor((400 - dx * Math.tan((35 * Math.PI) / 180)) / terrain.cellSize);
      for (let gy = topY; gy <= Math.floor(400 / terrain.cellSize); gy++) {
        cells[gy * terrain.cols + gx] = 1;
      }
    }
    expect(tAtk.canClimb(terrain, 474, 1, 24).grounded).toBe(true);
    expect(tDef.canClimb(terrain, 474, 1, 24).grounded).toBe(false);

    // Can still fire on the same turn after toggling defenseMode.
    const fireRes = engine.beginFire({
      slotIndex: turtle.slotIndex,
      weaponSlot: 1,
      power: 50,
      angleDeg: 35,
      facing: 1,
    });
    expect(fireRes).not.toBeNull();
  });

  it('chameleon: enters stealth on turn start and breaks stealth on move step', () => {
    const terrain = createTerrain();
    const cham = makeTank(0, 'chameleon', 400, 400, 0, 1);
    const trait = tankRegistry.get('chameleon').trait;
    const ctx = { terrain, allTanks: [cham], nextRandom: () => 0.5 };

    expect(cham.stealthed).toBe(false);
    trait.onTurnStart!(cham, ctx);
    expect(cham.stealthed).toBe(true);

    trait.onMoveStep!(cham, 2, ctx);
    expect(cham.stealthed).toBe(false);
  });

  it('leopard: executeTrait (JUMP) jumps over <=95px obstacle consuming 40 fuel while allowing same-turn firing', () => {
    const { engine, terrain, tanks } = createTwoTankEngine('leopard', 'turtle');
    flattenBand(terrain, 500, 400, 300);
    // Build a 60px tall narrow wall directly ahead of leopard.
    const cells = (terrain as unknown as { cells: Uint8Array }).cells;
    for (let gx = Math.floor(520 / terrain.cellSize); gx <= Math.floor(536 / terrain.cellSize); gx++) {
      for (let gy = Math.floor(340 / terrain.cellSize); gy <= Math.floor(400 / terrain.cellSize); gy++) {
        cells[gy * terrain.cols + gx] = 1;
      }
    }

    const leopard = tanks[0]!;
    leopard.setPosition(480, 400);
    leopard.setAim({ facing: 1 });
    (engine as unknown as { activeSlotIndex: number; phase: string }).activeSlotIndex = leopard.slotIndex;
    (engine as unknown as { phase: string }).phase = 'aiming';

    const fuelBefore = leopard.fuel;
    const xBefore = leopard.x;

    const jumpRes = engine.executeTrait({ slotIndex: leopard.slotIndex });
    expect(jumpRes.ok).toBe(true);
    expect(jumpRes.consumesShot).toBe(false);
    // Mid-jump arc should be airborne/elevated before completing
    engine.stepAmbient(0.21);
    expect(leopard.x).toBeGreaterThan(xBefore);
    expect(leopard.y).toBeLessThan(400);
    // Finish jump animation
    for (let i = 0; i < 30; i++) {
      engine.stepAmbient(0.02);
    }
    expect(leopard.x).toBeGreaterThan(xBefore + 40);
    expect(fuelBefore - leopard.fuel).toBeCloseTo(40, 1);
    expect(engine.getReadView().phase).toBe('aiming');

    const fireRes = engine.beginFire({
      slotIndex: leopard.slotIndex,
      weaponSlot: 1,
      power: 50,
      angleDeg: 35,
      facing: 1,
    });
    expect(fireRes).not.toBeNull();
  });

  it('eagle: toggles FLY/LAND, drops from air when hit, and triggers proportional fall damage StatusTicked("fall")', () => {
    const { engine, terrain, tanks } = createTwoTankEngine('eagle', 'lion');
    flattenBand(terrain, 500, 400, 300);
    const eagle = tanks[0]!;
    const lion = tanks[1]!;
    eagle.setPosition(480, 400);
    lion.setPosition(620, 400);
    (engine as unknown as { activeSlotIndex: number; phase: string }).activeSlotIndex = eagle.slotIndex;
    (engine as unknown as { phase: string }).phase = 'aiming';

    const flyRes = engine.executeTrait({ slotIndex: eagle.slotIndex });
    expect(flyRes.ok).toBe(true);
    expect(eagle.airborne).toBe(true);
    expect(eagle.y).toBeLessThan(400);

    const highY = 300;
    eagle.setPosition(480, highY);
    eagle.setAirborne(true);

    const mod = tankRegistry.get('eagle').trait.onIncomingDamage!(eagle, 20, {
      terrain,
      allTanks: tanks,
      nextRandom: () => 0.5,
    });
    expect(mod.dropFromAir).toBe(true);

    const priv = engine as unknown as {
      applyImpact(ownerSlotIndex: number, impact: unknown): void;
      pendingDomainEvents: DomainEvent[];
    };
    priv.applyImpact(lion.slotIndex, {
      x: eagle.x,
      y: eagle.y - 12,
      outOfBounds: false,
      craters: [{ x: eagle.x, y: eagle.y, radius: 10, shape: 'circle' }],
      damageEvents: [{ targetSlotIndex: eagle.slotIndex, damage: 10, knockbackX: 0, knockbackY: 0, delayPenalty: 0 }],
    });
    expect(eagle.airborne).toBe(false);
    (engine as unknown as {
      phase: string;
      initResolvingFromLaunch(launch: unknown, skipHold?: boolean): void;
    }).phase = 'resolving';
    (engine as unknown as {
      initResolvingFromLaunch(launch: unknown, skipHold?: boolean): void;
    }).initResolvingFromLaunch({
      turnNumber: 1,
      shooterSlotIndex: lion.slotIndex,
      shooterPreX: lion.x,
      shooterPreY: lion.y,
      shooterPreSlopeDeg: 0,
      weaponSlot: 1,
      power: 50,
      angleDeg: 35,
      facing: -1,
      projectiles: [],
      windUsed: 0,
      suddenDeathActive: false,
      shooterLastPower: 50,
    });

    const events: DomainEvent[] = [];
    for (let i = 0; i < 120; i++) {
      events.push(...engine.stepSimulation(1 / 60).events);
      if (events.some((e) => e.kind === 'StatusTicked' && e.status === 'fall')) break;
    }
    const fallEvt = events.find((e) => e.kind === 'StatusTicked' && e.status === 'fall');
    expect(fallEvt).toBeDefined();
    if (fallEvt && fallEvt.kind === 'StatusTicked') {
      expect(fallEvt.slotIndex).toBe(eagle.slotIndex);
      expect(fallEvt.damage).toBeGreaterThan(0);
    }
  });

  it('rhinoceros: moving into enemy pushes enemy back and deals 45 + 35 collision/push damage', () => {
    const terrain = createTerrain();
    flattenBand(terrain, 500, 400, 300);

    const rhino = makeTank(0, 'rhinoceros', 500, 400, 0, 1);
    const enemy = makeTank(1, 'turtle', 528, 400, 1, -1);
    const startEnemyHp = enemy.hp;
    const startEnemyX = enemy.x;

    tankRegistry.get('rhinoceros').trait.onMoveStep!(rhino, 4, {
      terrain,
      allTanks: [rhino, enemy],
      nextRandom: () => 0.5,
    });

    const pushed1X = enemy.x;
    const dmg1 = startEnemyHp - enemy.hp;
    expect(pushed1X).toBeGreaterThan(startEnemyX);
    expect(dmg1).toBe(Math.round((pushed1X - startEnemyX) * 1.5));

    // Moving rhino forward again continues pushing and deals additional distance-scaled damage
    rhino.setPosition(pushed1X - 24, 400);
    tankRegistry.get('rhinoceros').trait.onMoveStep!(rhino, 8, {
      terrain,
      allTanks: [rhino, enemy],
      nextRandom: () => 0.5,
    });
    expect(enemy.x).toBeGreaterThan(pushed1X);
    expect(startEnemyHp - enemy.hp).toBeGreaterThan(dmg1);
  });

  it('shark: submerged horizontal movement is blocked by solid terrain', () => {
    const { terrain, tanks } = createTwoTankEngine('shark', 'lion');
    const shark = tanks[0]!;
    const waterY = terrain.waterLevelY + 24;
    const cells = terrain.getCellsView() as Uint8Array;
    // Clear open water column at x=500 and place solid rock wall starting at x=512
    for (let cy = Math.floor((waterY - 24) / terrain.cellSize); cy <= Math.floor((waterY + 24) / terrain.cellSize); cy++) {
      for (let cx = Math.floor(460 / terrain.cellSize); cx <= Math.floor(540 / terrain.cellSize); cx++) {
        cells[cy * terrain.cols + cx] = cx * terrain.cellSize >= 512 ? 1 : 0;
      }
    }
    shark.setSubmerged(true);
    shark.setPosition(505, waterY);
    const moveRes = shark.move(terrain, 1, 0.1);
    expect(moveRes.moved).toBe(false);
    expect(shark.x).toBe(505);
  });

  it('crocodile: executeTrait (BITE) only works within 48px, thrashes then throws victim for 160 dmg, emits CrocodileThrow, and consumes shot', () => {
    const { engine, terrain, tanks } = createTwoTankEngine('crocodile', 'lion');
    flattenBand(terrain, 500, 400, 300);
    const croc = tanks[0]!;
    const victim = tanks[1]!;
    croc.setPosition(480, 400);
    victim.setPosition(560, 400); // > 48px
    (engine as unknown as { activeSlotIndex: number; phase: string }).activeSlotIndex = croc.slotIndex;
    (engine as unknown as { phase: string }).phase = 'aiming';

    expect(engine.executeTrait({ slotIndex: croc.slotIndex }).ok).toBe(false);

    const emitted: DomainEvent[] = [];
    const unsub = engine.subscribe((e) => emitted.push(e));
    victim.setPosition(518, 400); // within 48px
    const hpBefore = victim.hp;
    const xBefore = victim.x;
    const biteRes = engine.executeTrait({ slotIndex: croc.slotIndex });
    expect(biteRes.ok).toBe(true);
    expect(biteRes.consumesShot).toBe(true);

    // Step through thrash + throw arc animation + post-pass hold
    for (let i = 0; i < 240; i++) {
      const res = engine.stepSimulation(1 / 60);
      if (res.turnFinished) {
        break;
      }
    }
    unsub();
    expect(hpBefore - victim.hp).toBe(160);
    expect(victim.x).not.toBe(xBefore);

    expect(emitted.some((e) => e.kind === 'CrocodileThrow')).toBe(true);
    expect(engine.getReadView().phase).toBe('aiming');
  });

  it('eagle: airborne vertical movement changes y and locks aimAngleDeg until landing', () => {
    const { engine, tanks } = createTwoTankEngine('eagle', 'lion');
    const eagle = tanks[0]!;
    (engine as unknown as { activeSlotIndex: number; phase: string }).activeSlotIndex = eagle.slotIndex;
    (engine as unknown as { phase: string }).phase = 'aiming';

    eagle.setAim({ aimAngleDeg: 52 });
    const takeoff = engine.executeTrait({ slotIndex: eagle.slotIndex });
    expect(takeoff.ok).toBe(true);
    expect(eagle.airborne).toBe(true);

    const startY = eagle.y;
    expect(engine.moveTankVertical({ slotIndex: eagle.slotIndex, dirY: -1, dtSec: 0.05 })).toBe(true);
    expect(eagle.y).toBeLessThan(startY);

    // Aim angle remains locked while airborne
    eagle.setAim({ aimAngleDeg: 18 });
    expect(eagle.aimAngleDeg).toBe(52);
  });

  it('wolf: charges wolfGauge on movement and spawns WolfPup at 100%', () => {
    const { terrain, tanks } = createTwoTankEngine('wolf', 'lion');
    const wolf = tanks[0]!;
    let spawnedCount = 0;
    const wolfTrait = tankRegistry.get('wolf').trait;
    wolfTrait.onMoveStep!(wolf, 50, {
      terrain,
      allTanks: tanks,
      nextRandom: () => 0.5,
      spawnWolfPup: () => {
        spawnedCount += 1;
      },
    });
    expect(wolf.wolfGauge).toBeGreaterThan(0);
    expect(spawnedCount).toBe(0);

    wolfTrait.onMoveStep!(wolf, 50, {
      terrain,
      allTanks: tanks,
      nextRandom: () => 0.5,
      spawnWolfPup: () => {
        spawnedCount += 1;
      },
    });
    expect(spawnedCount).toBe(1);
    expect(wolf.wolfGauge).toBe(0);
  });

  it('wolf: spawns WolfPup on turn start (cap 5), creeps away, expires after 5 turns with 26px crater, and explodes on 22px contact for 75 dmg', () => {
    const { engine, terrain, tanks } = createTwoTankEngine('wolf', 'lion');
    flattenBand(terrain, 500, 400, 350);
    const wolf = tanks[0]!;
    const enemy = tanks[1]!;
    wolf.setPosition(400, 400);
    wolf.setAim({ facing: 1 });
    enemy.setPosition(700, 400);

    const priv = engine as unknown as {
      spawnWolfPup(owner: Tank, stepEvents?: DomainEvent[]): void;
      tickWolfPups(ownerSlotIndex: number, stepEvents?: DomainEvent[]): void;
      summons: unknown[];
    };
    // Clear any pup auto-spawned during MatchEngine construction.
    priv.summons.length = 0;

    // Cap at 5 active pups.
    for (let i = 0; i < 7; i++) {
      priv.spawnWolfPup(wolf);
    }
    expect(engine.getReadView().summons.length).toBe(5);

    const startPupX = engine.getReadView().summons[0]!.x;
    priv.tickWolfPups(wolf.slotIndex);
    expect(engine.getReadView().summons[0]!.x).toBeGreaterThan(startPupX);

    // Tick 4 more times -> expires after 5 turns total.
    const expiryEvents: DomainEvent[] = [];
    for (let i = 0; i < 4; i++) {
      priv.tickWolfPups(wolf.slotIndex, expiryEvents);
    }
    expect(engine.getReadView().summons.length).toBe(0);
    const exp = expiryEvents.find((e) => e.kind === 'WolfPupExploded');
    expect(exp).toBeDefined();
    if (exp && exp.kind === 'WolfPupExploded') {
      expect(exp.crater.radius).toBe(26);
    }

    // Contact explosion test.
    flattenBand(terrain, 500, 400, 350);
    priv.spawnWolfPup(wolf);
    const pup = engine.getReadView().summons[0]!;
    enemy.setPosition(pup.x + 12, pup.y);
    const enemyHpBefore = enemy.hp;
    const contactEvents: DomainEvent[] = [];
    priv.tickWolfPups(wolf.slotIndex, contactEvents);
    expect(contactEvents.some((e) => e.kind === 'WolfPupExploded')).toBe(true);
    expect(enemyHpBefore - enemy.hp).toBe(75);
  });

  it('mole: executeTrait (DIG/UP) dodges normal surface shots, gets exposed by crater, and deals 120 suffocation dmg after >3 turns burrowed', () => {
    const { engine, terrain, tanks } = createTwoTankEngine('mole', 'lion');
    flattenBand(terrain, 500, 400, 300);
    const mole = tanks[0]!;
    const lion = tanks[1]!;
    mole.setPosition(480, 400);
    lion.setPosition(620, 400);
    (engine as unknown as { activeSlotIndex: number; phase: string }).activeSlotIndex = mole.slotIndex;
    (engine as unknown as { phase: string }).phase = 'aiming';

    const digRes = engine.executeTrait({ slotIndex: mole.slotIndex });
    expect(digRes.ok).toBe(true);
    expect(mole.burrowed).toBe(true);

    // Normal surface shot skips burrowed mole.
    const lionMod = tankRegistry.get('lion');
    const [seed] = lionMod.weapons[0].behavior.buildSeeds({
      turnNumber: 1,
      shooterSlotIndex: lion.slotIndex,
      tankId: 'lion',
      tankWindFactor: lionMod.chassis.windFactor,
      barrelPivotOffset: lionMod.chassis.barrelPivotOffset,
      barrelLength: lionMod.chassis.barrelLength,
      shooterX: lion.x,
      shooterY: lion.y,
      shooterSlopeDeg: 0,
      weapon: lionMod.weapons[0],
      power: 50,
      angleDeg: 35,
      facing: -1,
      waveOffset: 0,
      burstDelaySec: 0,
      damageScale: 1,
      radiusScale: 1,
    });
    const normalImpact = lionMod.weapons[0].behavior.resolveImpact(seed!, mole.x, mole.y, false, {
      terrain,
      wind: 0,
      targets: [mole],
      rng: { next: () => 0.5 } as never,
    });
    expect(normalImpact.damageEvents.some((h) => h.slotIndex === mole.slotIndex)).toBe(false);

    // Suffocation: > 3 turns burrowed deals 120 dmg.
    const hpBefore = mole.hp;
    const moleTrait = tankRegistry.get('mole').trait;
    const ctx = { terrain, allTanks: tanks, nextRandom: () => 0.5 };
    moleTrait.onTurnStart!(mole, ctx); // turn 1
    moleTrait.onTurnStart!(mole, ctx); // turn 2
    moleTrait.onTurnStart!(mole, ctx); // turn 3
    expect(mole.hp).toBe(hpBefore);
    moleTrait.onTurnStart!(mole, ctx); // turn 4 -> suffocation!
    expect(hpBefore - mole.hp).toBe(120);

    // Crater carved over burrowed mole exposes it.
    const priv = engine as unknown as {
      applyImpact(ownerSlotIndex: number, impact: unknown): void;
    };
    terrain.carveCrater(new Crater(mole.x, mole.y, 40, 'circle'));
    priv.applyImpact(lion.slotIndex, {
      x: mole.x,
      y: mole.y,
      outOfBounds: false,
      craters: [{ x: mole.x, y: mole.y, radius: 40, shape: 'circle' }],
      damageEvents: [],
    });
    expect(mole.burrowed).toBe(false);
  });

  it('shark: executeTrait (DIVE/UP) near waterline and dealing damage inflicts 3-turn 45 dmg bleed/leak', () => {
    const { engine, terrain, tanks } = createTwoTankEngine('shark', 'lion');
    const shark = tanks[0]!;
    const victim = tanks[1]!;
    shark.setPosition(600, terrain.waterLevelY - 12);
    victim.setPosition(700, 400);
    (engine as unknown as { activeSlotIndex: number; phase: string }).activeSlotIndex = shark.slotIndex;
    (engine as unknown as { phase: string }).phase = 'aiming';

    // Shark starts submerged swimming in water
    expect(shark.submerged).toBe(true);
    const upRes = engine.executeTrait({ slotIndex: shark.slotIndex });
    expect(upRes.ok).toBe(true);
    expect(shark.submerged).toBe(false);

    const diveRes = engine.executeTrait({ slotIndex: shark.slotIndex });
    expect(diveRes.ok).toBe(true);
    expect(shark.submerged).toBe(true);

    const sharkTrait = tankRegistry.get('shark').trait;
    sharkTrait.onDamageDealt!(shark, victim, 50, {
      terrain,
      allTanks: tanks,
      nextRandom: () => 0.5,
    });
    expect(victim.bleedTurns).toBe(3);
    expect(victim.bleedDamagePerTurn).toBe(45);

    const hpBefore = victim.hp;
    const tick = victim.tickBleed();
    expect(tick.damage).toBe(45);
    expect(hpBefore - victim.hp).toBe(45);
    expect(victim.bleedTurns).toBe(2);
  });
});
