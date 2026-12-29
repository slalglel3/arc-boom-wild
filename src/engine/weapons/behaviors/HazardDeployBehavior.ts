import { BaseBallisticBehavior } from '../WeaponBehavior.js';
import type {
  DamageIntent,
  PostImpactEffects,
  ProjectileBehaviorContext,
  ProjectileSeed,
  WeaponBehaviorId,
} from '../WeaponBehavior.js';

export interface HazardDeployOptions {
  readonly id: 'hazard' | 'napalm';
  readonly radiusScale: number;
  readonly damagePerTurn: number;
  readonly turnsRemaining: number;
  readonly color: string;
}

export class HazardDeployBehavior extends BaseBallisticBehavior {
  public readonly id: WeaponBehaviorId;
  private readonly options: HazardDeployOptions;

  constructor(options: HazardDeployOptions) {
    super();
    this.id = options.id;
    this.options = options;
  }

  protected override collectPostImpactEffects(
    seed: ProjectileSeed,
    hitX: number,
    hitY: number,
    damageMultiplier: number,
    _primaryIntents: readonly DamageIntent[],
    _ctx: ProjectileBehaviorContext,
  ): PostImpactEffects {
    return {
      hazardCreated: {
        id: `haz_${seed.id}`,
        x: hitX,
        y: hitY,
        radius: Math.round(seed.explosionRadius * this.options.radiusScale),
        damagePerTurn: Math.round(this.options.damagePerTurn * damageMultiplier),
        turnsRemaining: this.options.turnsRemaining,
        ownerSlotIndex: seed.ownerSlotIndex,
        color: this.options.color,
      },
    };
  }
}
