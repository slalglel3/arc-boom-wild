import type { MapId } from '../engine/terrain/MapGenerator.js';
import { MapRegistry, mapRegistry } from '../engine/terrain/MapRegistry.js';
import type { TankId } from '../engine/weapons/WeaponBehavior.js';
import { TankRegistry, tankRegistry } from '../registry/TankRegistry.js';

export interface LoadedTankSprites {
  readonly side: HTMLImageElement;
  readonly quarter: HTMLImageElement;
}

export interface LoadedPropSprites {
  readonly proj_cannonball: HTMLImageElement;
  readonly proj_carrot: HTMLImageElement;
  readonly proj_bio: HTMLImageElement;
  readonly proj_plasma: HTMLImageElement;
}

export interface LoadedAssets {
  readonly tanks: Readonly<Record<TankId, LoadedTankSprites>>;
  readonly backgrounds: Readonly<Record<MapId, HTMLImageElement>>;
  readonly props: LoadedPropSprites;
}

const PROP_ASSET_URLS: Readonly<Record<keyof LoadedPropSprites, string>> = {
  proj_cannonball: '/assets/props/proj_cannonball.png',
  proj_carrot: '/assets/props/proj_carrot.png',
  proj_bio: '/assets/props/proj_bio.png',
  proj_plasma: '/assets/props/proj_plasma.png',
};

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(img);
    img.src = src;
  });
}

/**
 * Dynamically discovers and caches tank sprites, map backgrounds, and projectile props
 * from TankRegistry and MapRegistry.
 */
export class AssetStore {
  private readonly tankReg: TankRegistry;
  private readonly mapReg: MapRegistry;
  private loadedAssets: LoadedAssets | null = null;
  private loadingPromise: Promise<LoadedAssets> | null = null;

  constructor(tanksReg: TankRegistry = tankRegistry, mapsReg: MapRegistry = mapRegistry) {
    this.tankReg = tanksReg;
    this.mapReg = mapsReg;
  }

  public isLoaded(): boolean {
    return this.loadedAssets !== null;
  }

  public getAssets(): LoadedAssets | null {
    return this.loadedAssets;
  }

  public loadAll(): Promise<LoadedAssets> {
    if (this.loadedAssets) {
      return Promise.resolve(this.loadedAssets);
    }
    if (this.loadingPromise) {
      return this.loadingPromise;
    }

    this.loadingPromise = this.fetchAllAssets().then((assets) => {
      this.loadedAssets = assets;
      return assets;
    });

    return this.loadingPromise;
  }

  private async fetchAllAssets(): Promise<LoadedAssets> {
    const tankModules = this.tankReg.list();
    const mapDefs = this.mapReg.listDefinitions();

    const [tankEntries, bgEntries, projCannonball, projCarrot, projBio, projPlasma] =
      await Promise.all([
        Promise.all(
          tankModules.map(async (mod) => {
            const [quarter, side] = await Promise.all([
              loadImage(mod.sprites.quarterAsset),
              loadImage(mod.sprites.sideAsset),
            ]);
            return [mod.id, { quarter, side }] as const;
          }),
        ),
        Promise.all(
          mapDefs.map(async (def) => {
            const img = await loadImage(def.bgAsset);
            return [def.id, img] as const;
          }),
        ),
        loadImage(PROP_ASSET_URLS.proj_cannonball),
        loadImage(PROP_ASSET_URLS.proj_carrot),
        loadImage(PROP_ASSET_URLS.proj_bio),
        loadImage(PROP_ASSET_URLS.proj_plasma),
      ]);

    return {
      tanks: Object.fromEntries(tankEntries) as Record<TankId, LoadedTankSprites>,
      backgrounds: Object.fromEntries(bgEntries) as Record<MapId, HTMLImageElement>,
      props: {
        proj_cannonball: projCannonball,
        proj_carrot: projCarrot,
        proj_bio: projBio,
        proj_plasma: projPlasma,
      },
    };
  }
}
