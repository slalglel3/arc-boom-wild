import { BaseAnimalTrait } from '../AnimalTrait.js';

/**
 * Giraffe chassis gains extended aim elevation (90 deg), high climb angle (78 deg),
 * and elevated barrel pivot offset (y: -36) configured in its module spec.
 */
export class GiraffeTrait extends BaseAnimalTrait {
  public readonly id = 'giraffe' as const;
  public readonly mode = 'passive' as const;
  public readonly label = 'HIGH';
}

export const giraffeTrait = new GiraffeTrait();
