import type { SeededRng } from '../core/SeededRng.js';

export type MapId = 'sky_citadel' | 'volcano' | 'sunset_canyon';

export interface MapDefinition {
  readonly id: MapId;
  readonly name: string;
  readonly subtitle: string;
  readonly width: number;
  readonly height: number;
  readonly cellSize: number;
  readonly skyTop: string;
  readonly skyBottom: string;
  readonly groundFillTop: string;
  readonly groundFillMid: string;
  readonly groundFillBottom: string;
  readonly crustColor: string;
  readonly crustHighlight: string;
  readonly charredColor: string;
  readonly waterColor: string;
  readonly waterLevelY: number;
  readonly bgAsset: string;
}

export interface IMapGenerator {
  readonly definition: MapDefinition;
  generate(cells: Uint8Array, cols: number, rows: number, cellSize: number, rng: SeededRng): void;
}

/**
 * Populates a flat-top floating island plateau with a rounded underside into the cell mask.
 */
export function carveFloatingIsland(
  cells: Uint8Array,
  cols: number,
  rows: number,
  cellSize: number,
  centerX: number,
  centerY: number,
  halfW: number,
  halfH: number,
): void {
  const minCx = Math.max(0, Math.floor((centerX - halfW) / cellSize));
  const maxCx = Math.min(cols - 1, Math.ceil((centerX + halfW) / cellSize));
  const minCy = Math.max(0, Math.floor((centerY - halfH) / cellSize));
  const maxCy = Math.min(rows - 1, Math.ceil((centerY + halfH) / cellSize));

  for (let cy = minCy; cy <= maxCy; cy++) {
    for (let cx = minCx; cx <= maxCx; cx++) {
      const dx = (cx * cellSize - centerX) / halfW;
      const dy = (cy * cellSize - centerY) / halfH;
      const arch = dy < 0 ? dx * dx * 0.75 + dy * dy * 2.2 : dx * dx + dy * dy;
      if (arch <= 1.0) {
        cells[cy * cols + cx] = 1;
      }
    }
  }
}
