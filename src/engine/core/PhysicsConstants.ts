export const GRAVITY = 460;
export const WIND_ACCEL_PER_UNIT = 18;
export const MIN_LAUNCH_SPEED = 78;
export const MAX_LAUNCH_SPEED = 1040;
export const SIM_DT = 1 / 60;
export const MAX_FLIGHT_SEC = 10.0;
export const HOMING_ACQUIRE_RADIUS = 220;
export const HOMING_DROP_RADIUS = 235;
export const DEFAULT_TURN_SECONDS = 25;
export const SUDDEN_DEATH_TURN = 24;
export const MIN_CLIMB_FEATURE_HEIGHT = 12;
export const TANK_GRAVITY = 640;
export const TANK_MAX_FALL_SPEED = 920;
export const POST_IMPACT_HOLD_SEC = 2.10;
export const PASS_HOLD_SEC = 0.90;
export const WATER_DRAG_X = 4.2;
export const WATER_DRAG_Y = 1.6;
export const WATER_GRAVITY = 210;
export const UNDERWATER_LAUNCH_SPEED_MUL = 0.65;
export const UNDERWATER_LAUNCH_DAMAGE_MUL = 0.75;

export interface Vec2 {
  readonly x: number;
  readonly y: number;
}
