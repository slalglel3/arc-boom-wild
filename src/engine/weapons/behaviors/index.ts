import type { WeaponBehavior, WeaponBehaviorId } from '../WeaponBehavior.js';
import { ArmorPiercingBehavior } from './ArmorPiercingBehavior.js';
import { CrossoverFlightBehavior } from './CrossoverFlightBehavior.js';
import { EmpChainBehavior } from './EmpChainBehavior.js';
import { GatlingRainBehavior } from './GatlingRainBehavior.js';
import { GravityVortexBehavior } from './GravityVortexBehavior.js';
import { HazardDeployBehavior } from './HazardDeployBehavior.js';
import { HomingGuidanceBehavior } from './HomingGuidanceBehavior.js';
import { OrbitalBeamBehavior } from './OrbitalBeamBehavior.js';
import { SeismicQuakeBehavior } from './SeismicQuakeBehavior.js';
import { StandardBehavior } from './StandardBehavior.js';

export const standardBehavior: WeaponBehavior = new StandardBehavior();
export const armorPiercingBehavior: WeaponBehavior = new ArmorPiercingBehavior();
export const crossoverFlightBehavior: WeaponBehavior = new CrossoverFlightBehavior();
export const homingGuidanceBehavior: WeaponBehavior = new HomingGuidanceBehavior();
export const hazardDeployBehavior: WeaponBehavior = new HazardDeployBehavior({
  id: 'hazard',
  radiusScale: 1.2,
  damagePerTurn: 55,
  turnsRemaining: 3,
  color: '#22c55e',
});
export const orbitalBeamBehavior: WeaponBehavior = new OrbitalBeamBehavior();
export const gravityVortexBehavior: WeaponBehavior = new GravityVortexBehavior();
export const empChainBehavior: WeaponBehavior = new EmpChainBehavior();
export const napalmDeployBehavior: WeaponBehavior = new HazardDeployBehavior({
  id: 'napalm',
  radiusScale: 1.24,
  damagePerTurn: 85,
  turnsRemaining: 3,
  color: '#f97316',
});
export const gatlingRainBehavior: WeaponBehavior = new GatlingRainBehavior();
export const seismicQuakeBehavior: WeaponBehavior = new SeismicQuakeBehavior();

const BEHAVIOR_REGISTRY: Readonly<Record<WeaponBehaviorId, WeaponBehavior>> = {
  standard: standardBehavior,
  ap: armorPiercingBehavior,
  crossover: crossoverFlightBehavior,
  homing: homingGuidanceBehavior,
  hazard: hazardDeployBehavior,
  orbital: orbitalBeamBehavior,
  gravity: gravityVortexBehavior,
  emp_chain: empChainBehavior,
  napalm: napalmDeployBehavior,
  gatling_rain: gatlingRainBehavior,
  seismic: seismicQuakeBehavior,
};

export function getWeaponBehavior(id: WeaponBehaviorId): WeaponBehavior {
  return BEHAVIOR_REGISTRY[id];
}
