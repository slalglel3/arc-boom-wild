export type CraterShape = 'circle' | 'vertical_beam';

export interface CraterDTO {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly shape: CraterShape;
}

/**
 * Immutable crater value object representing terrain destruction.
 */
export class Crater {
  public readonly x: number;
  public readonly y: number;
  public readonly radius: number;
  public readonly shape: CraterShape;

  constructor(x: number, y: number, radius: number, shape: CraterShape = 'circle') {
    this.x = x;
    this.y = y;
    this.radius = radius;
    this.shape = shape;
  }

  public toDTO(): CraterDTO {
    return {
      x: this.x,
      y: this.y,
      radius: this.radius,
      shape: this.shape,
    };
  }

  public static fromDTO(dto: CraterDTO): Crater {
    return new Crater(dto.x, dto.y, dto.radius, dto.shape ?? 'circle');
  }
}
