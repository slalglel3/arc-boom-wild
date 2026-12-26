import { describe, expect, it } from 'vitest';
import { MIN_CLIMB_FEATURE_HEIGHT } from '../../src/engine/core/PhysicsConstants.js';
import type { SeededRng } from '../../src/engine/core/SeededRng.js';
import { Crater } from '../../src/engine/entities/Crater.js';
import type { IMapGenerator, MapDefinition, MapId } from '../../src/engine/terrain/MapGenerator.js';
import { mapRegistry } from '../../src/engine/terrain/MapRegistry.js';
import { TerrainMask } from '../../src/engine/terrain/TerrainMask.js';

function createCustomMapGenerator(
  width: number,
  height: number,
  fillFn: (cells: Uint8Array, cols: number, rows: number, cellSize: number) => void,
  id: MapId = 'sky_citadel',
): IMapGenerator {
  const definition: MapDefinition = {
    id,
    name: 'Test Map',
    subtitle: 'Synthetic unit test terrain',
    width,
    height,
    cellSize: 2,
    skyTop: '#000000',
    skyBottom: '#111111',
    groundFillTop: '#222222',
    groundFillMid: '#333333',
    groundFillBottom: '#444444',
    crustColor: '#555555',
    crustHighlight: '#666666',
    charredColor: '#777777',
    waterColor: '#888888',
    bgAsset: '',
  };

  return {
    definition,
    generate(cells: Uint8Array, cols: number, rows: number, cellSize: number, _rng: SeededRng): void {
      fillFn(cells, cols, rows, cellSize);
    },
  };
}

describe('TerrainMask & MapGenerators', () => {
  it('generates deterministic terrain for all 3 registered MapGenerator strategies', () => {
    const ids = mapRegistry.listIds();
    expect(ids).toEqual(['sky_citadel', 'volcano', 'sunset_canyon']);

    for (const id of ids) {
      const gen = mapRegistry.get(id);
      const maskA = TerrainMask.create(gen, 424242);
      const maskB = TerrainMask.create(gen, 424242);
      const maskC = TerrainMask.create(gen, 999999);

      expect(maskA.mapId).toBe(id);
      expect(maskA.width).toBe(2200);
      expect(maskA.height).toBe(1100);
      expect(maskA.cellSize).toBe(2);

      const cellsA = maskA.getCellsView();
      const cellsB = maskB.getCellsView();
      const cellsC = maskC.getCellsView();

      expect(cellsA.length).toBe(cellsB.length);
      expect(Buffer.compare(Buffer.from(cellsA), Buffer.from(cellsB))).toBe(0);

      let solidCount = 0;
      let differsFromOtherSeed = false;
      for (let i = 0; i < cellsA.length; i++) {
        if (cellsA[i] === 1) solidCount++;
        if (cellsA[i] !== cellsC[i]) differsFromOtherSeed = true;
      }

      expect(solidCount).toBeGreaterThan(10000);
      expect(solidCount).toBeLessThan(cellsA.length);
      expect(differsFromOtherSeed).toBe(true);
    }
  });

  it('round-trips serialize() and TerrainMask.fromSnapshot() bit-for-bit and keeps clone() independent', () => {
    const gen = mapRegistry.get('volcano');
    const original = TerrainMask.create(gen, 777123);
    const spawns = original.findSpawnPositions(2);
    const p1 = spawns[0]!;
    const p2 = spawns[1]!;

    original.carveCrater(new Crater(p1.x, p1.y, 44, 'circle'));
    original.carveCrater(new Crater(p2.x, p2.y, 38, 'vertical_beam'));

    const snapshot = original.serialize();
    const restored = TerrainMask.fromSnapshot(snapshot);

    expect(restored.mapId).toBe(original.mapId);
    expect(restored.seed).toBe(original.seed);
    expect(Buffer.compare(Buffer.from(restored.getCellsView()), Buffer.from(original.getCellsView()))).toBe(
      0,
    );
    expect(restored.getCraters().map((c) => c.toDTO())).toEqual(
      original.getCraters().map((c) => c.toDTO()),
    );

    const cloned = original.clone();
    expect(Buffer.compare(Buffer.from(cloned.getCellsView()), Buffer.from(original.getCellsView()))).toBe(
      0,
    );
    expect(cloned.getCraters().map((c) => c.toDTO())).toEqual(
      original.getCraters().map((c) => c.toDTO()),
    );

    // Mutating clone must not affect original
    const beforeCloneCells = new Uint8Array(original.getCellsView());
    const beforeCloneCraterCount = original.getCraters().length;
    cloned.carveCrater(new Crater(1100, 600, 65, 'circle'));

    expect(Buffer.compare(Buffer.from(original.getCellsView()), Buffer.from(beforeCloneCells))).toBe(0);
    expect(original.getCraters().length).toBe(beforeCloneCraterCount);
    expect(cloned.getCraters().length).toBe(beforeCloneCraterCount + 1);
  });

  it('carves both circle craters and vertical_beam craters accurately', () => {
    const gen = createCustomMapGenerator(600, 400, (cells, cols, rows, cellSize) => {
      for (let cy = 0; cy < rows; cy++) {
        const wy = cy * cellSize;
        for (let cx = 0; cx < cols; cx++) {
          // Upper bridge slab from y=80..120, plus lower ground from y=220..400
          if ((wy >= 80 && wy < 120) || wy >= 220) {
            cells[cy * cols + cx] = 1;
          }
        }
      }
    });

    const terrain = TerrainMask.create(gen, 1);

    // Circle crater at (160, 220) radius 30
    terrain.carveCrater(new Crater(160, 220, 30, 'circle'));
    expect(terrain.isSolidWorld(160, 220)).toBe(false);
    expect(terrain.isSolidWorld(160, 240)).toBe(false);
    expect(terrain.isSolidWorld(160, 260)).toBe(true); // outside radius 30
    expect(terrain.isSolidWorld(160, 100)).toBe(true); // upper bridge untouched

    // Vertical beam crater at (400, 220) radius 40
    terrain.carveCrater(new Crater(400, 220, 40, 'vertical_beam'));
    expect(terrain.isSolidWorld(400, 100)).toBe(false); // vertical column cuts through upper bridge!
    expect(terrain.isSolidWorld(400, 220)).toBe(false);
    expect(terrain.isSolidWorld(400, 250)).toBe(false); // within 40 * 1.15 = 46 below impact
    expect(terrain.isSolidWorld(400, 280)).toBe(true); // below rounded beam bottom
    expect(terrain.isSolidWorld(440, 100)).toBe(true); // outside halfW = 40 * 0.62 = 24.8
  });

  it('findSpawnPositions(8) returns 8 valid safe grounded positions spaced across all maps', () => {
    for (const id of mapRegistry.listIds()) {
      const terrain = TerrainMask.create(mapRegistry.get(id), 10101);
      const spawns = terrain.findSpawnPositions(8);

      expect(spawns.length).toBe(8);
      for (const sp of spawns) {
        expect(sp.x).toBeGreaterThanOrEqual(160);
        expect(sp.x).toBeLessThanOrEqual(terrain.width - 160);
        expect(sp.y).toBeLessThan(terrain.height - 95);
        expect(sp.facing === 1 || sp.facing === -1).toBe(true);

        // Must sit on top of solid ground with clear air directly above
        expect(terrain.isSolidWorld(sp.x, sp.y)).toBe(true);
        expect(terrain.isSolidWorld(sp.x, sp.y - terrain.cellSize)).toBe(false);
        expect(terrain.isSolidWorld(sp.x, sp.y + 20)).toBe(true);
      }

      const sortedX = spawns.map((s) => s.x).sort((a, b) => a - b);
      for (let i = 1; i < sortedX.length; i++) {
        expect(sortedX[i]! - sortedX[i - 1]!).toBeGreaterThanOrEqual(120);
      }
    }
  });

  it('findGroundedY rolls smoothly over pebbles <= MIN_CLIMB_FEATURE_HEIGHT while blocking steep walls and overhangs', () => {
    const gen = createCustomMapGenerator(500, 300, (cells, cols, rows, cellSize) => {
      for (let cy = 0; cy < rows; cy++) {
        const wy = cy * cellSize;
        for (let cx = 0; cx < cols; cx++) {
          const wx = cx * cellSize;
          // Base floor at y >= 200
          if (wy >= 200) {
            cells[cy * cols + cx] = 1;
          }
          // Small 10px pebble (<= 12px MIN_CLIMB_FEATURE_HEIGHT) at x = 110..136
          if (wx >= 110 && wx <= 136 && wy >= 190 && wy < 200) {
            cells[cy * cols + cx] = 1;
          }
          // Tall 90-degree vertical wall (40px high) at x = 220..250
          if (wx >= 220 && wx <= 250 && wy >= 160 && wy < 200) {
            cells[cy * cols + cx] = 1;
          }
          // Steep >12px step (16px rise) at x = 280..300
          if (wx >= 280 && wx <= 300 && wy >= 184 && wy < 200) {
            cells[cy * cols + cx] = 1;
          }
          // Low overhang ceiling at x = 320..360, y = 176..186 above floor y = 200
          if (wx >= 320 && wx <= 360 && wy >= 176 && wy < 186) {
            cells[cy * cols + cx] = 1;
          }
        }
      }
    });

    const terrain = TerrainMask.create(gen, 7);
    expect(MIN_CLIMB_FEATURE_HEIGHT).toBe(12);

    // 1. Small pebble <= 12px rolls smoothly even with 45 deg climbAngleDeg
    const pebbleProbe = terrain.findGroundedY(114, 200, 18, 45, 1, 4);
    expect(pebbleProbe.grounded).toBe(true);
    expect(pebbleProbe.y).toBe(190);

    // 2. 90-degree vertical wall blocks climb
    const wallProbe = terrain.findGroundedY(220, 200, 18, 45, 1, 4);
    expect(wallProbe.grounded).toBe(false);

    // 3. Steep >12px step (16px rise) also blocked by climbAngleDeg = 45
    const steepProbe = terrain.findGroundedY(280, 200, 18, 45, 1, 4);
    expect(steepProbe.grounded).toBe(false);

    // 4. Overhang blocking headroom rejects grounding
    const overhangProbe = terrain.findGroundedY(340, 200, 18, 55, 1, 4);
    expect(overhangProbe.grounded).toBe(false);
  });
});
