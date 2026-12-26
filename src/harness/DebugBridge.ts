import type { DomainEvent } from '../engine/core/DomainEvents.js';
import type { Vec2 } from '../engine/core/PhysicsConstants.js';
import type { MuzzlePose, ReadonlyTankView } from '../engine/entities/Tank.js';
import type { WolfPupDTO } from '../engine/entities/WolfPup.js';
import type { MapId } from '../engine/terrain/MapGenerator.js';
import { mapRegistry } from '../engine/terrain/MapRegistry.js';
import type { TankId, WeaponSlot } from '../engine/weapons/WeaponBehavior.js';
import { tankRegistry } from '../registry/TankRegistry.js';
import type { CameraMode, CameraState } from '../renderer/CameraController.js';
import type { DebugOverlayConfig } from '../renderer/DebugOverlayRenderer.js';
import { resolveTankCenter, resolveTankMuzzle } from '../renderer/TankRenderer.js';
import type { ObjectSandboxHost, ScenarioOptions } from './ObjectSandboxHost.js';

export interface InspectedTankView extends ReadonlyTankView {
  readonly center: Readonly<Vec2>;
  readonly muzzle: MuzzlePose;
  readonly slope: number;
}

export interface InspectedTerrain {
  readonly mapId: MapId;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly craterCount: number;
}

export interface UiRectSnapshot {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface InspectedUiElements {
  readonly topHudRect: UiRectSnapshot;
  readonly bottomPanelRect: UiRectSnapshot;
  readonly hasImages: number;
}

export interface ArcBoomDebugApi {
  readonly target: 'android' | 'web';
  loadScenario(opts?: ScenarioOptions): void;
  inspectTanks(): readonly InspectedTankView[];
  inspectSummons(): readonly WolfPupDTO[];
  inspectTerrain(): InspectedTerrain | null;
  inspectCamera(): CameraState;
  inspectEvents(): readonly DomainEvent[];
  inspectUiElements(): InspectedUiElements;
  inspectUiBounds(): InspectedUiElements;
  listRegisteredTanks(): readonly TankId[];
  listRegisteredMaps(): readonly MapId[];
  setDebugOverlay(patch: Partial<DebugOverlayConfig>): void;
  setCameraMode(mode: CameraMode): void;
  snapCamera(): void;
  move(dir: -1 | 1, dtSec: number): void;
  aim(
    slotIndex: number,
    updates: { facing?: 1 | -1; aimAngleDeg?: number; weaponSlot?: WeaponSlot },
  ): void;
  fire(params: { power: number; angleDeg: number; facing: 1 | -1; weaponSlot: WeaponSlot }): void;
  executeTrait(): void;
  pass(): void;
  connectOnline(wsUrl: string, playerName?: string): Promise<void>;
  disconnectOnline(): void;
}

declare global {
  interface Window {
    __ARC_BOOM__?: ArcBoomDebugApi;
  }
}

function toRectSnapshot(el: HTMLElement): UiRectSnapshot {
  const rect = el.getBoundingClientRect();
  return {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    left: rect.left,
  };
}

/**
 * Exposes `window.__ARC_BOOM__` programmatic verification API backed by ObjectSandboxHost.
 */
export class DebugBridge {
  private readonly host: ObjectSandboxHost;
  private readonly target: 'android' | 'web';
  private attached = false;

  constructor(host: ObjectSandboxHost, target: 'android' | 'web') {
    this.host = host;
    this.target = target;
  }

  public attach(): ArcBoomDebugApi {
    const inspectUi = (): InspectedUiElements => ({
      topHudRect: toRectSnapshot(this.host.getTopHudElement()),
      bottomPanelRect: toRectSnapshot(this.host.getBottomPanelElement()),
      hasImages: typeof document !== 'undefined' ? document.querySelectorAll('img').length : 0,
    });

    const api: ArcBoomDebugApi = {
      target: this.target,
      loadScenario: (opts?: ScenarioOptions): void => {
        this.host.loadScenario(opts);
      },
      inspectTanks: (): readonly InspectedTankView[] => {
        const view = this.host.getSession().getReadView();
        if (!view) {
          return [];
        }
        return view.combatants.map((c) => {
          const chassis = tankRegistry.get(c.tankId).chassis;
          const center = resolveTankCenter(c);
          const muzzle = resolveTankMuzzle(c, chassis);
          return {
            ...c,
            center,
            muzzle,
            slope: c.slopeDeg,
          };
        });
      },
      inspectSummons: (): readonly WolfPupDTO[] => {
        const view = this.host.getSession().getReadView();
        return view ? view.summons : [];
      },
      inspectTerrain: (): InspectedTerrain | null => {
        const view = this.host.getSession().getReadView();
        if (!view) {
          return null;
        }
        return {
          mapId: view.mapId,
          seed: view.seed,
          width: view.terrain.width,
          height: view.terrain.height,
          craterCount: view.terrain.getCraters().length,
        };
      },
      inspectCamera: (): CameraState => {
        return this.host.getRenderer().getCameraController().getState();
      },
      inspectEvents: (): readonly DomainEvent[] => {
        return this.host.getRecentEvents();
      },
      inspectUiElements: inspectUi,
      inspectUiBounds: inspectUi,
      listRegisteredTanks: (): readonly TankId[] => {
        return tankRegistry.listIds();
      },
      listRegisteredMaps: (): readonly MapId[] => {
        return mapRegistry.listIds();
      },
      setDebugOverlay: (patch: Partial<DebugOverlayConfig>): void => {
        this.host.setDebugOverlayConfig(patch);
      },
      setCameraMode: (mode: CameraMode): void => {
        this.host.setCameraMode(mode);
      },
      snapCamera: (): void => {
        this.host.getRenderer().snapCameraToActive();
      },
      move: (dir: -1 | 1, dtSec: number): void => {
        this.host.getSession().move(dir, dtSec);
      },
      aim: (
        slotIndex: number,
        updates: { facing?: 1 | -1; aimAngleDeg?: number; weaponSlot?: WeaponSlot },
      ): void => {
        this.host.getSession().updateAim(slotIndex, updates);
      },
      fire: (params: {
        power: number;
        angleDeg: number;
        facing: 1 | -1;
        weaponSlot: WeaponSlot;
      }): void => {
        this.host.getSession().fire(params);
      },
      executeTrait: (): void => {
        this.host.getSession().executeTrait();
      },
      pass: (): void => {
        this.host.getSession().passTurn();
      },
      connectOnline: (wsUrl: string, playerName?: string): Promise<void> => {
        return this.host.connectOnline(wsUrl, playerName);
      },
      disconnectOnline: (): void => {
        this.host.disconnectOnline();
      },
    };

    if (typeof window !== 'undefined') {
      window.__ARC_BOOM__ = api;
      this.attached = true;
    }

    return api;
  }

  public dispose(): void {
    if (!this.attached) {
      return;
    }
    this.attached = false;
    if (typeof window !== 'undefined') {
      delete window.__ARC_BOOM__;
    }
  }
}
