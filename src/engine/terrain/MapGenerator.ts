import type { SeededRng } from '../core/SeededRng.js';

export type MapId = 'sky_citadel' | 'volcano' | 'sunset_canyon';

export type WaterBasinPolicy = 'floating_gaps' | 'carved_trench' | 'none';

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
  readonly waterBasinPolicy?: WaterBasinPolicy;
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

/**
 * Carves an open-sky water basin below `waterLevelY` with flared canyon shoulders above the waterline.
 * Call before `carveFloatingIsland` so overhead islands stay intact.
 */
export function carveWaterBasin(
  cells: Uint8Array,
  cols: number,
  rows: number,
  cellSize: number,
  centerX: number,
  halfWidth: number,
  waterLevelY: number,
  depthBelowWater = 110,
): void {
  if (halfWidth <= 0 || depthBelowWater <= 0) {
    return;
  }

  const height = rows * cellSize;
  const maxFloorY = Math.min(height - 24, waterLevelY + depthBelowWater);
  if (maxFloorY <= waterLevelY) {
    return;
  }

  const shoulderScale = 1.35;
  const minCx = Math.max(0, Math.floor((centerX - halfWidth * shoulderScale) / cellSize));
  const maxCx = Math.min(cols - 1, Math.ceil((centerX + halfWidth * shoulderScale) / cellSize));

  for (let cx = minCx; cx <= maxCx; cx++) {
    const wx = cx * cellSize;
    const normX = Math.abs(wx - centerX) / halfWidth;
    if (normX >= shoulderScale) {
      continue;
    }

    let carveBottomY: number;
    if (normX <= 1) {
      // Wide navigable bowl floor with tapered underwater banks.
      const profile = Math.pow(1 - normX * normX, 0.45);
      carveBottomY = waterLevelY + (maxFloorY - waterLevelY) * profile;
    } else {
      // Curved canyon bank rising above water so shorelines avoid sheer overhangs.
      const t = (normX - 1) / (shoulderScale - 1);
      carveBottomY = waterLevelY - t * t * 180;
      if (carveBottomY < 0) {
        continue;
      }
    }

    const maxCy = Math.min(rows - 1, Math.floor(carveBottomY / cellSize));
    for (let cy = 0; cy <= maxCy; cy++) {
      cells[cy * cols + cx] = 0;
    }
  }
}
