import type { Vec2 } from '../core/PhysicsConstants.js';
import type { ReadonlyTerrainView } from '../terrain/TerrainMask.js';
import type { CombatantTargetView } from '../weapons/WeaponBehavior.js';

export interface WolfPupDTO {
  readonly id: string;
  readonly ownerSlotIndex: number;
  readonly team: number;
  readonly x: number;
  readonly y: number;
  readonly facing: 1 | -1;
  readonly turnsRemaining: number;
}

/**
 * Summoned Wolf Pup companion entity that marches away from its owner each turn,
 * detonates on enemy contact, and expires after its turn counter reaches zero.
 */
export class WolfPup {
  public readonly id: string;
  public readonly ownerSlotIndex: number;
  public readonly team: number;
  private x: number;
  private y: number;
  private facing: 1 | -1;
  private turnsRemaining: number;

  constructor(params: {
    id: string;
    ownerSlotIndex: number;
    team: number;
    x: number;
    y: number;
    facing: 1 | -1;
    turnsRemaining?: number;
  }) {
    this.id = params.id;
    this.ownerSlotIndex = params.ownerSlotIndex;
    this.team = params.team;
    this.x = params.x;
    this.y = params.y;
    this.facing = params.facing;
    this.turnsRemaining = params.turnsRemaining ?? 5;
  }

  public getPosition(): Readonly<Vec2> {
    return { x: this.x, y: this.y };
  }

  public setPosition(x: number, y: number): void {
    this.x = x;
    this.y = y;
  }

  public getFacing(): 1 | -1 {
    return this.facing;
  }

  public getTurnsRemaining(): number {
    return this.turnsRemaining;
  }

  public getOwnerSlotIndex(): number {
    return this.ownerSlotIndex;
  }

  public getTeam(): number {
    return this.team;
  }

  public moveAwayFrom(ownerX: number, terrain: ReadonlyTerrainView, stepPx = 18): boolean {
    const dir: 1 | -1 = this.x >= ownerX ? 1 : -1;
    this.facing = dir;
    const nextX = Math.max(24, Math.min(terrain.width - 24, this.x + dir * stepPx));
    const probe = terrain.findGroundedY(nextX, this.y, 18, 65, dir, stepPx);
    if (probe.grounded) {
      this.x = nextX;
      this.y = probe.y;
      return true;
    }

    const dropSurface = terrain.findSurfaceBelow(nextX, Math.max(0, this.y - 6));
    if (dropSurface !== null && dropSurface < terrain.height - 12 && !terrain.isWaterWorld(nextX, dropSurface)) {
      this.x = nextX;
      this.y = dropSurface;
      return true;
    }

    return false;
  }

  public findContactEnemy<T extends CombatantTargetView>(
    tanks: readonly T[],
    radius = 22,
  ): T | null {
    for (const tank of tanks) {
      if (!tank.alive || tank.team === this.team || tank.burrowed) {
        continue;
      }
      const center = tank.getCenter();
      const dist = Math.hypot(center.x - this.x, center.y - (this.y - 10));
      if (dist <= radius + tank.bodyRadius) {
        return tank;
      }
    }
    return null;
  }

  public decrementTurn(): number {
    this.turnsRemaining = Math.max(0, this.turnsRemaining - 1);
    return this.turnsRemaining;
  }

  public toDTO(): WolfPupDTO {
    return {
      id: this.id,
      ownerSlotIndex: this.ownerSlotIndex,
      team: this.team,
      x: this.x,
      y: this.y,
      facing: this.facing,
      turnsRemaining: this.turnsRemaining,
    };
  }

  public static fromDTO(dto: WolfPupDTO): WolfPup {
    return new WolfPup({
      id: dto.id,
      ownerSlotIndex: dto.ownerSlotIndex,
      team: dto.team,
      x: dto.x,
      y: dto.y,
      facing: dto.facing,
      turnsRemaining: dto.turnsRemaining,
    });
  }
}
