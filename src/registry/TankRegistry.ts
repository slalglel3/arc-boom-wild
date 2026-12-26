import type { TankId } from '../engine/weapons/WeaponBehavior.js';
import type { TankModule } from './TankModule.js';
import { chameleonTankModule } from './tanks/chameleon.js';
import { crocodileTankModule } from './tanks/crocodile.js';
import { eagleTankModule } from './tanks/eagle.js';
import { elephantTankModule } from './tanks/elephant.js';
import { giraffeTankModule } from './tanks/giraffe.js';
import { leopardTankModule } from './tanks/leopard.js';
import { lionTankModule } from './tanks/lion.js';
import { moleTankModule } from './tanks/mole.js';
import { rhinocerosTankModule } from './tanks/rhinoceros.js';
import { sharkTankModule } from './tanks/shark.js';
import { turtleTankModule } from './tanks/turtle.js';
import { wolfTankModule } from './tanks/wolf.js';

export const SLOT_COLORS = [
  '#38bdf8', // Sky Blue
  '#fb7185', // Rose Red
  '#4ade80', // Emerald Green
  '#fbbf24', // Amber Gold
  '#c084fc', // Violet
  '#fb923c', // Tangerine
  '#2dd4bf', // Teal
  '#f472b6', // Pink
] as const;

export const TEAM_COLORS = [
  '#38bdf8', // Team A (Blue)
  '#fb7185', // Team B (Red)
  '#4ade80', // Team C (Green)
  '#fbbf24', // Team D (Gold)
] as const;

export const TEAM_NAMES = ['블루 팀', '레드 팀', '그린 팀', '골드 팀'] as const;

/**
 * Unified registry mapping canonical animal robot identifiers to cohesive TankModule descriptors.
 */
export class TankRegistry {
  private readonly modules = new Map<TankId, TankModule>();

  public register(mod: TankModule): void {
    this.modules.set(mod.id, mod);
  }

  public get(id: TankId): TankModule {
    const mod = this.modules.get(id);
    if (!mod) {
      throw new Error(`Unknown tank id: ${id}`);
    }
    return mod;
  }

  public has(id: string): id is TankId {
    return this.modules.has(id as TankId);
  }

  public list(): readonly TankModule[] {
    return Array.from(this.modules.values());
  }

  public listIds(): readonly TankId[] {
    return Array.from(this.modules.keys());
  }
}

export const tankRegistry = new TankRegistry();
tankRegistry.register(lionTankModule);
tankRegistry.register(giraffeTankModule);
tankRegistry.register(elephantTankModule);
tankRegistry.register(turtleTankModule);
tankRegistry.register(chameleonTankModule);
tankRegistry.register(leopardTankModule);
tankRegistry.register(eagleTankModule);
tankRegistry.register(rhinocerosTankModule);
tankRegistry.register(crocodileTankModule);
tankRegistry.register(wolfTankModule);
tankRegistry.register(moleTankModule);
tankRegistry.register(sharkTankModule);
