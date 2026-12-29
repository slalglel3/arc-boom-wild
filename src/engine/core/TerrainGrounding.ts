import type { HazardZone } from '../entities/HazardZone.js';
import type { WolfPup } from '../entities/WolfPup.js';
import type { ReadonlyTerrainView } from '../terrain/TerrainMask.js';

export const WATER_DROWN_DEPTH_PX = 12;
export const ABYSS_MARGIN_PX = 12;
export const HAZARD_ABYSS_MARGIN_PX = 8;

export interface GroundProbeResult {
  readonly kind: 'solid' | 'water' | 'void';
  readonly y: number;
}

export interface SettleHazardZonesResult {
  readonly active: HazardZone[];
  readonly removedIds: string[];
}

export interface SettleWolfPupsResult {
  readonly active: WolfPup[];
  readonly fallenIds: string[];
}

export interface SettleAmbientPropsResult {
  readonly hazards: SettleHazardZonesResult;
  readonly pups: SettleWolfPupsResult;
}

/**
 * Shared ground/water/void classification below `(x, y)` using canonical map thresholds.
 */
export function probeGroundBelow(
  terrain: ReadonlyTerrainView,
  x: number,
  y: number,
  probeOffsetY = 6,
): GroundProbeResult {
  if (x < 0 || x > terrain.width || y > terrain.height - ABYSS_MARGIN_PX) {
    return { kind: 'void', y: terrain.height + 30 };
  }

  const waterLine = terrain.waterLevelY + WATER_DROWN_DEPTH_PX;
  const surface = terrain.findSurfaceBelow(x, Math.max(0, y - probeOffsetY));

  if (surface !== null && surface < terrain.height - ABYSS_MARGIN_PX) {
    if (surface >= waterLine && terrain.isWaterWorld(x, waterLine)) {
      return { kind: 'water', y: waterLine };
    }
    return { kind: 'solid', y: surface };
  }

  if (terrain.isWaterWorld(x, waterLine)) {
    return { kind: 'water', y: waterLine };
  }

  return { kind: 'void', y: terrain.height + 30 };
}

/**
 * Re-grounds hazard zones after terrain destruction and removes zones that fall into water or abyss.
 */
export function settleHazardZones(
  zones: readonly HazardZone[],
  terrain: ReadonlyTerrainView,
): SettleHazardZonesResult {
  const active: HazardZone[] = [];
  const removedIds: string[] = [];

  for (const zone of zones) {
    const probe = probeGroundBelow(terrain, zone.x, zone.y, 0);
    if (
      probe.kind !== 'solid' ||
      probe.y >= terrain.height - HAZARD_ABYSS_MARGIN_PX ||
      probe.y >= terrain.waterLevelY ||
      terrain.isWaterWorld(zone.x, probe.y)
    ) {
      removedIds.push(zone.id);
      continue;
    }

    zone.setY(probe.y);
    active.push(zone);
  }

  return { active, removedIds };
}

/**
 * Re-grounds wolf pups after terrain destruction and flags pups that fall into water or abyss.
 */
export function settleWolfPups(
  pups: readonly WolfPup[],
  terrain: ReadonlyTerrainView,
): SettleWolfPupsResult {
  const active: WolfPup[] = [];
  const fallenIds: string[] = [];

  for (const pup of pups) {
    const pos = pup.getPosition();
    const probe = probeGroundBelow(terrain, pos.x, pos.y, 0);
    if (
      probe.kind !== 'solid' ||
      probe.y >= terrain.height - ABYSS_MARGIN_PX ||
      terrain.isWaterWorld(pos.x, probe.y)
    ) {
      fallenIds.push(pup.id);
      continue;
    }

    pup.setPosition(pos.x, probe.y);
    active.push(pup);
  }

  return { active, fallenIds };
}

/**
 * Re-grounds all ambient ground props (hazard zones and wolf pups) against the current terrain mask.
 */
export function settleAmbientProps(
  terrain: ReadonlyTerrainView,
  hazards: readonly HazardZone[],
  pups: readonly WolfPup[],
): SettleAmbientPropsResult {
  return {
    hazards: settleHazardZones(hazards, terrain),
    pups: settleWolfPups(pups, terrain),
  };
}
