import { MIN_CLIMB_FEATURE_HEIGHT } from '../core/PhysicsConstants.js';
import { SeededRng } from '../core/SeededRng.js';
import { Crater } from '../entities/Crater.js';
import type { CraterDTO } from '../entities/Crater.js';
import type { IMapGenerator, MapId } from './MapGenerator.js';
import { MapRegistry, mapRegistry } from './MapRegistry.js';

export interface GroundProbe {
  readonly y: number;
  readonly grounded: boolean;
  readonly slopeDeg: number;
}

export interface SpawnPoint {
  readonly x: number;
  readonly y: number;
  readonly facing: 1 | -1;
}

export interface TerrainSnapshotDTO {
  readonly mapId: MapId;
  readonly seed: number;
  readonly craters: readonly CraterDTO[];
  readonly waterLevelY?: number;
}

/**
 * Read-only query surface for terrain inspection, excluding mutating methods such as `carveCrater`.
 */
export interface ReadonlyTerrainView {
  readonly mapId: MapId;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly cellSize: number;
  readonly cols: number;
  readonly rows: number;
  readonly waterLevelY: number;
  isSolidCell(cx: number, cy: number): boolean;
  isSolidWorld(wx: number, wy: number): boolean;
  isWaterWorld(wx: number, wy: number): boolean;
  findSurfaceBelow(wx: number, startWorldY: number): number | null;
  findTopSurface(wx: number): number | null;
  computeSlopeDeg(wx: number, footY: number): number;
  findGroundedY(
    wx: number,
    currentFootY: number,
    maxStepUpPx?: number,
    climbAngleDeg?: number,
    dir?: -1 | 1,
    stepRunPx?: number,
  ): GroundProbe;
  findWaterSpawnPosition(
    preferredX?: number,
    depthBelowWater?: number,
  ): { x: number; y: number } | null;
  getCraterCount(): number;
  getCraters(): readonly Crater[];
  getCellsView(): Readonly<Uint8Array>;
  serialize(): TerrainSnapshotDTO;
}

/**
 * Destructible 2D cell-mask terrain with deterministic generation, crater carving, and slope probing.
 */
export class TerrainMask implements ReadonlyTerrainView {
  private readonly cells: Uint8Array;
  private readonly craterList: Crater[];

  public readonly mapId: MapId;
  public readonly seed: number;
  public readonly width: number;
  public readonly height: number;
  public readonly cellSize: number;
  public readonly cols: number;
  public readonly rows: number;
  public readonly waterLevelY: number;

  private constructor(
    mapId: MapId,
    seed: number,
    width: number,
    height: number,
    cellSize: number,
    cols: number,
    rows: number,
    waterLevelY: number,
    cells: Uint8Array,
    craterList: Crater[],
  ) {
    this.mapId = mapId;
    this.seed = seed >>> 0;
    this.width = width;
    this.height = height;
    this.cellSize = cellSize;
    this.cols = cols;
    this.rows = rows;
    this.waterLevelY = waterLevelY;
    this.cells = cells;
    this.craterList = craterList;
  }

  public static create(generator: IMapGenerator, seed: number): TerrainMask {
    const def = generator.definition;
    const normalizedSeed = seed >>> 0;
    const cols = Math.floor(def.width / def.cellSize);
    const rows = Math.floor(def.height / def.cellSize);
    const cells = new Uint8Array(cols * rows);
    const rng = new SeededRng(normalizedSeed);
    generator.generate(cells, cols, rows, def.cellSize, rng);

    return new TerrainMask(
      def.id,
      normalizedSeed,
      def.width,
      def.height,
      def.cellSize,
      cols,
      rows,
      def.waterLevelY,
      cells,
      [],
    );
  }

  public static fromSnapshot(
    dto: TerrainSnapshotDTO,
    registry: MapRegistry = mapRegistry,
  ): TerrainMask {
    const generator = registry.get(dto.mapId);
    const base = TerrainMask.create(generator, dto.seed);
    const mask =
      dto.waterLevelY !== undefined && dto.waterLevelY !== base.waterLevelY
        ? new TerrainMask(
            base.mapId,
            base.seed,
            base.width,
            base.height,
            base.cellSize,
            base.cols,
            base.rows,
            dto.waterLevelY,
            new Uint8Array(base.cells),
            [],
          )
        : base;
    for (const craterDto of dto.craters) {
      mask.carveCrater(Crater.fromDTO(craterDto));
    }
    return mask;
  }

  public clone(): TerrainMask {
    return new TerrainMask(
      this.mapId,
      this.seed,
      this.width,
      this.height,
      this.cellSize,
      this.cols,
      this.rows,
      this.waterLevelY,
      new Uint8Array(this.cells),
      [...this.craterList],
    );
  }

  public serialize(): TerrainSnapshotDTO {
    return {
      mapId: this.mapId,
      seed: this.seed,
      craters: this.craterList.map((c) => c.toDTO()),
      waterLevelY: this.waterLevelY,
    };
  }

  public getCraterCount(): number {
    return this.craterList.length;
  }

  public getCraters(): readonly Crater[] {
    return [...this.craterList];
  }

  public getCellsView(): Readonly<Uint8Array> {
    return this.cells;
  }

  public isSolidCell(cx: number, cy: number): boolean {
    if (cx < 0 || cx >= this.cols || cy < 0 || cy >= this.rows) {
      return false;
    }
    return this.cells[cy * this.cols + cx] === 1;
  }

  public isSolidWorld(wx: number, wy: number): boolean {
    const cx = Math.floor(wx / this.cellSize);
    const cy = Math.floor(wy / this.cellSize);
    return this.isSolidCell(cx, cy);
  }

  public isWaterWorld(wx: number, wy: number): boolean {
    return wy >= this.waterLevelY && wy <= this.height && !this.isSolidWorld(wx, wy);
  }

  public carveCrater(crater: Crater): void {
    this.craterList.push(crater);
    if (crater.radius <= 0) {
      return;
    }

    if (crater.shape === 'vertical_beam') {
      const halfW = crater.radius * 0.62;
      const minCx = Math.max(0, Math.floor((crater.x - halfW) / this.cellSize));
      const maxCx = Math.min(this.cols - 1, Math.ceil((crater.x + halfW) / this.cellSize));
      const maxCy = Math.min(
        this.rows - 1,
        Math.ceil((crater.y + crater.radius * 1.15) / this.cellSize),
      );
      for (let cy = 0; cy <= maxCy; cy++) {
        for (let cx = minCx; cx <= maxCx; cx++) {
          const dx = Math.abs(cx * this.cellSize - crater.x);
          const wy = cy * this.cellSize;
          if (wy <= crater.y) {
            if (dx <= halfW) {
              this.cells[cy * this.cols + cx] = 0;
            }
          } else {
            const dy = wy - crater.y;
            if ((dx / halfW) ** 2 + (dy / (crater.radius * 1.15)) ** 2 <= 1) {
              this.cells[cy * this.cols + cx] = 0;
            }
          }
        }
      }
      return;
    }

    const rSq = crater.radius * crater.radius;
    const minCx = Math.max(0, Math.floor((crater.x - crater.radius) / this.cellSize));
    const maxCx = Math.min(this.cols - 1, Math.ceil((crater.x + crater.radius) / this.cellSize));
    const minCy = Math.max(0, Math.floor((crater.y - crater.radius) / this.cellSize));
    const maxCy = Math.min(this.rows - 1, Math.ceil((crater.y + crater.radius) / this.cellSize));

    for (let cy = minCy; cy <= maxCy; cy++) {
      const wy = cy * this.cellSize;
      const dy = wy - crater.y;
      for (let cx = minCx; cx <= maxCx; cx++) {
        const wx = cx * this.cellSize;
        const dx = wx - crater.x;
        if (dx * dx + dy * dy <= rSq) {
          this.cells[cy * this.cols + cx] = 0;
        }
      }
    }
  }

  public findSurfaceBelow(wx: number, startWorldY: number): number | null {
    const cx = Math.floor(wx / this.cellSize);
    if (cx < 0 || cx >= this.cols) {
      return null;
    }
    const startCy = Math.max(0, Math.floor(startWorldY / this.cellSize));
    for (let cy = startCy; cy < this.rows; cy++) {
      if (this.cells[cy * this.cols + cx] === 1) {
        return cy * this.cellSize;
      }
    }
    return null;
  }

  public findTopSurface(wx: number): number | null {
    return this.findSurfaceBelow(wx, 0);
  }

  public computeSlopeDeg(wx: number, footY: number): number {
    const leftY = this.findSurfaceBelow(wx - 10, Math.max(0, footY - 26));
    const rightY = this.findSurfaceBelow(wx + 10, Math.max(0, footY - 26));
    if (leftY === null || rightY === null) {
      return 0;
    }
    const dy = rightY - leftY;
    return (Math.atan2(dy, 20) * 180) / Math.PI;
  }

  public findGroundedY(
    wx: number,
    currentFootY: number,
    maxStepUpPx = 18,
    climbAngleDeg = 90,
    dir: -1 | 1 = 1,
    stepRunPx = 4,
  ): GroundProbe {
    if (wx < 12 || wx > this.width - 12) {
      return { y: currentFootY, grounded: false, slopeDeg: 0 };
    }
    const tanMax = climbAngleDeg >= 89 ? 999 : Math.tan((climbAngleDeg * Math.PI) / 180);
    // Allow probing high enough for tank treads to clear small surface bumps/pebbles <= MIN_CLIMB_FEATURE_HEIGHT
    const searchUp = Math.max(maxStepUpPx, MIN_CLIMB_FEATURE_HEIGHT + 4);
    const probeStart = Math.max(0, currentFootY - searchUp);

    // Reject immediately if solid rock blocks upper tread/hull clearance (wall/overhang)
    if (this.isSolidWorld(wx, probeStart)) {
      return { y: currentFootY, grounded: false, slopeDeg: 0 };
    }

    const surfaceY = this.findSurfaceBelow(wx, probeStart);
    if (surfaceY === null) {
      return { y: currentFootY, grounded: false, slopeDeg: 0 };
    }

    // Require clear air directly above landing surface and hull headroom
    if (
      (surfaceY >= this.cellSize && this.isSolidWorld(wx, surfaceY - this.cellSize)) ||
      (surfaceY >= 14 && this.isSolidWorld(wx, surfaceY - 14)) ||
      (surfaceY >= 22 && this.isSolidWorld(wx, surfaceY - 22))
    ) {
      return { y: currentFootY, grounded: false, slopeDeg: 0 };
    }

    // Uphill climb slope verification: small bumps/pebbles (<= MIN_CLIMB_FEATURE_HEIGHT) are rolled over;
    // taller terrain features strictly enforce tank climbAngleDeg
    if (climbAngleDeg < 89 && surfaceY < currentFootY) {
      const stepRise = currentFootY - surfaceY;
      let peakAheadRise = stepRise;
      const lookProbeY = Math.max(0, currentFootY - Math.max(searchUp + 18, 36));
      const lookOffsets = [6, 12, 16];

      for (const offset of lookOffsets) {
        const lx = wx + dir * offset;
        if (lx < 12 || lx > this.width - 12) {
          continue;
        }
        if (
          this.isSolidWorld(lx, lookProbeY) &&
          this.isSolidWorld(lx, Math.max(0, currentFootY - 14))
        ) {
          return { y: currentFootY, grounded: false, slopeDeg: 0 };
        }
        const lookSurface = this.findSurfaceBelow(lx, lookProbeY);
        if (lookSurface !== null) {
          const localRise = currentFootY - lookSurface;
          if (localRise > peakAheadRise) {
            peakAheadRise = localRise;
          }
          const localRun = stepRunPx + offset;
          if (localRise > MIN_CLIMB_FEATURE_HEIGHT && localRise > localRun * tanMax + 2) {
            return { y: currentFootY, grounded: false, slopeDeg: 0 };
          }
        }
      }

      if (peakAheadRise > MIN_CLIMB_FEATURE_HEIGHT && stepRise > stepRunPx * tanMax + 2.5) {
        return { y: currentFootY, grounded: false, slopeDeg: 0 };
      }
    }

    if (surfaceY <= currentFootY + MIN_CLIMB_FEATURE_HEIGHT) {
      return {
        y: surfaceY,
        grounded: true,
        slopeDeg: this.computeSlopeDeg(wx, surfaceY),
      };
    }
    return { y: currentFootY, grounded: false, slopeDeg: 0 };
  }

  public findSpawnPositions(count: number): SpawnPoint[] {
    if (count <= 0) {
      return [];
    }

    const candidates: Array<{ x: number; y: number }> = [];
    for (let wx = 160; wx <= this.width - 160; wx += 22) {
      const y = this.findSurfaceBelow(wx, 120);
      if (y !== null && y < this.height - 95) {
        const solidDeep =
          this.isSolidWorld(wx - 10, y + 18) &&
          this.isSolidWorld(wx + 10, y + 18) &&
          this.isSolidWorld(wx, y + 26);
        if (solidDeep) {
          candidates.push({ x: wx, y });
        }
      }
    }

    if (candidates.length === 0) {
      return Array.from({ length: count }, (_, i) => ({
        x: 240 + i * 220,
        y: 500,
        facing: i % 2 === 0 ? 1 : -1,
      }));
    }

    const chosen: SpawnPoint[] = [];
    const step = Math.max(1, Math.floor(candidates.length / Math.max(1, count)));

    for (let i = 0; i < count; i++) {
      const targetIdx = Math.min(
        candidates.length - 1,
        Math.floor(((i + 0.5) / count) * candidates.length),
      );
      let pick = candidates[targetIdx]!;
      for (let offset = 0; offset < candidates.length; offset++) {
        const probe = candidates[(targetIdx + offset) % candidates.length]!;
        if (chosen.every((c) => Math.abs(c.x - probe.x) >= Math.min(130, step * 16))) {
          pick = probe;
          break;
        }
      }
      chosen.push({
        x: pick.x,
        y: pick.y,
        facing: pick.x < this.width / 2 ? 1 : -1,
      });
    }

    const rng = new SeededRng(this.seed ^ 0x9e3779b9);
    for (let i = chosen.length - 1; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      const tmp = chosen[i]!;
      chosen[i] = chosen[j]!;
      chosen[j] = tmp;
    }

    return chosen;
  }

  /**
   * Finds a clear submerged spawn point inside a valid water basin, excluding map edge voids.
   * Returns null when no suitable water pocket exists so callers can fall back to land spawn.
   */
  public findWaterSpawnPosition(
    preferredX?: number,
    depthBelowWater = 28,
  ): { x: number; y: number } | null {
    const edgeMargin = 90;
    const minX = edgeMargin;
    const maxX = this.width - edgeMargin;
    if (minX > maxX || this.waterLevelY > this.height - 24) {
      return null;
    }

    const targetDepth = Math.max(0, depthBelowWater);
    const wy = Math.max(
      this.waterLevelY,
      Math.min(this.height - 24, this.waterLevelY + targetDepth),
    );
    if (wy > this.height - 16) {
      return null;
    }

    const headY1 = Math.max(0, wy - 10);
    const headY2 = Math.max(0, wy - 18);
    const floorY = Math.min(this.height - 1, wy + 12);

    const isClear = (wx: number): boolean => {
      if (wx < minX || wx > maxX) {
        return false;
      }
      if (this.isSolidWorld(wx, wy) || !this.isWaterWorld(wx, wy)) {
        return false;
      }
      if (
        this.isSolidWorld(wx, headY1) ||
        this.isSolidWorld(wx, headY2) ||
        this.isSolidWorld(wx, floorY)
      ) {
        return false;
      }
      for (const dx of [-18, -9, 9, 18]) {
        const sx = wx + dx;
        if (
          sx < minX ||
          sx > maxX ||
          this.isSolidWorld(sx, wy) ||
          !this.isWaterWorld(sx, wy) ||
          this.isSolidWorld(sx, headY1)
        ) {
          return false;
        }
      }
      return true;
    };

    const startX = Math.max(
      minX,
      Math.min(maxX, preferredX !== undefined ? preferredX : this.width / 2),
    );
    if (isClear(startX)) {
      return { x: startX, y: wy };
    }

    const step = 12;
    const maxOffset = Math.max(startX - minX, maxX - startX);
    for (let offset = step; offset <= maxOffset; offset += step) {
      const rightX = startX + offset;
      if (rightX <= maxX && isClear(rightX)) {
        return { x: rightX, y: wy };
      }
      const leftX = startX - offset;
      if (leftX >= minX && isClear(leftX)) {
        return { x: leftX, y: wy };
      }
    }

    return null;
  }
}
