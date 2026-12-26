import type { MatchSnapshotDTO, TeamMode } from '../core/MatchViews.js';
import type { AiDifficulty } from '../entities/Tank.js';
import type { MapId } from '../terrain/MapGenerator.js';
import type { TankId } from '../weapons/WeaponBehavior.js';

export const DEFAULT_SERVER_PORT = 3847;
export const MAX_ROOM_SLOTS = 8;

export interface LobbySlot {
  slotIndex: number;
  kind: 'open' | 'human' | 'ai';
  playerId?: string;
  name: string;
  tankId: TankId;
  team: number;
  aiDifficulty: AiDifficulty;
  ready: boolean;
  connected: boolean;
}

export interface RoomSummary {
  readonly roomId: string;
  readonly name: string;
  readonly hostName: string;
  readonly mapId: MapId;
  readonly teamMode: TeamMode;
  readonly phase: 'lobby' | 'battle';
  readonly humanCount: number;
  readonly aiCount: number;
  readonly maxSlots: number;
}

export interface RoomState {
  readonly roomId: string;
  readonly name: string;
  readonly hostPlayerId: string;
  readonly mapId: MapId;
  readonly teamMode: TeamMode;
  readonly phase: 'lobby' | 'battle';
  readonly slots: readonly LobbySlot[];
  readonly match: MatchSnapshotDTO | null;
}

export interface ServerInfo {
  port: number;
  tailscaleIps: string[];
  lanIps: string[];
  wsUrls: string[];
}
