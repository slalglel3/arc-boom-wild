import type { Vec2 } from './PhysicsConstants.js';

export interface MuzzlePose {
  readonly x: number;
  readonly y: number;
  readonly pivotX: number;
  readonly pivotY: number;
  readonly rad: number;
}

export const MAX_CHASSIS_TILT_DEG = 65;
export const DEFAULT_MAX_LOCAL_AIM_DEG = 85;

const DEG2RAD = Math.PI / 180;

/**
 * Clamps terrain slope to the tank chassis's maximum physical tilt angle.
 */
export function computeChassisTiltDeg(slopeDeg: number): number {
  return Math.max(-MAX_CHASSIS_TILT_DEG, Math.min(MAX_CHASSIS_TILT_DEG, slopeDeg));
}

/**
 * Converts clamped chassis tilt from degrees to radians.
 */
export function computeChassisTiltRad(slopeDeg: number): number {
  return computeChassisTiltDeg(slopeDeg) * DEG2RAD;
}

/**
 * Computes true world barrel angle (radians) from local elevation and chassis slope tilt.
 */
export function computeWorldAimRad(
  facing: 1 | -1,
  aimAngleDeg: number,
  slopeDeg = 0,
  maxLocalAimDeg = DEFAULT_MAX_LOCAL_AIM_DEG,
): number {
  const clampedLocal = Math.max(5, Math.min(maxLocalAimDeg, aimAngleDeg));
  const tiltRad = computeChassisTiltRad(slopeDeg);
  const localRad = facing === 1 ? -clampedLocal * DEG2RAD : -(180 - clampedLocal) * DEG2RAD;
  return localRad + tiltRad;
}

/**
 * Computes true world barrel elevation angle (degrees above horizontal in facing direction).
 */
export function computeWorldAimDeg(
  facing: 1 | -1,
  aimAngleDeg: number,
  slopeDeg = 0,
  maxLocalAimDeg = DEFAULT_MAX_LOCAL_AIM_DEG,
): number {
  const clampedLocal = Math.max(5, Math.min(maxLocalAimDeg, aimAngleDeg));
  const tiltDeg = computeChassisTiltDeg(slopeDeg);
  return facing === 1 ? clampedLocal - tiltDeg : clampedLocal + tiltDeg;
}

/**
 * Computes rotated barrel pivot and muzzle tip world coordinates for a chassis-fixed barrel.
 */
export function computeMuzzlePose(
  x: number,
  y: number,
  facing: 1 | -1,
  aimAngleDeg: number,
  slopeDeg: number,
  barrelPivotOffset: Vec2,
  barrelLength: number,
  muzzleExtraPx = 4,
  maxLocalAimDeg = DEFAULT_MAX_LOCAL_AIM_DEG,
): MuzzlePose {
  const tiltRad = computeChassisTiltRad(slopeDeg);
  const cosT = Math.cos(tiltRad);
  const sinT = Math.sin(tiltRad);
  const localPx = facing * barrelPivotOffset.x;
  const localPy = barrelPivotOffset.y;
  const pivotX = x + localPx * cosT - localPy * sinT;
  const pivotY = y + localPx * sinT + localPy * cosT;
  const rad = computeWorldAimRad(facing, aimAngleDeg, slopeDeg, maxLocalAimDeg);
  return {
    pivotX,
    pivotY,
    x: pivotX + Math.cos(rad) * (barrelLength + muzzleExtraPx),
    y: pivotY + Math.sin(rad) * (barrelLength + muzzleExtraPx),
    rad,
  };
}
