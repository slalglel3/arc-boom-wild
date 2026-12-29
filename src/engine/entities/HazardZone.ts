export interface HazardZoneDTO {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly damagePerTurn: number;
  readonly turnsRemaining: number;
  readonly ownerSlotIndex: number;
  readonly color: string;
}

/**
 * Persistent ground hazard zone (acid or napalm) that damages tanks within its radius at turn end.
 */
export class HazardZone {
  public readonly id: string;
  public readonly x: number;
  private _y: number;
  public readonly radius: number;
  public readonly damagePerTurn: number;
  public readonly ownerSlotIndex: number;
  public readonly color: string;
  private turnsRemaining: number;

  constructor(dto: HazardZoneDTO) {
    this.id = dto.id;
    this.x = dto.x;
    this._y = dto.y;
    this.radius = dto.radius;
    this.damagePerTurn = dto.damagePerTurn;
    this.turnsRemaining = dto.turnsRemaining;
    this.ownerSlotIndex = dto.ownerSlotIndex;
    this.color = dto.color;
  }

  public get y(): number {
    return this._y;
  }

  public setY(nextY: number): void {
    this._y = nextY;
  }

  public containsPoint(x: number, y: number, bodyPadding = 0): boolean {
    return Math.hypot(x - this.x, y - this._y) <= this.radius + bodyPadding;
  }

  public decrementTurn(): boolean {
    this.turnsRemaining -= 1;
    return this.turnsRemaining > 0;
  }

  public getTurnsRemaining(): number {
    return this.turnsRemaining;
  }

  public toDTO(): HazardZoneDTO {
    return {
      id: this.id,
      x: this.x,
      y: this._y,
      radius: this.radius,
      damagePerTurn: this.damagePerTurn,
      turnsRemaining: this.turnsRemaining,
      ownerSlotIndex: this.ownerSlotIndex,
      color: this.color,
    };
  }

  public static fromDTO(dto: HazardZoneDTO): HazardZone {
    return new HazardZone(dto);
  }
}
