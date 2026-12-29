import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/engine/core/MatchEngine.js';
import { SIM_DT } from '../../src/engine/core/PhysicsConstants.js';
import type { SeededRng } from '../../src/engine/core/SeededRng.js';
import { Tank } from '../../src/engine/entities/Tank.js';
import type { CombatantConfig } from '../../src/engine/entities/Tank.js';
import type { IMapGenerator, MapDefinition } from '../../src/engine/terrain/MapGenerator.js';
import { MapRegistry } from '../../src/engine/terrain/MapRegistry.js';
import { TerrainMask } from '../../src/engine/terrain/TerrainMask.js';
import { tankRegistry } from '../../src/registry/TankRegistry.js';

function createTerrain(
  width: number,
  height: number,
  fillFn: (cells: Uint8Array, cols: number, rows: number, cellSize: number) => void,
): TerrainMask {
  const def: MapDefinition = {
    id: 'sky_citadel',
    name: 'Tank Test Map',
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

function makeConfig(slotIndex = 0): CombatantConfig {
  return {
    slotIndex,
    id: `p${slotIndex}`,
    name: `Pilot ${slotIndex}`,
    kind: 'human',
    aiDifficulty: 'normal',
    tankId: 'turtle',
    team: slotIndex % 2,
    color: '#38bdf8',
  };
}

describe('Tank Entity', () => {
  it('enforces single geometric truth for getCenter(), getMuzzleWorldPosition(), and isHitByPoint()', () => {
    const mod = tankRegistry.get('turtle');
    const tank = new Tank(makeConfig(0), mod.chassis, {
      x: 300,
      y: 250,
      facing: 1,
      aimAngleDeg: 45,
    });

    // Hitbox center is strictly y - 15
    const center = tank.getCenter();
    expect(center.x).toBe(300);
    expect(center.y).toBe(235);

    // Muzzle facing +1 vs -1
    const muzzleRight = tank.getMuzzleWorldPosition();
    expect(muzzleRight.pivotX).toBe(300 + mod.chassis.barrelPivotOffset.x);
    expect(muzzleRight.pivotY).toBe(250 + mod.chassis.barrelPivotOffset.y);
    expect(muzzleRight.rad).toBeCloseTo(-Math.PI / 4, 6);
    expect(muzzleRight.x).toBeGreaterThan(muzzleRight.pivotX);
    expect(muzzleRight.y).toBeLessThan(muzzleRight.pivotY);
    expect(Math.hypot(muzzleRight.x - muzzleRight.pivotX, muzzleRight.y - muzzleRight.pivotY)).toBeCloseTo(
      mod.chassis.barrelLength + 4,
      6,
    );

    const muzzleLeft = tank.getMuzzleWorldPosition(-1, 30);
    expect(muzzleLeft.pivotX).toBe(300 - mod.chassis.barrelPivotOffset.x);
    expect(muzzleLeft.pivotY).toBe(250 + mod.chassis.barrelPivotOffset.y);
    expect(muzzleLeft.rad).toBeCloseTo((-150 * Math.PI) / 180, 6);
    expect(muzzleLeft.x).toBeLessThan(muzzleLeft.pivotX);
    expect(muzzleLeft.y).toBeLessThan(muzzleLeft.pivotY);
    expect(Math.hypot(muzzleLeft.x - muzzleLeft.pivotX, muzzleLeft.y - muzzleLeft.pivotY)).toBeCloseTo(
      mod.chassis.barrelLength + 4,
      6,
    );
    // Override parameters must not mutate tank pose
    expect(tank.facing).toBe(1);
    expect(tank.aimAngleDeg).toBe(45);

    // Ellipse hit-testing
    const rx = tank.bodyRadius + 3;
    const ry = Math.max(14, tank.bodyRadius * 0.85);
    expect(tank.isHitByPoint(center.x, center.y)).toBe(true);
    expect(tank.isHitByPoint(center.x + rx - 1, center.y)).toBe(true);
    expect(tank.isHitByPoint(center.x, center.y - ry + 1)).toBe(true);
    expect(tank.isHitByPoint(center.x + rx + 2, center.y)).toBe(false);
    expect(tank.isHitByPoint(center.x, center.y - ry - 2)).toBe(false);
    expect(tank.isHitByPoint(center.x + rx * 0.8, center.y + ry * 0.8)).toBe(false);
  });

  it('enforces monotonic aimRevision in setAim()', () => {
    const mod = tankRegistry.get('rhinoceros');
    const tank = new Tank(makeConfig(0), mod.chassis, {
      x: 200,
      y: 200,
      facing: 1,
      aimAngleDeg: 35,
    });

    expect(tank.aimRevision).toBe(0);
    expect(tank.setAim({ aimAngleDeg: 50, aimRevision: 2 })).toBe(true);
    expect(tank.aimRevision).toBe(2);
    expect(tank.aimAngleDeg).toBe(50);

    // Older or equal revisions must be rejected
    expect(tank.setAim({ aimAngleDeg: 15, aimRevision: 2 })).toBe(false);
    expect(tank.setAim({ aimAngleDeg: 15, aimRevision: 1 })).toBe(false);
    expect(tank.aimAngleDeg).toBe(50);
    expect(tank.aimRevision).toBe(2);

    // Newer revision accepted + clamping verified
    expect(tank.setAim({ facing: -1, weaponSlot: 2, aimAngleDeg: 95, aimRevision: 5 })).toBe(true);
    expect(tank.facing).toBe(-1);
    expect(tank.selectedWeapon).toBe(2);
    expect(tank.aimAngleDeg).toBe(85);
    expect(tank.aimRevision).toBe(5);
  });

  it('handles move() fuel consumption, climb blocking, ledge drop, and bungee death', () => {
    const terrain = createTerrain(800, 400, (cells, cols, rows, cellSize) => {
      for (let cy = 0; cy < rows; cy++) {
        const wy = cy * cellSize;
        for (let cx = 0; cx < cols; cx++) {
          const wx = cx * cellSize;
          // Wall at x = 100..112 rising 50px above platform
          if (wx >= 100 && wx <= 112 && wy >= 150 && wy < 300) {
            cells[cy * cols + cx] = 1;
          }
          // Upper platform x = 114..300 at y = 200..300
          if (wx >= 114 && wx <= 300 && wy >= 200 && wy < 300) {
            cells[cy * cols + cx] = 1;
          }
          // Lower ledge x = 302..420 at y = 260..360
          if (wx >= 302 && wx <= 420 && wy >= 260 && wy < 360) {
            cells[cy * cols + cx] = 1;
          }
          // Void beyond x > 420
        }
      }
    });

    const mod = tankRegistry.get('lion');
    const tank = new Tank(makeConfig(0), mod.chassis, {
      x: 130,
      y: 200,
      facing: 1,
    });

    // Normal horizontal move consumes fuel
    const initialFuel = tank.fuel;
    const m1 = tank.move(terrain, 1, 0.05);
    expect(m1).toEqual({ moved: true, settled: false, bungeeKilled: false });
    expect(tank.x).toBeGreaterThan(130);
    expect(tank.fuel).toBeLessThan(initialFuel);

    // Moving left into steep 50px wall at x = 112 is blocked
    const wallTank = new Tank(makeConfig(1), mod.chassis, {
      x: 114,
      y: 200,
      facing: -1,
    });
    const blocked = wallTank.move(terrain, -1, 0.05);
    expect(blocked.moved).toBe(false);
    expect(wallTank.x).toBe(114);

    // Exhausting fuel prevents movement (oscillate on platform until fuel reaches 0)
    const dryTank = new Tank(makeConfig(2), mod.chassis, { x: 160, y: 200, facing: 1 });
    for (let i = 0; i < 200 && dryTank.fuel > 0; i++) {
      const dir: 1 | -1 = Math.floor(i / 10) % 2 === 0 ? 1 : -1;
      dryTank.move(terrain, dir, 0.05);
    }
    expect(dryTank.fuel).toBe(0);
    expect(dryTank.move(terrain, 1, 0.05).moved).toBe(false);

    // Walking off upper platform onto lower ledge initiates animated gravity fall (no instant teleport)
    const ledgeTank = new Tank(makeConfig(3), mod.chassis, { x: 298, y: 200, facing: 1 });
    const dropRes = ledgeTank.move(terrain, 1, 0.05);
    expect(dropRes).toEqual({ moved: true, settled: false, bungeeKilled: false });
    expect(ledgeTank.x).toBeGreaterThan(300);
    expect(ledgeTank.y).toBe(200);
    for (let i = 0; i < 60; i++) {
      const g = ledgeTank.stepGravity(terrain, 0.02);
      if (g.landed) {
        break;
      }
    }
    expect(ledgeTank.y).toBe(260);
    expect(ledgeTank.alive).toBe(true);

    // Walking off right cliff into void initiates fall and then causes bungee kill via gravity
    const cliffTank = new Tank(makeConfig(4), mod.chassis, { x: 418, y: 260, facing: 1 });
    const bungeeRes = cliffTank.move(terrain, 1, 0.05);
    expect(bungeeRes).toEqual({ moved: true, settled: false, bungeeKilled: false });
    for (let i = 0; i < 120 && cliffTank.alive; i++) {
      cliffTank.stepGravity(terrain, 0.02);
    }
    expect(cliffTank.alive).toBe(false);
    expect(cliffTank.hp).toBe(0);
    expect(cliffTank.deathReason).toBe('bungee');
  });

  it('applies damage, knockback, gravity stepping, and round-trips snapshots', () => {
    const terrain = createTerrain(600, 400, (cells, cols, rows, cellSize) => {
      for (let cy = 0; cy < rows; cy++) {
        const wy = cy * cellSize;
        for (let cx = 0; cx < cols; cx++) {
          const wx = cx * cellSize;
          // Platform from x=100..400 at y>=250, plus wall at x=260..280 blocking knockback
          if (wx >= 100 && wx <= 400 && wy >= 250) {
            cells[cy * cols + cx] = 1;
          }
          if (wx >= 260 && wx <= 280 && wy >= 180 && wy < 250) {
            cells[cy * cols + cx] = 1;
          }
        }
      }
    });

    const mod = tankRegistry.get('crocodile');
    const tank = new Tank(makeConfig(0), mod.chassis, {
      x: 200,
      y: 250,
      facing: 1,
      aimAngleDeg: 40,
    });

    // Non-lethal damage + delay penalty
    const initialDelay = tank.delay;
    const d1 = tank.applyDamage(120, 80);
    expect(d1).toEqual({ actualDamage: 120, killed: false, remainingHp: tank.maxHp - 120 });
    expect(tank.delay).toBe(initialDelay + 80);

    // Knockback into open air moves x and launches vy upward
    tank.applyKnockback(terrain, -25, -2);
    expect(tank.x).toBe(175);
    expect(tank.vy).toBeLessThan(0);

    // Knockback sweep toward solid wall at x=260..280 stops just outside the wall instead of ignoring/tunneling
    tank.applyKnockback(terrain, 95, 0);
    expect(tank.x).toBe(259);

    // Step gravity until tank arcs up and lands back at y = 250
    let landed = false;
    for (let i = 0; i < 180; i++) {
      const grav = tank.stepGravity(terrain, SIM_DT);
      if (grav.landed) {
        landed = true;
        expect(grav.bungeeKilled).toBe(false);
        break;
      }
    }
    expect(landed).toBe(true);
    expect(tank.y).toBe(250);
    expect(tank.vy).toBe(0);

    // Snapshot round-trip while alive with accumulated stats
    tank.setLastPower(72);
    tank.recordDamageDealt(310);
    tank.recordKill();
    tank.setAim({ aimAngleDeg: 55, weaponSlot: 2, aimRevision: 3 });

    const snap = tank.toSnapshot();
    const restored = Tank.fromSnapshot(snap, mod.chassis);
    expect(restored.toSnapshot()).toEqual(snap);
    expect(restored.getCenter()).toEqual(tank.getCenter());

    // Step gravity over void triggers bungee kill
    const voidTank = new Tank(makeConfig(1), mod.chassis, { x: 480, y: 200, facing: -1 });
    let bungee = false;
    for (let i = 0; i < 240; i++) {
      const g = voidTank.stepGravity(terrain, SIM_DT);
      if (g.bungeeKilled) {
        bungee = true;
        break;
      }
    }
    expect(bungee).toBe(true);
    expect(voidTank.alive).toBe(false);
    expect(voidTank.deathReason).toBe('bungee');

    // Lethal HP damage sets deathReason='hp' and prevents further damage
    const dKill = tank.applyDamage(5000, 100);
    expect(dKill.killed).toBe(true);
    expect(tank.alive).toBe(false);
    expect(tank.deathReason).toBe('hp');
    expect(tank.applyDamage(50).actualDamage).toBe(0);
  });

  it('locks barrel elevation to chassis slopeDeg for both facings and clamps extreme tilts', () => {
    const mod = tankRegistry.get('turtle');
    const deg2rad = Math.PI / 180;
    const tank = new Tank(makeConfig(0), mod.chassis, {
      x: 300,
      y: 250,
      facing: 1,
      aimAngleDeg: 40,
      slopeDeg: 0,
    });

    const checkPose = (facing: 1 | -1, localDeg: number, slopeDeg: number, expectedWorldDeg: number, expectedRadDeg: number): void => {
      const tiltRad = Tank.computeChassisTiltRad(slopeDeg);
      const cosT = Math.cos(tiltRad);
      const sinT = Math.sin(tiltRad);
      const localPx = facing * mod.chassis.barrelPivotOffset.x;
      const localPy = mod.chassis.barrelPivotOffset.y;
      const expectedPivotX = 300 + localPx * cosT - localPy * sinT;
      const expectedPivotY = 250 + localPx * sinT + localPy * cosT;

      const pose = tank.getMuzzleWorldPosition(facing, localDeg, slopeDeg);
      expect(Tank.computeWorldAimDeg(facing, localDeg, slopeDeg)).toBeCloseTo(expectedWorldDeg, 6);
      expect(pose.rad).toBeCloseTo(expectedRadDeg * deg2rad, 6);
      expect(pose.pivotX).toBeCloseTo(expectedPivotX, 6);
      expect(pose.pivotY).toBeCloseTo(expectedPivotY, 6);
      expect(Math.hypot(pose.x - pose.pivotX, pose.y - pose.pivotY)).toBeCloseTo(
        mod.chassis.barrelLength + 4,
        6,
      );
    };

    // Uphill to right (slopeDeg = -30 -> chassis rotates CCW)
    checkPose(1, 40, -30, 70, -70);
    checkPose(-1, 40, -30, 10, -170);

    // Downhill to right (slopeDeg = +30 -> chassis rotates CW)
    checkPose(1, 40, 30, 10, -10);
    checkPose(-1, 40, 30, 70, -110);

    // Chassis tilt clamped to MAX_CHASSIS_TILT_DEG (65°)
    expect(Tank.computeChassisTiltDeg(80)).toBe(Tank.MAX_CHASSIS_TILT_DEG);
    expect(Tank.computeChassisTiltDeg(-80)).toBe(-Tank.MAX_CHASSIS_TILT_DEG);
    expect(Tank.computeWorldAimDeg(1, 40, -80)).toBeCloseTo(105, 6);
    expect(Tank.computeWorldAimDeg(1, 40, 80)).toBeCloseTo(-25, 6);
  });

  it('updates slopeDeg and shifts projectile launch velocity angle when moving onto a slope or when cratered', () => {
    const def: MapDefinition = {
      id: 'sky_citadel',
      name: 'Slope Crater Map',
      subtitle: 'Flat then uphill ramp',
      width: 900,
      height: 500,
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
    const rampGen: IMapGenerator = {
      definition: def,
      generate(cells: Uint8Array, cols: number, rows: number, cellSize: number): void {
        for (let cy = 0; cy < rows; cy++) {
          const wy = cy * cellSize;
          for (let cx = 0; cx < cols; cx++) {
            const wx = cx * cellSize;
            const surfaceY = wx < 280 ? 320 : wx <= 420 ? 320 - (wx - 280) * 0.5 : 250;
            if (wy >= surfaceY) {
              cells[cy * cols + cx] = 1;
            }
          }
        }
      },
    };
    const flatGen: IMapGenerator = {
      definition: def,
      generate(cells: Uint8Array, cols: number, rows: number, cellSize: number): void {
        for (let cy = 0; cy < rows; cy++) {
          const wy = cy * cellSize;
          for (let cx = 0; cx < cols; cx++) {
            if (wy >= 320) {
              cells[cy * cols + cx] = 1;
            }
          }
        }
      },
    };

    const mod = tankRegistry.get('turtle');

    // Part A: Moving onto an uphill slope rotates the fixed barrel & shifts projectile launch velocity
    const rampReg = new MapRegistry();
    rampReg.register(rampGen);
    const rampTerrain = TerrainMask.create(rampGen, 1);
    const rampEngine = MatchEngine.fromSnapshot(
      {
        seed: 42,
        rngState: 42,
        mapId: 'sky_citadel',
        teamMode: 'ffa',
        turnNumber: 1,
        wind: 0,
        suddenDeath: false,
        activeSlotIndex: 0,
        phase: 'aiming',
        turnTimeLeftSec: 25,
        terrain: rampTerrain.serialize(),
        combatants: [
          new Tank(makeConfig(0), mod.chassis, {
            x: 240,
            y: 320,
            facing: 1,
            aimAngleDeg: 40,
            slopeDeg: 0,
            initialDelay: 0,
          }).toSnapshot(),
          new Tank(makeConfig(1), mod.chassis, {
            x: 700,
            y: 250,
            facing: -1,
            aimAngleDeg: 40,
            slopeDeg: 0,
            initialDelay: 200,
          }).toSnapshot(),
        ],
        hazards: [],
        winnerTeam: null,
        winnerLabel: null,
      },
      tankRegistry,
      rampReg,
    );

    const flatPose = new Tank(makeConfig(0), mod.chassis, {
      x: 240,
      y: 320,
      facing: 1,
      aimAngleDeg: 40,
      slopeDeg: 0,
    }).getMuzzleWorldPosition();
    expect(flatPose.rad).toBeCloseTo((-40 * Math.PI) / 180, 6);

    for (let i = 0; i < 20; i++) {
      rampEngine.moveTank({ slotIndex: 0, dir: 1, dtSec: 0.05 });
    }
    const movedTank = rampEngine.getActiveTankView()!;
    expect(movedTank.x).toBeGreaterThan(295);
    expect(movedTank.slopeDeg).toBeLessThan(-20);

    const rampLaunch = rampEngine.beginFire({
      slotIndex: 0,
      facing: 1,
      angleDeg: 40,
      power: 60,
      weaponSlot: 1,
    });
    expect(rampLaunch).not.toBeNull();
    const rampSeed = rampLaunch!.projectiles[0]!;
    const rampLaunchRad = Math.atan2(rampSeed.vy, rampSeed.vx);
    expect(rampLaunchRad).toBeCloseTo(Tank.computeAimRad(1, 40, movedTank.slopeDeg), 5);
    expect(rampLaunchRad).toBeLessThan(flatPose.rad - 0.3);

    // Part B: Carving a crater beside a tank via MatchEngine tilts slopeDeg & shifts its subsequent launch angle
    const flatReg = new MapRegistry();
    flatReg.register(flatGen);
    const flatTerrain = TerrainMask.create(flatGen, 1);
    const craterEngine = MatchEngine.fromSnapshot(
      {
        seed: 77,
        rngState: 77,
        mapId: 'sky_citadel',
        teamMode: 'ffa',
        turnNumber: 1,
        wind: 0,
        suddenDeath: false,
        activeSlotIndex: 1,
        phase: 'aiming',
        turnTimeLeftSec: 25,
        terrain: flatTerrain.serialize(),
        combatants: [
          new Tank(makeConfig(0), mod.chassis, {
            x: 200,
            y: 320,
            facing: 1,
            aimAngleDeg: 40,
            slopeDeg: 0,
            initialDelay: 50,
          }).toSnapshot(),
          new Tank(makeConfig(1), mod.chassis, {
            x: 412,
            y: 320,
            facing: -1,
            aimAngleDeg: 45,
            slopeDeg: 0,
            initialDelay: 0,
          }).toSnapshot(),
        ],
        hazards: [],
        winnerTeam: null,
        winnerLabel: null,
      },
      tankRegistry,
      flatReg,
    );

    const resolution = craterEngine.fireAndResolveSync({
      slotIndex: 1,
      facing: -1,
      angleDeg: 45,
      power: 16,
      weaponSlot: 1,
    });
    expect(resolution).not.toBeNull();
    expect(resolution!.impacts.length).toBeGreaterThan(0);

    const postCraterView = craterEngine.getReadView();
    const tank0After = postCraterView.combatants.find((c) => c.slotIndex === 0)!;
    expect(tank0After.alive).toBe(true);
    expect(tank0After.slopeDeg).toBeGreaterThan(10);
    expect(postCraterView.activeSlotIndex).toBe(0);

    const tiltedLaunch = craterEngine.beginFire({
      slotIndex: 0,
      facing: 1,
      angleDeg: 40,
      power: 60,
      weaponSlot: 1,
    });
    expect(tiltedLaunch).not.toBeNull();
    const tiltedSeed = tiltedLaunch!.projectiles[0]!;
    const tiltedLaunchRad = Math.atan2(tiltedSeed.vy, tiltedSeed.vx);
    expect(tiltedLaunchRad).toBeCloseTo(Tank.computeAimRad(1, 40, tank0After.slopeDeg), 5);
    expect(tiltedLaunchRad).toBeGreaterThan(flatPose.rad + 0.15);
  });

  it('sweeps knockback along the path to prevent tunneling through thin walls', () => {
    const terrain = createTerrain(400, 300, (cells, cols, rows, cellSize) => {
      for (let cy = 0; cy < rows; cy++) {
        const wy = cy * cellSize;
        for (let cx = 0; cx < cols; cx++) {
          const wx = cx * cellSize;
          // Floor y >= 220 and thin 6px wall at x = 220..226
          if (wy >= 220 || (wx >= 220 && wx <= 226 && wy >= 150 && wy < 220)) {
            cells[cy * cols + cx] = 1;
          }
        }
      }
    });

    const mod = tankRegistry.get('crocodile');
    const tank = new Tank(makeConfig(0), mod.chassis, { x: 180, y: 220, facing: 1 });
    tank.applyKnockback(terrain, 80, 0, 2);

    expect(tank.x).toBeLessThan(220);
    expect(tank.x).toBeGreaterThanOrEqual(218);
    expect(tank.lastDisplacedBySlotIndex).toBe(2);
  });

  it('blocks burrowed mole movement off cliffs and into open water', () => {
    const baseDef: MapDefinition = {
      id: 'sky_citadel',
      name: 'Burrow Bounds Test',
      subtitle: '',
      width: 500,
      height: 360,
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
      waterLevelY: 220,
      bgAsset: '',
    };
    const terrain = TerrainMask.create(
      {
        definition: baseDef,
        generate(cells, cols, rows, cellSize) {
          for (let cy = 0; cy < rows; cy++) {
            const wy = cy * cellSize;
            for (let cx = 0; cx < cols; cx++) {
              const wx = cx * cellSize;
              // Solid ground only for x = 100..220, y >= 200 (right side is open air/water)
              if (wx >= 100 && wx <= 220 && wy >= 200) {
                cells[cy * cols + cx] = 1;
              }
            }
          }
        },
      },
      1,
    );

    const mod = tankRegistry.get('mole');
    const mole = new Tank(makeConfig(0), mod.chassis, {
      x: 218,
      y: 230,
      facing: 1,
    });
    mole.setBurrowed(true);

    const moveIntoWater = mole.move(terrain, 1, 0.1);
    expect(moveIntoWater.moved).toBe(false);
    expect(mole.x).toBe(218);

    const moveInsideGround = mole.move(terrain, -1, 0.1);
    expect(moveInsideGround.moved).toBe(true);
    expect(mole.x).toBeLessThan(218);
  });

  it('applySyncPatch preserves omitted vx/vy and updates state flags cleanly', () => {
    const mod = tankRegistry.get('eagle');
    const tank = new Tank(makeConfig(0), mod.chassis, { x: 100, y: 200, facing: 1 });
    tank.applySyncPatch({ vx: 42, vy: -88, airborne: true, stealthed: true, defenseMode: true });
    expect(tank.vx).toBe(42);
    expect(tank.vy).toBe(-88);
    expect(tank.airborne).toBe(true);
    expect(tank.stealthed).toBe(true);
    expect(tank.defenseMode).toBe(true);

    // Omitting vx/vy must NOT zero them out
    tank.applySyncPatch({ x: 120, y: 190, burrowed: true, submerged: false, hp: 500 });
    expect(tank.x).toBe(120);
    expect(tank.y).toBe(190);
    expect(tank.vx).toBe(42);
    expect(tank.vy).toBe(-88);
    expect(tank.burrowed).toBe(true);
    expect(tank.submerged).toBe(false);
    expect(tank.hp).toBe(500);
  });

  it('tracks lastDisplacedBySlotIndex across snapshots, preserves on bungee kill, and clears on safe landing', () => {
    const terrain = createTerrain(400, 300, (cells, cols, rows, cellSize) => {
      for (let cy = 0; cy < rows; cy++) {
        const wy = cy * cellSize;
        for (let cx = 0; cx < cols; cx++) {
          const wx = cx * cellSize;
          if (wx >= 50 && wx <= 150 && wy >= 200) {
            cells[cy * cols + cx] = 1;
          }
        }
      }
    });

    const mod = tankRegistry.get('lion');
    const victim = new Tank(makeConfig(1), mod.chassis, { x: 100, y: 200, facing: 1 });
    victim.markDisplacedBy(3);
    expect(victim.lastDisplacedBySlotIndex).toBe(3);

    const restored = Tank.fromSnapshot(victim.toSnapshot(), mod.chassis);
    expect(restored.lastDisplacedBySlotIndex).toBe(3);

    // Safe landing clears attribution
    restored.setPosition(100, 180);
    for (let i = 0; i < 60; i++) {
      if (restored.stepGravity(terrain, SIM_DT).landed) break;
    }
    expect(restored.alive).toBe(true);
    expect(restored.lastDisplacedBySlotIndex).toBeNull();

    // Bungee fall keeps attribution so engine can credit kill
    const bungeeVictim = new Tank(makeConfig(2), mod.chassis, { x: 300, y: 200, facing: 1 });
    bungeeVictim.markDisplacedBy(4);
    let killed = false;
    for (let i = 0; i < 240; i++) {
      if (bungeeVictim.stepGravity(terrain, SIM_DT).bungeeKilled) {
        killed = true;
        break;
      }
    }
    expect(killed).toBe(true);
    expect(bungeeVictim.lastDisplacedBySlotIndex).toBe(4);
  });
});
