import type { CraterDTO } from '../engine/entities/Crater.js';
import type { MapDefinition, MapId } from '../engine/terrain/MapGenerator.js';
import { MapRegistry, mapRegistry } from '../engine/terrain/MapRegistry.js';
import type { ReadonlyTerrainView } from '../engine/terrain/TerrainMask.js';

/**
 * Maintains an offscreen pixel-mask canvas synchronized with ReadonlyTerrainView craters
 * and renders pure-white blueprint wireframe terrain plus the bottom abyss/bungee line.
 */
export class TerrainLayer {
  private readonly mapReg: MapRegistry;
  private offscreenCanvas: HTMLCanvasElement | null = null;
  private mapKey = '';
  private syncedCraterCount = 0;
  private waterLevelY = 0;

  constructor(mapsReg: MapRegistry = mapRegistry) {
    this.mapReg = mapsReg;
  }

  public syncFromMask(mask: ReadonlyTerrainView): void {
    const nextKey = `${mask.mapId}_${mask.seed}`;
    const craterCount = mask.getCraterCount();
    this.waterLevelY = mask.waterLevelY;

    if (
      this.mapKey !== nextKey ||
      !this.offscreenCanvas ||
      craterCount < this.syncedCraterCount
    ) {
      this.mapKey = nextKey;
      this.offscreenCanvas = this.buildOffscreenTerrain(mask);
      this.syncedCraterCount = craterCount;
      return;
    }

    if (craterCount > this.syncedCraterCount) {
      const craters = mask.getCraters();
      for (let i = this.syncedCraterCount; i < craterCount; i++) {
        this.carveCraterInternal(craters[i]!.toDTO(), mask.mapId);
      }
      this.syncedCraterCount = craterCount;
    }
  }

  public carveCrater(crater: CraterDTO, mapId: MapId): void {
    if (!this.offscreenCanvas) {
      return;
    }
    this.carveCraterInternal(crater, mapId);
    this.syncedCraterCount += 1;
  }

  public render(ctx: CanvasRenderingContext2D, mapDef: MapDefinition): void {
    if (this.offscreenCanvas) {
      ctx.drawImage(this.offscreenCanvas, 0, 0, mapDef.width, mapDef.height);
    }

    // Crisp horizontal wavy water surface line (#0284c7, 1.8px) + WATER LEVEL tag
    const waterY = this.waterLevelY > 0 ? this.waterLevelY : mapDef.waterLevelY;
    ctx.save();
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    const waveStep = 18;
    const waveAmp = 2.2;
    for (let wx = -100; wx <= mapDef.width + 100; wx += waveStep) {
      const wy = waterY + Math.sin(wx * 0.045) * waveAmp;
      if (wx === -100) {
        ctx.moveTo(wx, wy);
      } else {
        ctx.lineTo(wx, wy);
      }
    }
    ctx.stroke();

    ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#0284c7';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('WATER LEVEL', 14, waterY - 4);
    ctx.restore();

    const abyssY = mapDef.height - 12;
    ctx.save();
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(-100, abyssY);
    ctx.lineTo(mapDef.width + 100, abyssY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#dc2626';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('ABYSS / BUNGEE LINE', 14, abyssY - 4);
    ctx.restore();
  }

  public reset(): void {
    this.offscreenCanvas = null;
    this.mapKey = '';
    this.syncedCraterCount = 0;
    this.waterLevelY = 0;
  }

  private buildOffscreenTerrain(mask: ReadonlyTerrainView): HTMLCanvasElement {
    const off = document.createElement('canvas');
    off.width = mask.cols;
    off.height = mask.rows;
    const ctx = off.getContext('2d');
    if (!ctx) {
      return off;
    }

    const imgData = ctx.createImageData(mask.cols, mask.rows);
    const data = imgData.data;
    const cells = mask.getCellsView();
    const cols = mask.cols;
    const rows = mask.rows;
    const cellSize = mask.cellSize;
    const waterRow = Math.floor(mask.waterLevelY / cellSize);

    for (let cy = 0; cy < rows; cy++) {
      const isBelowWater = cy >= waterRow;
      const isRippleRow = isBelowWater && (cy - waterRow) % 8 === 4;
      for (let cx = 0; cx < cols; cx++) {
        const idx = cy * cols + cx;
        const px = idx * 4;
        if (cells[idx] !== 1) {
          if (isBelowWater) {
            if (isRippleRow && cx % 12 < 5) {
              // Crisp horizontal dashed water ripple tick (~16px vertical spacing)
              data[px] = 2;
              data[px + 1] = 132;
              data[px + 2] = 199;
              data[px + 3] = 88;
            } else {
              // Ultra-light blueprint water tint rgba(2, 132, 199, 0.08)
              data[px] = 2;
              data[px + 1] = 132;
              data[px + 2] = 199;
              data[px + 3] = 20;
            }
          }
          continue;
        }

        const emptyTop = cy === 0 || cells[(cy - 1) * cols + cx] === 0;
        const emptyBottom = cy === rows - 1 || cells[(cy + 1) * cols + cx] === 0;
        const emptyLeft = cx === 0 || cells[cy * cols + (cx - 1)] === 0;
        const emptyRight = cx === cols - 1 || cells[cy * cols + (cx + 1)] === 0;

        if (emptyTop) {
          // Crisp #0f172a top crust (1 cell = 2px in world space)
          data[px] = 15;
          data[px + 1] = 23;
          data[px + 2] = 42;
          data[px + 3] = 255;
        } else if (emptyBottom || emptyLeft || emptyRight) {
          // Crisp #334155 cliff/underside border (~1.5px visual weight)
          data[px] = 51;
          data[px + 1] = 65;
          data[px + 2] = 85;
          data[px + 3] = 205;
        } else if ((cx + cy) % 8 === 0) {
          // Ultra-subtle light blueprint diagonal hatching (#e2e8f0)
          data[px] = 226;
          data[px + 1] = 232;
          data[px + 2] = 240;
          data[px + 3] = 255;
        } else {
          // Subtle translucent white mass (#f8fafc @ ~0.45 alpha)
          data[px] = 248;
          data[px + 1] = 250;
          data[px + 2] = 252;
          data[px + 3] = 115;
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return off;
  }

  private carveCraterInternal(crater: CraterDTO, mapId: MapId): void {
    const off = this.offscreenCanvas;
    if (!off) {
      return;
    }
    const ctx = off.getContext('2d');
    if (!ctx) {
      return;
    }

    const def = this.mapReg.getDefinition(mapId);
    const scale = 1 / def.cellSize;
    const x = crater.x * scale;
    const y = crater.y * scale;
    const r = crater.radius * scale;
    const waterRow = Math.floor((this.waterLevelY > 0 ? this.waterLevelY : def.waterLevelY) * scale);

    ctx.save();
    if (crater.shape === 'vertical_beam') {
      const halfW = r * 0.62;
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000';
      ctx.fillRect(x - halfW, 0, halfW * 2, y);
      ctx.beginPath();
      ctx.ellipse(x, y, halfW, r * 1.15, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalCompositeOperation = 'source-atop';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(x - halfW, 0);
      ctx.lineTo(x - halfW, y);
      ctx.ellipse(x, y, halfW, r * 1.15, 0, Math.PI, 0, true);
      ctx.lineTo(x + halfW, 0);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalCompositeOperation = 'source-atop';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(x, y, r + 0.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Backfill newly exposed empty cells below waterLevelY with water tint & dashed ripples
    if (y + r >= waterRow) {
      ctx.globalCompositeOperation = 'destination-over';
      ctx.beginPath();
      ctx.rect(0, waterRow, off.width, off.height - waterRow);
      ctx.clip();

      ctx.fillStyle = 'rgba(2, 132, 199, 0.08)';
      ctx.fillRect(0, waterRow, off.width, off.height - waterRow);

      ctx.strokeStyle = 'rgba(2, 132, 199, 0.35)';
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 7]);
      ctx.beginPath();
      const firstRipple = waterRow + 4;
      for (let ry = firstRipple; ry < off.height; ry += 8) {
        ctx.moveTo(Math.max(0, x - r - 2), ry + 0.5);
        ctx.lineTo(Math.min(off.width, x + r + 2), ry + 0.5);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }
}
