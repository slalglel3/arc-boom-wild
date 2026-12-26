import type { TankChassisSpec } from '../engine/entities/Tank.js';
import type { AnimalTrait } from '../engine/traits/AnimalTrait.js';
import type { TankId, WeaponSpec } from '../engine/weapons/WeaponBehavior.js';

export interface TankSpriteDescriptor {
  readonly sideAsset: string;
  readonly quarterAsset: string;
  readonly drawW: number;
  readonly drawH: number;
  readonly nativeAngleDeg: number;
}

export interface TrackWheelSpec {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly isSprocket?: boolean;
}

export interface TrackLoopSpec {
  readonly leftBotX: number;
  readonly rightBotX: number;
  readonly leftTopX: number;
  readonly rightTopX: number;
  readonly botY: number;
  readonly topY: number;
  readonly skirtedTop: boolean;
}

export interface TrackLocomotionProfile {
  readonly kind: 'tracked';
  readonly wheels: readonly TrackWheelSpec[];
  readonly loop: TrackLoopSpec;
  readonly accentSpokeColor?: string;
  readonly accentCleatColor?: string;
}

export interface SpiderGaitProfile {
  readonly kind: 'spider';
  readonly footRatiosX: readonly number[];
  readonly ringColor: string;
  readonly jointColor: string;
  readonly bounceAmp: number;
  readonly rockAmp: number;
}

export interface QuadrupedLocomotionProfile {
  readonly kind: 'quadruped';
  readonly hipXRatios: readonly [number, number];
  readonly legHeightPx: number;
  readonly bounceAmp: number;
  readonly rockAmp: number;
}

export interface AvianLocomotionProfile {
  readonly kind: 'avian';
  readonly legSpreadPx: number;
  readonly legHeightPx: number;
  readonly bounceAmp: number;
  readonly rockAmp: number;
}

export interface BurrowerLocomotionProfile {
  readonly kind: 'burrower';
  readonly clawReachPx: number;
  readonly bounceAmp: number;
  readonly rockAmp: number;
}

export interface AquaticLocomotionProfile {
  readonly kind: 'aquatic';
  readonly finSpanPx: number;
  readonly bounceAmp: number;
  readonly rockAmp: number;
}

export type LocomotionProfile =
  | TrackLocomotionProfile
  | SpiderGaitProfile
  | QuadrupedLocomotionProfile
  | AvianLocomotionProfile
  | BurrowerLocomotionProfile
  | AquaticLocomotionProfile;

export interface TeslaArcSegmentDescriptor {
  readonly startXRatio: number;
  readonly startYRatio: number;
  readonly endXRatio: number;
  readonly endYRatio: number;
  readonly lineWidth: number;
}

export type AmbientVfxDescriptor =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'tesla_arcs';
      readonly primaryColor: string;
      readonly secondaryColor: string;
      readonly shadowColor: string;
      readonly arcs: readonly TeslaArcSegmentDescriptor[];
      readonly tipXRatio: number;
      readonly tipYRatio: number;
      readonly tipRadius: number;
      readonly tipInnerColor: string;
      readonly tipMidColor: string;
      readonly tipOuterColor: string;
    }
  | {
      readonly kind: 'flame_jets';
      readonly muzzleXRatio: number;
      readonly muzzleYRatio: number;
      readonly muzzleRx: number;
      readonly muzzleRy: number;
      readonly muzzleCoreColor: string;
      readonly muzzleMidColor: string;
      readonly muzzleOuterColor: string;
      readonly rearXRatio: number;
      readonly rearYRatio: number;
      readonly rearRx: number;
      readonly rearRy: number;
      readonly rearTiltRad: number;
      readonly rearCoreColor: string;
      readonly rearMidColor: string;
      readonly rearOuterColor: string;
    }
  | {
      readonly kind: 'coil_orb';
      readonly xRatio: number;
      readonly yRatio: number;
      readonly radius: number;
      readonly coreColor: string;
      readonly innerColor: string;
      readonly outerColor: string;
      readonly fadeColor: string;
    }
  | {
      readonly kind: 'turbine_spin';
      readonly xRatio: number;
      readonly yRatio: number;
      readonly rx: number;
      readonly ry: number;
      readonly colorRgb: string;
      readonly activeAlpha: number;
      readonly idleAlpha: number;
      readonly lineWidth: number;
      readonly speedMul: number;
    }
  | {
      readonly kind: 'radar_sweep';
      readonly xRatio: number;
      readonly yRatio: number;
      readonly baseRadius: number;
      readonly sweepRadius: number;
      readonly startAngleRad: number;
      readonly endAngleRad: number;
      readonly colorRgb: string;
      readonly maxAlpha: number;
      readonly lineWidth: number;
      readonly speedMul: number;
    }
  | {
      readonly kind: 'stealth_glint';
      readonly xRatio: number;
      readonly yRatio: number;
      readonly radius: number;
      readonly colorRgb: string;
      readonly baseAlpha: number;
      readonly pulseAmp: number;
      readonly speedMul: number;
    }
  | {
      readonly kind: 'acid_orb';
      readonly xRatio: number;
      readonly yRatio: number;
      readonly radius: number;
      readonly colorRgb: string;
      readonly activeOnly: boolean;
      readonly speedMul: number;
    };

export type MuzzleVfxStyle =
  | 'flame_cone'
  | 'rail_ring'
  | 'tesla_forks'
  | 'acid_spray'
  | 'orbital_uplink'
  | 'stealth_cone'
  | 'heavy_blast'
  | 'rapid_flash'
  | 'standard_blast';

export type ProjectileShapeStyle =
  | 'acid_pod'
  | 'tesla_sphere'
  | 'flame_comet'
  | 'rail_slug'
  | 'stealth_dart'
  | 'tracer_bullet'
  | 'finned_rocket'
  | 'orbital_beacon'
  | 'heavy_siege'
  | 'standard_shell';

export type TrailVfxStyle =
  | 'ember'
  | 'electric_spark'
  | 'plasma_spark'
  | 'heavy_smoke'
  | 'standard_smoke';

export interface ExplosionVfxStyle {
  readonly fireballColor: string;
  readonly innerRingColor: string;
  readonly outerRingScale: number;
  readonly fireballScale: number;
  readonly sparkCount: number;
  readonly smokeCount: number;
  readonly smokeColor: string;
  readonly orbitalBeam?: boolean;
  readonly lightningBolts?: {
    readonly count: number;
    readonly skyBolt?: boolean;
    readonly accentColor: string;
    readonly width: number;
  };
  readonly tripleShockwave?: boolean;
  readonly gravityImplosion?: boolean;
  readonly stealthReticle?: boolean;
  readonly risingFire?: boolean;
  readonly acidDrops?: boolean;
  readonly noDebris?: boolean;
}

export interface WeaponVfxDescriptor {
  readonly muzzleStyle: MuzzleVfxStyle;
  readonly muzzleAccent: string;
  readonly projectileShape: ProjectileShapeStyle;
  readonly projectileScale?: number;
  readonly trailStyle: TrailVfxStyle;
  readonly explosion: ExplosionVfxStyle;
}

export interface OscLayerSpec {
  readonly kind: 'osc';
  readonly offsetSec: number;
  readonly wave: 'sine' | 'triangle' | 'sawtooth' | 'square';
  readonly startHz: number;
  readonly endHz: number;
  readonly durSec: number;
  readonly peakGain: number;
}

export interface NoiseLayerSpec {
  readonly kind: 'noise';
  readonly offsetSec: number;
  readonly filter: 'lowpass' | 'bandpass' | 'highpass';
  readonly startHz: number;
  readonly endHz: number;
  readonly durSec: number;
  readonly peakGain: number;
  readonly q?: number;
}

export interface SoundPatchDescriptor {
  readonly layers: readonly (OscLayerSpec | NoiseLayerSpec)[];
  readonly coreBoomLowpassHz?: number;
  readonly coreBoomDurSec?: number;
}

export type TankWeaponEntry = WeaponSpec & {
  readonly vfx: WeaponVfxDescriptor;
  readonly fireAudio: SoundPatchDescriptor;
  readonly impactAudio: SoundPatchDescriptor;
};

export interface TankModule {
  readonly id: TankId;
  readonly meta: {
    readonly name: string;
    readonly title: string;
    readonly accentColor: string;
  };
  readonly chassis: TankChassisSpec;
  readonly trait: AnimalTrait;
  readonly weapons: readonly [TankWeaponEntry, TankWeaponEntry];
  readonly sprites: TankSpriteDescriptor;
  readonly locomotion: LocomotionProfile;
  readonly ambientVfx: AmbientVfxDescriptor;
}
