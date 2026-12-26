import type { HazardZoneDTO } from '../entities/HazardZone.js';
import type { LiveProjectileView } from '../entities/Projectile.js';
import type { ReadonlyTankView, TankSnapshotDTO } from '../entities/Tank.js';
import type { WolfPupDTO } from '../entities/WolfPup.js';
import type { MapId } from '../terrain/MapGenerator.js';
import type { TerrainMask, TerrainSnapshotDTO } from '../terrain/TerrainMask.js';
import type { ImpactOutcome, ProjectileSeed, WeaponSlot } from '../weapons/WeaponBehavior.js';

export type TeamMode = 'ffa' | 'teams2' | 'teams3' | 'teams4';
export type MatchPhase = 'aiming' | 'resolving' | 'gameover';

export interface TurnLaunchPayload {
  readonly turnNumber: number;
  readonly shooterSlotIndex: number;
  readonly shooterPreX: number;
  readonly shooterPreY: number;
  readonly shooterPreSlopeDeg: number;
  readonly weaponSlot: WeaponSlot;
  readonly power: number;
  readonly angleDeg: number;
  readonly facing: 1 | -1;
  readonly projectiles: readonly ProjectileSeed[];
  readonly windUsed: number;
  readonly suddenDeathActive: boolean;
  readonly shooterLastPower: number;
}

export interface TurnResolution {
  readonly turnNumber: number;
  readonly shooterSlotIndex: number;
  readonly shooterPreX: number;
  readonly shooterPreY: number;
  readonly shooterPreSlopeDeg: number;
  readonly weaponSlot: WeaponSlot;
  readonly power: number;
  readonly angleDeg: number;
  readonly facing: 1 | -1;
  readonly projectiles: readonly ProjectileSeed[];
  readonly impacts: readonly ImpactOutcome[];
  readonly windUsed: number;
  readonly nextWind: number;
  readonly suddenDeathActive: boolean;
}

export interface MatchSnapshotDTO {
  readonly seed: number;
  readonly rngState: number;
  readonly mapId: MapId;
  readonly teamMode: TeamMode;
  readonly turnNumber: number;
  readonly wind: number;
  readonly suddenDeath: boolean;
  readonly activeSlotIndex: number | null;
  readonly phase: MatchPhase;
  readonly turnTimeLeftSec: number;
  readonly terrain: TerrainSnapshotDTO;
  readonly combatants: readonly TankSnapshotDTO[];
  readonly hazards: readonly HazardZoneDTO[];
  readonly summons: readonly WolfPupDTO[];
  readonly winnerTeam: number | null;
  readonly winnerLabel: string | null;
}

export interface ReadonlyMatchView {
  readonly seed: number;
  readonly mapId: MapId;
  readonly teamMode: TeamMode;
  readonly turnNumber: number;
  readonly wind: number;
  readonly suddenDeath: boolean;
  readonly activeSlotIndex: number | null;
  readonly phase: MatchPhase;
  readonly turnTimeLeftSec: number;
  readonly terrain: TerrainMask;
  readonly combatants: readonly ReadonlyTankView[];
  readonly hazards: readonly HazardZoneDTO[];
  readonly summons: readonly WolfPupDTO[];
  readonly liveProjectiles: readonly LiveProjectileView[];
  readonly winnerTeam: number | null;
  readonly winnerLabel: string | null;
}
