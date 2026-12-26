import { BaseBallisticBehavior } from '../WeaponBehavior.js';
import type { WeaponBehaviorId } from '../WeaponBehavior.js';

export class StandardBehavior extends BaseBallisticBehavior {
  public readonly id: WeaponBehaviorId = 'standard';
}
