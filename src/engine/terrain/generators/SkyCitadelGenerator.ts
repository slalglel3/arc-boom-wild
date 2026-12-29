import type { SeededRng } from '../../core/SeededRng.js';
import { carveFloatingIsland } from '../MapGenerator.js';
import type { IMapGenerator, MapDefinition } from '../MapGenerator.js';

export class SkyCitadelGenerator implements IMapGenerator {
  public readonly definition: MapDefinition = {
    id: 'sky_citadel',
    name: '하늘 요새',
    subtitle: '구름 위 부유섬과 쌍둥이 아치 지형 (번지 주의)',
    width: 2200,
    height: 1100,
    cellSize: 2,
    skyTop: '#0ea5e9',
    skyBottom: '#bae6fd',
    groundFillTop: '#4ade80',
    groundFillMid: '#854d0e',
    groundFillBottom: '#451a03',
    crustColor: '#22c55e',
    crustHighlight: '#bbf7d0',
    charredColor: '#292524',
    waterColor: 'rgba(56, 189, 248, 0.35)',
    waterLevelY: 820,
    waterBasinPolicy: 'floating_gaps',
    bgAsset: '/assets/backgrounds/bg_sky_citadel.jpg',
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

      const wave =
        Math.sin(u * Math.PI * 3.2 + p1) * 95 +
        Math.sin(u * Math.PI * 7.5 + p2) * 42 +
        Math.cos(u * Math.PI * 13 + p3) * 18;
      const gap1 = Math.exp(-Math.pow((u - 0.32) / 0.055, 2));
      const gap2 = Math.exp(-Math.pow((u - 0.68) / 0.055, 2));
      const surfaceWorldY = 670 + wave + (gap1 + gap2) * 320;

      const dropFromEdge = (1 - edgeMask) * 240;
      const topRow = Math.max(
        40,
        Math.min(rows - 15, Math.floor((surfaceWorldY + dropFromEdge) / cellSize)),
      );
      const bottomRow = Math.min(rows - 8, topRow + 150 + Math.floor(Math.sin(u * 14 + p2) * 24));

      if (surfaceWorldY < height - 65) {
        for (let cy = topRow; cy <= bottomRow; cy++) {
          cells[cy * cols + cx] = 1;
        }
      }
    }

    carveFloatingIsland(cells, cols, rows, cellSize, width * 0.32, 430, 175, 42);
    carveFloatingIsland(cells, cols, rows, cellSize, width * 0.68, 430, 175, 42);
    carveFloatingIsland(cells, cols, rows, cellSize, width * 0.5, 310, 145, 36);
  }
}
