import type { SeededRng } from '../../core/SeededRng.js';
import { carveFloatingIsland, carveWaterBasin } from '../MapGenerator.js';
import type { IMapGenerator, MapDefinition } from '../MapGenerator.js';

export class VolcanoGenerator implements IMapGenerator {
  public readonly definition: MapDefinition = {
    id: 'volcano',
    name: '화산 분화구',
    subtitle: '거대한 중앙 화산과 용암 협곡 전장',
    width: 2200,
    height: 1100,
    cellSize: 2,
    skyTop: '#1e1b4b',
    skyBottom: '#9a3412',
    groundFillTop: '#57534e',
    groundFillMid: '#292524',
    groundFillBottom: '#1c1917',
    crustColor: '#ea580c',
    crustHighlight: '#fdba74',
    charredColor: '#0c0a09',
    waterColor: 'rgba(249, 115, 22, 0.45)',
    waterLevelY: 840,
    waterBasinPolicy: 'carved_trench',
    bgAsset: '/assets/backgrounds/bg_volcano.jpg',
  };

  public generate(
    cells: Uint8Array,
    cols: number,
    rows: number,
    cellSize: number,
    rng: SeededRng,
  ): void {
    const width = cols * cellSize;
    const height = rows * cellSize;
    const p1 = rng.next() * Math.PI * 2;
    const p2 = rng.next() * Math.PI * 2;
    rng.next(); // consume third phase draw for RNG parity across maps

    for (let cx = 0; cx < cols; cx++) {
      const u = cx / cols;
      const wx = cx * cellSize;

      const edgeMask = Math.min(1, Math.min(u / 0.06, (1 - u) / 0.06));
      if (wx < 70 || wx > width - 70) {
        continue;
      }

      const centerPeak = -260 * Math.exp(-Math.pow((u - 0.5) / 0.16, 2));
      const calderaDip = 120 * Math.exp(-Math.pow((u - 0.5) / 0.045, 2));
      const ridges =
        Math.sin(u * Math.PI * 5 + p1) * 55 +
        Math.cos(u * Math.PI * 11 + p2) * 28;
      const surfaceWorldY = 740 + centerPeak + calderaDip + ridges;

      const dropFromEdge = (1 - edgeMask) * 240;
      const topRow = Math.max(
        40,
        Math.min(rows - 15, Math.floor((surfaceWorldY + dropFromEdge) / cellSize)),
      );
      const bottomRow = rows - 1;

      if (surfaceWorldY < height - 65) {
        for (let cy = topRow; cy <= bottomRow; cy++) {
          cells[cy * cols + cx] = 1;
        }
      }
    }

    // Carve flanking basins below the floating islands before placing the islands.
    const waterY = this.definition.waterLevelY;
    carveWaterBasin(cells, cols, rows, cellSize, width * 0.24, 120, waterY, 110);
    carveWaterBasin(cells, cols, rows, cellSize, width * 0.76, 120, waterY, 110);

    carveFloatingIsland(cells, cols, rows, cellSize, width * 0.24, 460, 130, 34);
    carveFloatingIsland(cells, cols, rows, cellSize, width * 0.76, 460, 130, 34);
  }
}
