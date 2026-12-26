import type { IMapGenerator, MapDefinition, MapId } from './MapGenerator.js';
import { SkyCitadelGenerator } from './generators/SkyCitadelGenerator.js';
import { SunsetCanyonGenerator } from './generators/SunsetCanyonGenerator.js';
import { VolcanoGenerator } from './generators/VolcanoGenerator.js';

/**
 * Registry mapping map identifiers to procedural terrain generators.
 */
export class MapRegistry {
  private readonly generators = new Map<MapId, IMapGenerator>();

  public register(gen: IMapGenerator): void {
    this.generators.set(gen.definition.id, gen);
  }

  public get(id: MapId): IMapGenerator {
    const gen = this.generators.get(id);
    if (!gen) {
      throw new Error(`Unknown map id: ${id}`);
    }
    return gen;
  }

  public getDefinition(id: MapId): MapDefinition {
    return this.get(id).definition;
  }

  public listDefinitions(): readonly MapDefinition[] {
    return Array.from(this.generators.values(), (gen) => gen.definition);
  }

  public listIds(): readonly MapId[] {
    return Array.from(this.generators.keys());
  }
}

export const mapRegistry = new MapRegistry();
mapRegistry.register(new SkyCitadelGenerator());
mapRegistry.register(new VolcanoGenerator());
mapRegistry.register(new SunsetCanyonGenerator());

export default mapRegistry;
