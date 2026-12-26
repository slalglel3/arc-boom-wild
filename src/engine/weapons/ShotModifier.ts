export interface LaunchTransformContext {
  readonly bursts: number;
  readonly damageScale: number;
  readonly radiusScale: number;
  readonly burstDelaySec: number;
}

export interface IShotModifier {
  readonly id: string;
  transformLaunch(ctx: LaunchTransformContext): LaunchTransformContext;
}

export const DEFAULT_LAUNCH_TRANSFORM: LaunchTransformContext = {
  bursts: 1,
  damageScale: 1,
  radiusScale: 1,
  burstDelaySec: 0.42,
};
