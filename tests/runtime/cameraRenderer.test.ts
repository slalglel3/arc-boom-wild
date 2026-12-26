import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ReadonlyMatchView } from '../../src/engine/core/MatchViews.js';
import type { LiveProjectileView } from '../../src/engine/entities/Projectile.js';
import type { ReadonlyTankView } from '../../src/engine/entities/Tank.js';
import { mapRegistry } from '../../src/engine/terrain/MapRegistry.js';
import { TerrainMask } from '../../src/engine/terrain/TerrainMask.js';
import type { ProjectileSeed } from '../../src/engine/weapons/WeaponBehavior.js';
import { CameraController } from '../../src/renderer/CameraController.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function makeTankView(overrides: Partial<ReadonlyTankView> = {}): ReadonlyTankView {
  return {
    slotIndex: 0,
    id: 'slot_0',
    name: 'Titan',
    kind: 'human',
    aiDifficulty: 'normal',
    tankId: 'turtle',
    team: 0,
    color: '#38bdf8',
    x: 420,
    y: 520,
    vx: 0,
    vy: 0,
    facing: 1,
    aimAngleDeg: 45,
    aimRevision: 0,
    hp: 1000,
    maxHp: 1000,
    alive: true,
    delay: 100,
    fuel: 100,
    fuelMax: 100,
    lastPower: null,
    selectedWeapon: 1,
    kills: 0,
    damageDealt: 0,
    slopeDeg: 0,
    bodyRadius: 22,
    ...overrides,
  };
}

function makeProjectileView(
  x: number,
  y: number,
  launched = true,
  impacted = false,
): LiveProjectileView {
  const seed: ProjectileSeed = {
    id: `p_${x}_${y}`,
    shooterSlotIndex: 0,
    tankId: 'turtle',
    weaponSlot: 1,
    behaviorId: 'standard',
    x,
    y,
    vx: 100,
    vy: -120,
    launchDelaySec: 0,
    damage: 100,
    explosionRadius: 40,
    craterRadius: 34,
    windSensitivity: 1,
    gravityScale: 1,
    maxBounces: 0,
    splitCount: 0,
    subExplosionRadius: 0,
    subDamage: 0,
    orbitalRadius: 0,
    hazardDamage: 0,
    hazardTurns: 0,
    delayPenalty: 0,
    knockbackFactor: 1,
    color: '#38bdf8',
    glowColor: '#7dd3fc',
    trailStyle: 'smoke',
    projectileVisual: 'cannonball',
    impactEffectKind: 'burst',
  };

  return {
    seed,
    x,
    y,
    vx: 100,
    vy: -120,
    launched,
    impacted,
  };
}

function makeMatchView(overrides: Partial<ReadonlyMatchView> = {}): ReadonlyMatchView {
  const mapDef = mapRegistry.getDefinition('sky_citadel');
  const terrain = TerrainMask.create(mapRegistry.get('sky_citadel'), 12345);
  return {
    seed: 12345,
    mapId: mapDef.id,
    teamMode: 'ffa',
    turnNumber: 1,
    wind: 0,
    suddenDeath: false,
    activeSlotIndex: 0,
    phase: 'aiming',
    turnTimeLeftSec: 20,
    terrain,
    combatants: [makeTankView()],
    hazards: [],
    liveProjectiles: [],
    winnerTeam: null,
    winnerLabel: null,
    ...overrides,
  };
}

function collectTsFiles(dirPath: string): string[] {
  if (!fs.existsSync(dirPath)) {
    return [];
  }
  const results: string[] = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
      results.push(full);
    }
  }
  return results;
}

describe('CameraController (Node zero-DOM)', () => {
  it('computes landscape viewScale for 1280x720 and 915x412 in follow vs overview modes', () => {
    const mapDef = mapRegistry.getDefinition('sky_citadel');
    const cam = new CameraController();

    expect(cam.getMode()).toBe('follow');
    expect(cam.computeViewScale(1280, 720, mapDef)).toBeCloseTo(
      Math.max(1280 / 1180, 720 / 660),
      6,
    );
    expect(cam.computeViewScale(915, 412, mapDef)).toBeCloseTo(
      Math.max(915 / 1180, 412 / 660),
      6,
    );

    cam.setZoom(1.4);
    expect(cam.computeViewScale(1280, 720, mapDef)).toBeCloseTo(
      Math.max(1280 / 1180, 720 / 660) * 1.4,
      6,
    );

    cam.setMode('overview');
    expect(cam.getState().focusState).toBe('overview');
    expect(cam.computeViewScale(1280, 720, mapDef)).toBeCloseTo(
      Math.min(1280 / mapDef.width, 720 / mapDef.height) * 0.96,
      6,
    );
    expect(cam.computeViewScale(915, 412, mapDef)).toBeCloseTo(
      Math.min(915 / mapDef.width, 412 / mapDef.height) * 0.96,
      6,
    );
  });

  it('transitions focus monotonically across aiming -> airborne -> falling -> impact_hold -> aiming', () => {
    const mapDef = mapRegistry.getDefinition('sky_citadel');
    const cam = new CameraController(100, 400, 1);

    const activeTank = makeTankView({ slotIndex: 0, x: 500, y: 510, vy: 0 });
    const aimingView = makeMatchView({
      phase: 'aiming',
      activeSlotIndex: 0,
      combatants: [activeTank],
    });

    for (let i = 0; i < 60; i++) {
      cam.step(0.05, 1000 + i * 50, aimingView, mapDef);
    }
    expect(cam.getState().focusState).toBe('aiming');
    expect(cam.getState().x).toBeCloseTo(500, 1);
    expect(cam.getState().y).toBeCloseTo(480, 1);

    const airborneView = makeMatchView({
      phase: 'resolving',
      activeSlotIndex: 0,
      combatants: [activeTank],
      liveProjectiles: [
        makeProjectileView(900, 320, true, false),
        makeProjectileView(1100, 380, true, false),
        makeProjectileView(300, 200, false, false),
      ],
    });
    for (let i = 0; i < 40; i++) {
      cam.step(0.05, 4000 + i * 50, airborneView, mapDef);
    }
    expect(cam.getState().focusState).toBe('airborne');
    expect(cam.getState().x).toBeCloseTo(1000, 1);
    expect(cam.getState().y).toBeCloseTo(350, 1);

    const fallingTank = makeTankView({ slotIndex: 1, x: 1420, y: 600, vy: 120 });
    const fallingView = makeMatchView({
      phase: 'resolving',
      activeSlotIndex: 0,
      combatants: [activeTank, fallingTank],
      liveProjectiles: [makeProjectileView(1000, 400, true, true)],
    });
    for (let i = 0; i < 40; i++) {
      cam.step(0.05, 6000 + i * 50, fallingView, mapDef);
    }
    expect(cam.getState().focusState).toBe('falling');
    expect(cam.getState().x).toBeCloseTo(1420, 1);
    expect(cam.getState().y).toBeCloseTo(600, 1);

    cam.setImpactFocus(1560, 540);
    const impactHoldView = makeMatchView({
      phase: 'resolving',
      activeSlotIndex: 0,
      combatants: [activeTank, makeTankView({ slotIndex: 1, x: 1420, y: 600, vy: 0 })],
      liveProjectiles: [],
    });
    for (let i = 0; i < 40; i++) {
      cam.step(0.05, 8000 + i * 50, impactHoldView, mapDef);
    }
    expect(cam.getState().focusState).toBe('impact_hold');
    expect(cam.getState().x).toBeCloseTo(1560, 1);
    expect(cam.getState().y).toBeCloseTo(560, 1);

    const nextAimingView = makeMatchView({
      phase: 'aiming',
      activeSlotIndex: 0,
      combatants: [activeTank],
    });
    for (let i = 0; i < 60; i++) {
      cam.step(0.05, 10000 + i * 50, nextAimingView, mapDef);
    }
    expect(cam.getState().focusState).toBe('aiming');
    expect(cam.getState().x).toBeCloseTo(500, 1);
  });

  it('overrides active-tank tracking for 3500ms on manual pan and clears immediately on snapTo', () => {
    const mapDef = mapRegistry.getDefinition('sky_citadel');
    const cam = new CameraController(500, 480, 1);
    const view = makeMatchView({
      phase: 'aiming',
      activeSlotIndex: 0,
      combatants: [makeTankView({ x: 500, y: 510 })],
    });

    cam.panByScreenDelta(-200, 0, 1280, 720, mapDef, 1000);
    const pannedX = cam.getState().x;
    expect(pannedX).toBeGreaterThan(500);
    expect(cam.getState().focusState).toBe('manual_pan');

    cam.step(0.05, 2500, view, mapDef);
    expect(cam.getState().focusState).toBe('manual_pan');
    expect(cam.getState().x).toBe(pannedX);

    cam.step(0.05, 4500, view, mapDef);
    expect(cam.getState().focusState).toBe('manual_pan');
    expect(cam.getState().x).toBe(pannedX);

    cam.step(0.05, 4501, view, mapDef);
    expect(cam.getState().focusState).toBe('aiming');
    expect(cam.getState().x).toBeLessThan(pannedX);

    cam.panByScreenDelta(-200, 0, 1280, 720, mapDef, 5000);
    expect(cam.getState().focusState).toBe('manual_pan');
    cam.snapTo(300, 420);
    cam.step(0.016, 5100, view, mapDef);
    expect(cam.getState().focusState).toBe('aiming');
  });

  it('decays trauma smoothly and keeps shakeOffset bounded', () => {
    const mapDef = mapRegistry.getDefinition('sky_citadel');
    const cam = new CameraController(500, 480, 1);
    const view = makeMatchView();

    cam.addTrauma(0.8);
    expect(cam.getState().trauma).toBeCloseTo(0.8, 6);

    cam.addTrauma(0.6);
    expect(cam.getState().trauma).toBe(1);

    let prevTrauma = cam.getState().trauma;
    for (let i = 0; i < 30; i++) {
      cam.step(0.05, 1000 + i * 50, view, mapDef);
      const state = cam.getState();
      expect(state.trauma).toBeLessThanOrEqual(prevTrauma);
      expect(Math.abs(state.shakeOffset.x)).toBeLessThanOrEqual(7.001);
      expect(Math.abs(state.shakeOffset.y)).toBeLessThanOrEqual(7.001);
      prevTrauma = state.trauma;
    }
    expect(cam.getState().trauma).toBe(0);
    expect(cam.getState().shakeOffset.x).toBe(0);
    expect(cam.getState().shakeOffset.y).toBe(0);
  });
});

describe('Static Architecture Invariant Audit', () => {
  it('ensures src/engine/ has zero imports from renderer, audio, harness, react, ws, or @capacitor', () => {
    const engineFiles = collectTsFiles(path.join(ROOT_DIR, 'src/engine'));
    expect(engineFiles.length).toBeGreaterThan(0);

    const importSpecPattern = /(?:import|from)\s+['"]([^'"]+)['"]/g;
    const forbiddenEngineSpecifier =
      /(?:^|\/)(?:renderer|audio|harness)(?:\/|$)|^(?:react|ws|@capacitor)(?:\/|$)/;

    for (const file of engineFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const specifiers = Array.from(content.matchAll(importSpecPattern), (m) => m[1]!);
      const violations = specifiers.filter((spec) => forbiddenEngineSpecifier.test(spec));
      expect(violations, `Forbidden import in ${path.relative(ROOT_DIR, file)}`).toEqual([]);
    }
  });

  it('ensures src/renderer/ has zero imports from audio/react and zero tankId branching', () => {
    const rendererFiles = collectTsFiles(path.join(ROOT_DIR, 'src/renderer'));
    expect(rendererFiles.length).toBeGreaterThan(0);

    const importSpecPattern = /(?:import|from)\s+['"]([^'"]+)['"]/g;
    const forbiddenRendererSpecifier = /(?:^|\/)audio(?:\/|$)|^react(?:\/|$)/;
    const forbiddenTankBranch = /\btankId\s*===|switch\s*\([^)]*tankId[^)]*\)/g;

    for (const file of rendererFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const specifiers = Array.from(content.matchAll(importSpecPattern), (m) => m[1]!);
      const importViolations = specifiers.filter((spec) => forbiddenRendererSpecifier.test(spec));
      expect(
        importViolations,
        `Forbidden renderer import in ${path.relative(ROOT_DIR, file)}`,
      ).toEqual([]);
      expect(
        content.match(forbiddenTankBranch),
        `Forbidden tankId branch in ${path.relative(ROOT_DIR, file)}`,
      ).toBeNull();
    }
  });

  it('ensures src/ and server/ contain zero Fortress, Object.create, Object.assign, or item tokens', () => {
    const allFiles = [
      ...collectTsFiles(path.join(ROOT_DIR, 'src')),
      ...collectTsFiles(path.join(ROOT_DIR, 'server')),
    ];
    expect(allFiles.length).toBeGreaterThan(0);

    const forbiddenPatterns = [
      /\bFortress\w*/g,
      /\bObject\.create\b/g,
      /\bObject\.assign\b/g,
      /\bbattle_item\b/g,
      /\bitem_used\b/g,
    ];

    for (const file of allFiles) {
      const content = fs.readFileSync(file, 'utf8');
      for (const pattern of forbiddenPatterns) {
        expect(
          content.match(pattern),
          `Forbidden token ${pattern.source} in ${path.relative(ROOT_DIR, file)}`,
        ).toBeNull();
      }
    }
  });

  it('ensures src/harness/ is 100% pure wireframe TS/CSS with zero images, react, or gradients', () => {
    const harnessDir = path.join(ROOT_DIR, 'src/harness');
    const harnessFiles = collectTsFiles(harnessDir);
    expect(harnessFiles.length).toBeGreaterThan(0);

    const importSpecPattern = /(?:import|from)\s+['"]([^'"]+)['"]/g;
    const forbiddenHarnessImport = /^react(?:\/|$)/;
    const forbiddenHarnessDom = /createElement\s*\(\s*['"]img['"]\s*\)|<img\b|\bnew\s+Image\b|assetStore\.loadAll\s*\(/g;

    for (const file of harnessFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const specifiers = Array.from(content.matchAll(importSpecPattern), (m) => m[1]!);
      const importViolations = specifiers.filter((spec) => forbiddenHarnessImport.test(spec));
      expect(
        importViolations,
        `Forbidden react import in ${path.relative(ROOT_DIR, file)}`,
      ).toEqual([]);
      expect(
        content.match(forbiddenHarnessDom),
        `Forbidden image/raster call in ${path.relative(ROOT_DIR, file)}`,
      ).toBeNull();
    }

    const baseCss = fs.readFileSync(path.join(harnessDir, 'base.css'), 'utf8');
    expect(baseCss.match(/gradient\s*\(|url\s*\(/gi)).toBeNull();
  });
});
