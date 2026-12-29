import type { SeededRng } from '../../core/SeededRng.js';
import { carveFloatingIsland, carveWaterBasin } from '../MapGenerator.js';
import type { IMapGenerator, MapDefinition } from '../MapGenerator.js';

export class SunsetCanyonGenerator implements IMapGenerator {
  public readonly definition: MapDefinition = {
    id: 'sunset_canyon',
    name: '석양 협곡',
    subtitle: '노을빛 바위 절벽과 계단식 능선',
    width: 2200,
    height: 1100,
    cellSize: 2,
    skyTop: '#4c1d95',
    skyBottom: '#fb923c',
    groundFillTop: '#f59e0b',
    groundFillMid: '#b45309',
    groundFillBottom: '#78350f',
    crustColor: '#fbbf24',
    crustHighlight: '#fef3c7',
    charredColor: '#292524',
    waterColor: 'rgba(245, 158, 11, 0.3)',
    waterLevelY: 830,
    waterBasinPolicy: 'carved_trench',
    bgAsset: '/assets/backgrounds/bg_sunset_canyon.jpg',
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
    const p3 = rng.next() * Math.PI * 2;

    for (let cx = 0; cx < cols; cx++) {
      const u = cx / cols;
      const wx = cx * cellSize;

      const edgeMask = Math.min(1, Math.min(u / 0.06, (1 - u) / 0.06));
      if (wx < 70 || wx > width - 70) {
        continue;
      }

      const raw =
        Math.sin(u * Math.PI * 4 + p1) * 110 +
        Math.sin(u * Math.PI * 9 + p2) * 35;
      const stepped = Math.round(raw / 45) * 45;
      const canyon = 170 * Math.exp(-Math.pow((u - 0.5) / 0.09, 2));
      const surfaceWorldY = 670 + stepped + canyon + Math.cos(u * 24 + p3) * 10;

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

    // Guarantee a navigable central canyon basin below the floating island across all seeds.
    carveWaterBasin(cells, cols, rows, cellSize, width * 0.5, 145, this.definition.waterLevelY, 115);

    carveFloatingIsland(cells, cols, rows, cellSize, width * 0.5, 440, 190, 38);
  }
}
