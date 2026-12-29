import type { ReadonlyMatchView } from '../engine/core/MatchViews.js';
import type { Vec2 } from '../engine/core/PhysicsConstants.js';
import { Tank } from '../engine/entities/Tank.js';
import type { MuzzlePose, ReadonlyTankView, TankChassisSpec } from '../engine/entities/Tank.js';
import { LeopardTrait } from '../engine/traits/behaviors/LeopardTrait.js';
import type { WolfPupDTO } from '../engine/entities/WolfPup.js';
import type { TankId } from '../engine/weapons/WeaponBehavior.js';
import type {
  AmbientVfxDescriptor,
  AquaticLocomotionProfile,
  AvianLocomotionProfile,
  BurrowerLocomotionProfile,
  LocomotionProfile,
  QuadrupedLocomotionProfile,
  SpiderGaitProfile,
  TrackLocomotionProfile,
} from '../registry/TankModule.js';
import { TankRegistry, tankRegistry } from '../registry/TankRegistry.js';
import type { VfxSystem } from './VfxSystem.js';

export interface TankMotionState {
  wheelPhase: number;
  targetWheelPhase: number;
  moveActivity: number;
  joltAmp: number;
  joltPhase: number;
}

export interface TankRenderOptions {
  readonly mySlotIndex: number | null;
  readonly canPreAim: boolean;
  readonly aimPowerPreview: number;
}

export interface ILocomotionRenderer {
  render(
    ctx: CanvasRenderingContext2D,
    profile: LocomotionProfile,
    drawW: number,
    drawH: number,
    wheelPhase: number,
    moveActivity: number,
  ): void;
}

const HITBOX_CENTER_OFFSET_Y = 15;

/**
 * Single geometric truth helper aligning renderer visuals and debug overlays with Tank entity math.
 */
export function resolveTankCenter(tank: ReadonlyTankView): Readonly<Vec2> {
  const maybeExtended = tank as ReadonlyTankView & { readonly center?: Readonly<Vec2> };
  if (maybeExtended.center) {
    return maybeExtended.center;
  }
  return {
    x: tank.x,
    y: tank.y - HITBOX_CENTER_OFFSET_Y,
  };
}

/**
 * Single geometric truth helper resolving muzzle pivot and tip using Tank.computeMuzzlePose and chassis spec.
 */
export function resolveTankMuzzle(
  tank: ReadonlyTankView,
  chassis: TankChassisSpec,
): MuzzlePose {
  const maybeExtended = tank as ReadonlyTankView & { readonly muzzle?: MuzzlePose };
  if (maybeExtended.muzzle) {
    return maybeExtended.muzzle;
  }
  return Tank.computeMuzzlePose(
    tank.x,
    tank.y,
    tank.facing,
    tank.aimAngleDeg,
    tank.slopeDeg,
    chassis.barrelPivotOffset,
    chassis.barrelLength,
    4,
    chassis.maxLocalAimDeg,
  );
}

/**
 * Renders always-visible wireframe caterpillar track belt, rotating spoked roadwheels/sprockets,
 * and moving perimeter tick marks.
 */
export class TrackedLocomotionRenderer implements ILocomotionRenderer {
  public render(
    ctx: CanvasRenderingContext2D,
    profile: LocomotionProfile,
    drawW: number,
    drawH: number,
    wheelPhase: number,
    _moveActivity: number,
  ): void {
    if (profile.kind !== 'tracked') {
      return;
    }
    this.renderTracked(ctx, profile, drawW, drawH, wheelPhase);
  }

  private renderTracked(
    ctx: CanvasRenderingContext2D,
    profile: TrackLocomotionProfile,
    drawW: number,
    drawH: number,
    wheelPhase: number,
  ): void {
    ctx.save();

    const { leftBotX, rightBotX, leftTopX, rightTopX, botY, topY, skirtedTop } = profile.loop;
    const pRB = { x: rightBotX * drawW, y: botY * drawH };
    const pLB = { x: leftBotX * drawW, y: botY * drawH };
    const pLT = { x: leftTopX * drawW, y: topY * drawH };
    const pRT = { x: rightTopX * drawW, y: topY * drawH };

    // Closed-loop caterpillar track belt wireframe outline
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pLB.x, pLB.y);
    ctx.lineTo(pRB.x, pRB.y);
    ctx.lineTo(pRT.x, pRT.y);
    if (!skirtedTop) {
      ctx.lineTo(pLT.x, pLT.y);
    } else {
      ctx.moveTo(pLT.x, pLT.y);
    }
    ctx.lineTo(pLB.x, pLB.y);
    ctx.stroke();

    if (skirtedTop) {
      ctx.save();
      ctx.setLineDash([3, 2]);
      ctx.lineWidth = 1.1;
      ctx.strokeStyle = '#475569';
      ctx.beginPath();
      ctx.moveTo(pLT.x, pLT.y);
      ctx.lineTo(pRT.x, pRT.y);
      ctx.stroke();
      ctx.restore();
    }

    // Rotating spoked wireframe circles for every roadwheel & drive sprocket
    const baseWheelR = Math.max(3.6, drawH * 0.08);
    for (let wIdx = 0; wIdx < profile.wheels.length; wIdx++) {
      const w = profile.wheels[wIdx]!;
      const wx = w.x * drawW;
      const wy = w.y * drawH;
      const r = Math.max(3.2, w.r * drawH);
      const ang = wheelPhase * (baseWheelR / r) + wIdx * 0.18;

      ctx.save();
      ctx.translate(wx, wy);
      ctx.rotate(ang);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = w.isSprocket ? 1.6 : 1.35;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = w.isSprocket ? '#2563eb' : '#334155';
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(-r * 0.85, 0);
      ctx.lineTo(r * 0.85, 0);
      ctx.moveTo(0, -r * 0.85);
      ctx.lineTo(0, r * 0.85);
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(0, 0, 1.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Moving tick marks along track loop perimeter
    const segments = [
      {
        ax: pRB.x,
        ay: pRB.y,
        bx: pLB.x,
        by: pLB.y,
        len: Math.hypot(pLB.x - pRB.x, pLB.y - pRB.y),
        isTop: false,
      },
      {
        ax: pLB.x,
        ay: pLB.y,
        bx: pLT.x,
        by: pLT.y,
        len: Math.hypot(pLT.x - pLB.x, pLT.y - pLB.y),
        isTop: false,
      },
      {
        ax: pLT.x,
        ay: pLT.y,
        bx: pRT.x,
        by: pRT.y,
        len: Math.hypot(pRT.x - pLT.x, pRT.y - pLT.y),
        isTop: true,
      },
      {
        ax: pRT.x,
        ay: pRT.y,
        bx: pRB.x,
        by: pRB.y,
        len: Math.hypot(pRB.x - pRT.x, pRB.y - pRT.y),
        isTop: false,
      },
    ];

    const perimeter = segments.reduce((sum, s) => sum + s.len, 0);
    const cleatCount = 22;
    const step = perimeter / cleatCount;
    const linearTravel = wheelPhase * Math.max(4.2, baseWheelR);
    const shift = ((linearTravel % step) + step) % step;

    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.3;
    for (let i = 0; i < cleatCount; i++) {
      const distOnLoop = (i * step + shift) % perimeter;
      let rem = distOnLoop;
      for (const seg of segments) {
        if (rem <= seg.len || seg === segments[segments.length - 1]) {
          if (seg.isTop && skirtedTop) {
            break;
          }
          const frac = seg.len > 0 ? Math.min(1, rem / seg.len) : 0;
          const lx = seg.ax + (seg.bx - seg.ax) * frac;
          const ly = seg.ay + (seg.by - seg.ay) * frac;
          const tangAngle = Math.atan2(seg.by - seg.ay, seg.bx - seg.ax);

          ctx.save();
          ctx.translate(lx, ly);
          ctx.rotate(tangAngle);
          ctx.beginPath();
          ctx.moveTo(0, -1.8);
          ctx.lineTo(0, 1.8);
          ctx.stroke();
          ctx.restore();
          break;
        }
        rem -= seg.len;
      }
    }

    ctx.restore();
  }
}

/**
 * Renders 4 always-visible articulated 2-segment wireframe spider legs with knee joint circles,
 * ground foot pads, and dashed foot-lift ellipses during movement.
 */
export class SpiderGaitRenderer implements ILocomotionRenderer {
  public render(
    ctx: CanvasRenderingContext2D,
    profile: LocomotionProfile,
    drawW: number,
    drawH: number,
    wheelPhase: number,
    moveActivity: number,
  ): void {
    if (profile.kind !== 'spider') {
      return;
    }
    this.renderSpider(ctx, profile, drawW, drawH, wheelPhase, moveActivity);
  }

  private renderSpider(
    ctx: CanvasRenderingContext2D,
    profile: SpiderGaitProfile,
    drawW: number,
    drawH: number,
    wheelPhase: number,
    moveActivity: number,
  ): void {
    ctx.save();
    for (let i = 0; i < profile.footRatiosX.length; i++) {
      const baseFootX = profile.footRatiosX[i]! * drawW;
      const hipX = baseFootX * 0.34;
      const hipY = -drawH * 0.38;

      const phaseOffset = i % 2 === 0 ? 0 : Math.PI;
      const activeScale = Math.min(1, moveActivity);
      const swing = Math.sin(wheelPhase * 1.4 + phaseOffset);
      const lift = activeScale > 0.02 ? Math.max(0, swing) * activeScale : 0;
      const strideX =
        activeScale > 0.02 ? Math.cos(wheelPhase * 1.4 + phaseOffset) * 4.5 * activeScale : 0;

      const footX = baseFootX + strideX;
      const footY = -1 - lift * 6;
      const kneeX = (hipX + footX) * 0.52 + Math.sign(baseFootX || 1) * 5;
      const kneeY = -drawH * 0.36 - lift * 4.5;

      // Dashed foot-lift ellipse on ground
      if (lift > 0.08) {
        ctx.save();
        ctx.strokeStyle = 'rgba(22, 163, 74, 0.72)';
        ctx.lineWidth = 1.3;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.ellipse(footX, -1, 5 + lift * 2.5, 2.2, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 2-segment articulated wireframe leg (hip -> knee -> ground foot)
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.8;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(kneeX, kneeY);
      ctx.lineTo(footX, footY);
      ctx.stroke();

      // Ground foot pad tick
      ctx.beginPath();
      ctx.moveTo(footX - 3.2, footY);
      ctx.lineTo(footX + 3.2, footY);
      ctx.stroke();

      // Knee joint circle
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(kneeX, kneeY, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
}

/**
 * Renders 4 articulated 2-segment animal legs (back pair slightly darker/offset, front pair crisp)
 * with joint circles and paw/hoof foot ticks. No wheels or tank tracks.
 */
export class QuadrupedLocomotionRenderer implements ILocomotionRenderer {
  public render(
    ctx: CanvasRenderingContext2D,
    profile: LocomotionProfile,
    drawW: number,
    _drawH: number,
    wheelPhase: number,
    moveActivity: number,
  ): void {
    if (profile.kind !== 'quadruped') {
      return;
    }
    this.renderQuadruped(ctx, profile, drawW, wheelPhase, moveActivity);
  }

  private renderQuadruped(
    ctx: CanvasRenderingContext2D,
    profile: QuadrupedLocomotionProfile,
    drawW: number,
    wheelPhase: number,
    moveActivity: number,
  ): void {
    const active = Math.min(1, moveActivity);
    const hipY = -profile.legHeightPx;
    const isMoving = active > 0.02;
    const baseSin = isMoving ? Math.sin(wheelPhase * 1.45) : 0;
    const baseCos = isMoving ? Math.cos(wheelPhase * 1.45) : 0;

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // 0: back-rear (PI), 1: back-front (0), 2: front-rear (0), 3: front-front (PI)
    for (let i = 0; i < 4; i++) {
      const isBackLayer = i < 2;
      const hipX = profile.hipXRatios[i & 1]! * drawW + (isBackLayer ? -3 : 2);
      const phaseSign = i === 0 || i === 3 ? -1 : 1;
      const swing = baseSin * phaseSign;
      const lift = isMoving ? Math.max(0, swing) * 4.5 * active : 0;
      const stride = isMoving ? baseCos * phaseSign * 5.2 * active : 0;
      const footX = hipX + stride + (isBackLayer ? -1.5 : 1.5);
      const footY = -1 - lift;
      const kneeX = (hipX + footX) * 0.5 + (hipX >= 0 ? 2.5 : -2.5);
      const kneeY = hipY * 0.52 - lift * 0.6;

      ctx.strokeStyle = isBackLayer ? '#475569' : '#0f172a';
      ctx.lineWidth = isBackLayer ? 2.2 : 2.8;
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(kneeX, kneeY);
      ctx.lineTo(footX, footY);
      ctx.stroke();

      // Foot paw/hoof pad
      ctx.beginPath();
      ctx.moveTo(footX - 3.2, footY);
      ctx.lineTo(footX + 4.0, footY);
      ctx.stroke();

      // Mechanical knee joint ring
      ctx.fillStyle = '#ffffff';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(kneeX, kneeY, 2.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
}

/**
 * Renders 2 articulated bird legs with gripping talons (no wheels or tracks).
 */
export class AvianLocomotionRenderer implements ILocomotionRenderer {
  public render(
    ctx: CanvasRenderingContext2D,
    profile: LocomotionProfile,
    _drawW: number,
    _drawH: number,
    wheelPhase: number,
    moveActivity: number,
  ): void {
    if (profile.kind !== 'avian') {
      return;
    }
    this.renderAvian(ctx, profile, wheelPhase, moveActivity);
  }

  private renderAvian(
    ctx: CanvasRenderingContext2D,
    profile: AvianLocomotionProfile,
    wheelPhase: number,
    moveActivity: number,
  ): void {
    const active = Math.min(1, moveActivity);
    const hipY = -profile.legHeightPx;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const phaseOffset = i === 0 ? 0 : Math.PI;
      const swing = active > 0.02 ? Math.cos(wheelPhase * 1.5 + phaseOffset) * 3.5 * active : 0;
      const lift = active > 0.02 ? Math.max(0, Math.sin(wheelPhase * 1.5 + phaseOffset)) * 3 * active : 0;
      const hipX = side * profile.legSpreadPx * 0.55;
      const footX = hipX + swing;
      const footY = -1 - lift;
      const kneeX = hipX - side * 2.5;
      const kneeY = hipY * 0.48;

      ctx.strokeStyle = i === 0 ? '#475569' : '#0f172a';
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(kneeX, kneeY);
      ctx.lineTo(footX, footY);
      ctx.stroke();

      // Gripping talons
      ctx.beginPath();
      ctx.moveTo(footX - 3.5, footY + 0.5);
      ctx.lineTo(footX, footY);
      ctx.lineTo(footX + 5, footY + 0.5);
      ctx.moveTo(footX, footY);
      ctx.lineTo(footX + 3, footY - 1.5);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/**
 * Renders low burrowing fore-claws and hind push-paws for mole-like robots (no wheels/tracks).
 */
export class BurrowerLocomotionRenderer implements ILocomotionRenderer {
  public render(
    ctx: CanvasRenderingContext2D,
    profile: LocomotionProfile,
    drawW: number,
    _drawH: number,
    wheelPhase: number,
    moveActivity: number,
  ): void {
    if (profile.kind !== 'burrower') {
      return;
    }
    this.renderBurrower(ctx, profile, drawW, wheelPhase, moveActivity);
  }

  private renderBurrower(
    ctx: CanvasRenderingContext2D,
    profile: BurrowerLocomotionProfile,
    drawW: number,
    wheelPhase: number,
    moveActivity: number,
  ): void {
    const active = Math.min(1, moveActivity);
    const dig = active > 0.02 ? Math.sin(wheelPhase * 2.2) * 3.5 * active : 0;
    const frontX = drawW * 0.2;
    const rearX = -drawW * 0.22;

    ctx.save();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';

    // Hind push paw
    ctx.beginPath();
    ctx.moveTo(rearX, -7);
    ctx.lineTo(rearX - dig * 0.5, -1);
    ctx.lineTo(rearX + 6 - dig * 0.5, -1);
    ctx.stroke();

    // Heavy front digging spade + 3 claws
    ctx.beginPath();
    ctx.moveTo(frontX, -8);
    ctx.lineTo(frontX + 4, -2 + dig * 0.4);
    ctx.moveTo(frontX + 4, -2 + dig * 0.4);
    ctx.lineTo(frontX + profile.clawReachPx, -1 + dig * 0.6);
    ctx.moveTo(frontX + 4, -3 + dig * 0.4);
    ctx.lineTo(frontX + profile.clawReachPx + 1, -4 + dig * 0.6);
    ctx.moveTo(frontX + 4, -1 + dig * 0.4);
    ctx.lineTo(frontX + profile.clawReachPx - 1, 2 + dig * 0.5);
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * Renders swimming pectoral/pelvic fins for aquatic robots (no wheels, legs, or tracks).
 */
export class AquaticLocomotionRenderer implements ILocomotionRenderer {
  public render(
    ctx: CanvasRenderingContext2D,
    profile: LocomotionProfile,
    _drawW: number,
    _drawH: number,
    wheelPhase: number,
    moveActivity: number,
  ): void {
    if (profile.kind !== 'aquatic') {
      return;
    }
    this.renderAquatic(ctx, profile, wheelPhase, moveActivity);
  }

  private renderAquatic(
    ctx: CanvasRenderingContext2D,
    profile: AquaticLocomotionProfile,
    wheelPhase: number,
    moveActivity: number,
  ): void {
    const active = Math.min(1, moveActivity);
    const sway = Math.sin(wheelPhase * 1.8) * (active > 0.02 ? 4.5 : 1.5);
    ctx.save();
    ctx.strokeStyle = '#0284c7';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';

    // Pectoral fin sweeping beneath streamlined hull
    ctx.beginPath();
    ctx.moveTo(4, -10);
    ctx.lineTo(-4, -2 + sway * 0.5);
    ctx.lineTo(-profile.finSpanPx, -5 + sway * 0.7);
    ctx.lineTo(-3, -10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Small pelvic stabilizer fin
    ctx.beginPath();
    ctx.moveTo(-12, -10);
    ctx.lineTo(-18, -4 - sway * 0.4);
    ctx.lineTo(-19, -10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * Interprets polymorphic AmbientVfxDescriptor specs attached to TankModule definitions
 * as high-contrast transparent wireframe line indicators on pure white canvas.
 */
export class AmbientVfxRenderer {
  public render(
    ctx: CanvasRenderingContext2D,
    descriptor: AmbientVfxDescriptor,
    slotIndex: number,
    drawW: number,
    drawH: number,
    recoilPx: number,
    nowMs: number,
    isActive: boolean,
  ): void {
    if (descriptor.kind === 'none') {
      return;
    }

    const t = nowMs * 0.001 + slotIndex * 1.37;
    const boost = isActive ? 1.2 : 0.85;
    ctx.save();
    ctx.translate(-recoilPx, 0);

    switch (descriptor.kind) {
      case 'tesla_arcs': {
        const flicker = Math.sin(t * 22) * 0.5 + 0.5;
        ctx.strokeStyle = flicker > 0.5 ? '#0284c7' : '#0f172a';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        for (let b = 0; b < descriptor.arcs.length; b++) {
          const arc = descriptor.arcs[b]!;
          const startX = drawW * arc.startXRatio;
          const startY = drawH * arc.startYRatio;
          const endX = drawW * arc.endXRatio;
          const endY = drawH * arc.endYRatio;
          ctx.lineWidth = Math.max(1.2, arc.lineWidth * 0.85 * boost);
          ctx.beginPath();
          ctx.moveTo(startX, startY);
          for (let s = 1; s < 5; s++) {
            const f = s / 5;
            const jx = Math.sin(t * (28 + b * 7) + s * 4.1) * 4;
            const jy = Math.cos(t * (31 + b * 9) + s * 5.3) * 5;
            ctx.lineTo(startX + (endX - startX) * f + jx, startY + (endY - startY) * f + jy);
          }
          ctx.lineTo(endX, endY);
          ctx.stroke();
        }

        const tipX = drawW * descriptor.tipXRatio;
        const tipY = drawH * descriptor.tipYRatio;
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(tipX, tipY, Math.max(3, descriptor.tipRadius * 0.7 * boost), 0, Math.PI * 2);
        ctx.stroke();
        break;
      }

      case 'flame_jets': {
        const fl1 = 0.8 + Math.sin(t * 24) * 0.22;
        const fl2 = 0.8 + Math.cos(t * 29) * 0.2;

        const mx = drawW * descriptor.muzzleXRatio;
        const my = drawH * descriptor.muzzleYRatio;
        ctx.strokeStyle = '#ea580c';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(
          mx + 5 * fl1,
          my,
          descriptor.muzzleRx * 0.65 * fl1 * boost,
          descriptor.muzzleRy * 0.65 * fl2,
          0,
          0,
          Math.PI * 2,
        );
        ctx.stroke();

        const rx = drawW * descriptor.rearXRatio;
        const ry = drawH * descriptor.rearYRatio;
        ctx.strokeStyle = '#dc2626';
        ctx.beginPath();
        ctx.ellipse(
          rx - 4 * fl2,
          ry,
          descriptor.rearRx * 0.65 * fl2 * boost,
          descriptor.rearRy * 0.65,
          descriptor.rearTiltRad,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
        break;
      }

      case 'coil_orb': {
        const pulse = 0.78 + Math.sin(t * 7) * 0.22;
        const gx = drawW * descriptor.xRatio;
        const gy = drawH * descriptor.yRatio;
        const r = Math.max(4, descriptor.radius * 0.65 * pulse * boost);
        ctx.strokeStyle = '#7c3aed';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(gx, gy, r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(gx - r * 0.6, gy);
        ctx.lineTo(gx + r * 0.6, gy);
        ctx.moveTo(gx, gy - r * 0.6);
        ctx.lineTo(gx, gy + r * 0.6);
        ctx.stroke();
        break;
      }

      case 'turbine_spin': {
        const spin = t * descriptor.speedMul;
        const alpha = isActive ? 0.9 : 0.55;
        ctx.strokeStyle = `rgba(15, 23, 42, ${alpha})`;
        ctx.lineWidth = Math.max(1.3, descriptor.lineWidth * 0.85);
        ctx.beginPath();
        ctx.ellipse(
          drawW * descriptor.xRatio,
          drawH * descriptor.yRatio,
          descriptor.rx,
          descriptor.ry,
          0,
          spin,
          spin + Math.PI * 1.45,
        );
        ctx.stroke();
        break;
      }

      case 'radar_sweep': {
        const sweep = (t * descriptor.speedMul) % 1;
        const alpha = (1 - sweep) * 0.85;
        ctx.strokeStyle = `rgba(2, 132, 199, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.arc(
          drawW * descriptor.xRatio,
          drawH * descriptor.yRatio,
          descriptor.baseRadius + sweep * descriptor.sweepRadius,
          descriptor.startAngleRad,
          descriptor.endAngleRad,
        );
        ctx.stroke();
        ctx.setLineDash([]);
        break;
      }

      case 'stealth_glint': {
        const pulse = 0.45 + Math.sin(t * descriptor.speedMul) * 0.35;
        const sx = drawW * descriptor.xRatio;
        const sy = drawH * descriptor.yRatio;
        const sr = descriptor.radius;
        ctx.strokeStyle = `rgba(5, 150, 105, ${Math.max(0.25, pulse).toFixed(3)})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(sx, sy - sr);
        ctx.lineTo(sx + sr, sy);
        ctx.lineTo(sx, sy + sr);
        ctx.lineTo(sx - sr, sy);
        ctx.closePath();
        ctx.stroke();
        break;
      }

      case 'acid_orb': {
        if (!descriptor.activeOnly || isActive) {
          const pulse = 0.65 + Math.sin(t * descriptor.speedMul) * 0.25;
          ctx.strokeStyle = `rgba(22, 163, 74, ${pulse.toFixed(3)})`;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(
            drawW * descriptor.xRatio,
            drawH * descriptor.yRatio,
            descriptor.radius * 0.85,
            0,
            Math.PI * 2,
          );
          ctx.stroke();
        }
        break;
      }
    }

    ctx.restore();
  }
}

/**
 * Renders all living tanks purely as geometric blueprint wireframes with polymorphic locomotion,
 * real rotating cannon barrels, ambient wireframe signatures, aim protractor guides,
 * hit flashes, and overhead wireframe nameplates.
 */
export class TankRenderer {
  private readonly tankReg: TankRegistry;
  private readonly locomotionRenderers: Readonly<
    Record<LocomotionProfile['kind'], ILocomotionRenderer>
  >;
  private readonly ambientRenderer = new AmbientVfxRenderer();
  private readonly motionStates = new Map<number, TankMotionState>();

  constructor(tanksReg: TankRegistry = tankRegistry) {
    this.tankReg = tanksReg;
    this.locomotionRenderers = {
      tracked: new TrackedLocomotionRenderer(),
      spider: new SpiderGaitRenderer(),
      quadruped: new QuadrupedLocomotionRenderer(),
      avian: new AvianLocomotionRenderer(),
      burrower: new BurrowerLocomotionRenderer(),
      aquatic: new AquaticLocomotionRenderer(),
    };
  }

  public reset(): void {
    this.motionStates.clear();
  }

  public onTankMoved(slotIndex: number, dx: number, dy: number): void {
    if (Math.abs(dx) <= 0.05 && Math.abs(dy) < 1.5) {
      return;
    }
    const mot = this.motionStates.get(slotIndex) ?? {
      wheelPhase: 0,
      targetWheelPhase: 0,
      moveActivity: 0,
      joltAmp: 0,
      joltPhase: 0,
    };
    if (Math.abs(dx) > 0.05) {
      mot.targetWheelPhase += dx / 4.5;
      mot.moveActivity = 1.0;
    }
    if (Math.abs(dy) >= 1.5) {
      mot.joltAmp = Math.min(
        1.0,
        Math.max(mot.joltAmp, 0.35 + Math.min(0.65, Math.abs(dy) * 0.14)),
      );
    }
    this.motionStates.set(slotIndex, mot);
  }

  public stepMotion(dtSec: number): void {
    const dt = Math.max(0, Math.min(0.1, dtSec));
    for (const mot of this.motionStates.values()) {
      if (Math.abs(mot.targetWheelPhase - mot.wheelPhase) > 0.0005) {
        mot.wheelPhase += (mot.targetWheelPhase - mot.wheelPhase) * (1 - Math.exp(-26 * dt));
      } else {
        mot.wheelPhase = mot.targetWheelPhase;
      }
      if (mot.moveActivity > 0) {
        mot.moveActivity = Math.max(0, mot.moveActivity - dt * 3.8);
      }
      if (mot.joltAmp > 0) {
        mot.joltAmp = Math.max(0, mot.joltAmp - dt * 3.6);
        mot.joltPhase += dt * 32;
      }
    }
  }

  public renderAll(
    ctx: CanvasRenderingContext2D,
    view: ReadonlyMatchView,
    vfx: VfxSystem,
    nowMs: number,
    options: TankRenderOptions,
  ): void {
    const viewer =
      options.mySlotIndex !== null
        ? view.combatants.find((x) => x.slotIndex === options.mySlotIndex)
        : undefined;

    for (const c of view.combatants) {
      if (!c.alive) {
        continue;
      }

      const isMe = c.slotIndex === options.mySlotIndex;
      const isAlly = viewer !== undefined && viewer.team === c.team;
      // Chameleon stealth: completely hide from enemy viewers (projectiles/impacts still visible)
      if (c.stealthed && options.mySlotIndex !== null && !isMe && !isAlly) {
        continue;
      }

      const mod = this.tankReg.get(c.tankId);
      const isActive = c.slotIndex === view.activeSlotIndex && view.phase !== 'gameover';
      const isHitFlashing = vfx.isHitFlashing(c.slotIndex, nowMs);
      const hitJitterX = isHitFlashing ? Math.sin(nowMs * 0.09) * 4 : 0;

      ctx.save();
      ctx.translate(c.x + hitJitterX, c.y);

      if (c.stealthed) {
        ctx.globalAlpha = 0.38;
        ctx.setLineDash([4, 3]);
      }

      // 1. Active turn ground marker
      if (isActive) {
        const pulse = 0.65 + Math.sin(nowMs * 0.007) * 0.25;
        ctx.save();
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 2;
        ctx.globalAlpha = (c.stealthed ? 0.38 : 1) * pulse;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.ellipse(0, -2, mod.chassis.bodyRadius + 13, 9, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      // 2. Ground contact shadow (wireframe dashed ellipse)
      ctx.save();
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.7)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.ellipse(0, 1, Math.max(22, mod.chassis.bodyRadius + 5), 5.5, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // 3. Hitbox wireframe ellipse & center crosshair (+)
      const hitboxRx = mod.chassis.bodyRadius + 3;
      const hitboxRy = Math.max(14, mod.chassis.bodyRadius * 0.85);
      ctx.save();
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.42)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.ellipse(0, -HITBOX_CENTER_OFFSET_Y, hitboxRx, hitboxRy, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.beginPath();
      ctx.moveTo(-4, -HITBOX_CENTER_OFFSET_Y);
      ctx.lineTo(4, -HITBOX_CENTER_OFFSET_Y);
      ctx.moveTo(0, -HITBOX_CENTER_OFFSET_Y - 4);
      ctx.lineTo(0, -HITBOX_CENTER_OFFSET_Y + 4);
      ctx.stroke();
      ctx.restore();

      // 4. Animal robot wireframe silhouette + locomotion + ambient signature
      const recoil = vfx.getRecoilPx(c.slotIndex, nowMs);
      const mot = this.motionStates.get(c.slotIndex);
      const moveActivity = mot?.moveActivity ?? 0;
      const wheelPhase = mot?.wheelPhase ?? 0;
      const joltAmp = mot?.joltAmp ?? 0;
      const joltPhase = mot?.joltPhase ?? 0;

      const isSpider = mod.locomotion.kind === 'spider';
      const bounceFreq = isSpider ? 2.1 : 1.45;
      const bounceAmp =
        mod.locomotion.kind === 'tracked' ? 2.6 : mod.locomotion.bounceAmp;
      const rockAmp =
        mod.locomotion.kind === 'tracked' ? 0.052 : mod.locomotion.rockAmp;

      const joltY = joltAmp > 0.01 ? -Math.abs(Math.sin(joltPhase)) * 4.2 * joltAmp : 0;
      const joltPitch = joltAmp > 0.01 ? Math.sin(joltPhase * 1.15) * 0.095 * joltAmp : 0;
      const bounceY =
        (moveActivity > 0.01
          ? -Math.abs(Math.sin(wheelPhase * bounceFreq)) * bounceAmp * moveActivity -
            (Math.sin(wheelPhase * 3.1) * 0.5 + 0.5) * 0.8 * moveActivity
          : 0) + joltY;
      const rockRad =
        (moveActivity > 0.01 ? Math.sin(wheelPhase * 1.15) * rockAmp * moveActivity : 0) +
        joltPitch;
      const squashY =
        moveActivity > 0.01 ? 1 - Math.sin(wheelPhase * 2.9) * 0.025 * moveActivity : 1;

      ctx.save();
      ctx.translate(0, bounceY);
      ctx.rotate(Tank.computeChassisTiltRad(c.slopeDeg) + rockRad);
      ctx.scale(c.facing, squashY);

      const { drawW, drawH } = mod.sprites;
      const hideLocomotion = c.defenseMode || c.burrowed;
      if (!hideLocomotion) {
        this.locomotionRenderers[mod.locomotion.kind].render(
          ctx,
          mod.locomotion,
          drawW,
          drawH,
          wheelPhase * c.facing,
          moveActivity,
        );
      }
      this.drawAnimalWireframeSilhouette(
        ctx,
        c,
        mod.chassis,
        mod.locomotion,
        drawW,
        drawH,
        recoil,
        isHitFlashing,
        nowMs,
      );
      this.ambientRenderer.render(
        ctx,
        mod.ambientVfx,
        c.slotIndex,
        drawW,
        drawH,
        recoil,
        nowMs,
        isActive,
      );
      ctx.restore();

      // 5. Real rotating wireframe cannon barrel (world-aligned local space, outside flipped hull)
      const muzzle = resolveTankMuzzle(c, mod.chassis);
      const pivotLocalX = muzzle.pivotX - c.x;
      const pivotLocalY = muzzle.pivotY - c.y;
      const localMx = muzzle.x - c.x;
      const localMy = muzzle.y - c.y;
      const barrelStroke = isHitFlashing ? '#ef4444' : '#0f172a';

      ctx.save();
      const recoilShiftX = -Math.cos(muzzle.rad) * recoil;
      const recoilShiftY = -Math.sin(muzzle.rad) * recoil;
      ctx.translate(pivotLocalX + recoilShiftX, pivotLocalY + recoilShiftY);
      ctx.rotate(muzzle.rad);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.strokeStyle = barrelStroke;
      ctx.lineWidth = 1.8;
      ctx.fillRect(0, -2.8, mod.chassis.barrelLength, 5.6);
      ctx.strokeRect(0, -2.8, mod.chassis.barrelLength, 5.6);

      // Muzzle brake collar tick
      ctx.beginPath();
      ctx.moveTo(mod.chassis.barrelLength - 3.5, -4);
      ctx.lineTo(mod.chassis.barrelLength - 3.5, 4);
      ctx.stroke();
      ctx.restore();

      // Pivot ring
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = barrelStroke;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(pivotLocalX, pivotLocalY, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Exact muzzle tip cross/dot
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(localMx, localMy, 1.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 6. Aim protractor guide (5°..maxLocalAimDeg arc + live aim/power preview vector)
      const showAimGuide =
        (isActive && view.phase === 'aiming') ||
        (isMe && options.canPreAim && view.phase !== 'gameover');
      if (showAimGuide) {
        const maxLocalAim = mod.chassis.maxLocalAimDeg ?? 85;
        ctx.save();
        ctx.globalAlpha = (c.stealthed ? 0.38 : 1) * (isActive && view.phase === 'aiming' ? 1 : 0.65);
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        const tiltRad = Tank.computeChassisTiltRad(c.slopeDeg);
        const startAng =
          (c.facing === 1 ? (-maxLocalAim * Math.PI) / 180 : (-175 * Math.PI) / 180) + tiltRad;
        const endAng =
          (c.facing === 1 ? (-5 * Math.PI) / 180 : (-(180 - maxLocalAim) * Math.PI) / 180) + tiltRad;
        ctx.arc(pivotLocalX, pivotLocalY, 48, startAng, endAng);
        ctx.stroke();

        const guideLen = 18 + (options.aimPowerPreview / 100) * 70;
        const tipX = localMx + Math.cos(muzzle.rad) * guideLen;
        const tipY = localMy + Math.sin(muzzle.rad) * guideLen;
        ctx.strokeStyle = isActive || isMe ? '#2563eb' : '#0f172a';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(localMx, localMy);
        ctx.lineTo(tipX, tipY);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = c.facing === 1 ? 'left' : 'right';
        ctx.textBaseline = 'middle';
        const worldDeg = Tank.computeWorldAimDeg(
          c.facing,
          c.aimAngleDeg,
          c.slopeDeg,
          maxLocalAim,
        );
        const aimReadout = `${Math.round(worldDeg)}° (L${Math.round(c.aimAngleDeg)}°) ${Math.round(options.aimPowerPreview)}%`;
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.strokeText(aimReadout, tipX + c.facing * 5, tipY);
        ctx.fillStyle = '#0f172a';
        ctx.fillText(aimReadout, tipX + c.facing * 5, tipY);
        ctx.restore();

        // Always-visible jump trajectory arc & predicted landing spot (data-driven via trait.showJumpPreview)
        if (mod.trait.showJumpPreview && !c.burrowed && !c.submerged) {
          const plan = LeopardTrait.computeJumpPlan(c, view.terrain);
          if (plan) {
            const canAfford = c.fuel >= LeopardTrait.FUEL_COST;
            const jumpColor = canAfford ? '#d97706' : '#94a3b8';
            ctx.save();
            ctx.strokeStyle = jumpColor;
            ctx.lineWidth = 1.6;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            const segs = 18;
            for (let i = 0; i <= segs; i++) {
              const t = i / segs;
              const px = plan.startX + (plan.landedX - plan.startX) * t - c.x;
              const py =
                plan.startY +
                (plan.landedY - plan.startY) * t -
                Math.sin(t * Math.PI) * plan.arcHeight -
                c.y;
              if (i === 0) {
                ctx.moveTo(px, py);
              } else {
                ctx.lineTo(px, py);
              }
            }
            ctx.stroke();
            ctx.setLineDash([]);

            const lx = plan.landedX - c.x;
            const ly = plan.landedY - c.y;
            ctx.strokeStyle = jumpColor;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.ellipse(lx, ly, 10, 4.5, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(lx - 5, ly);
            ctx.lineTo(lx + 5, ly);
            ctx.moveTo(lx, ly - 8);
            ctx.lineTo(lx, ly);
            ctx.stroke();

            ctx.font = '800 9px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'alphabetic';
            ctx.lineWidth = 2.5;
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
            ctx.strokeText('JUMP', lx, ly - 10);
            ctx.fillStyle = jumpColor;
            ctx.fillText('JUMP', lx, ly - 10);
            ctx.restore();
          }
        }
      }

      // 7. Overhead wireframe nameplate, HP bar, state badges, and non-bloody [LEAK] badge
      ctx.setLineDash([]);
      ctx.globalAlpha = c.stealthed ? 0.68 : 1;
      const barW = 58;
      const barH = 7;
      const hpRatio = Math.max(0, Math.min(1, c.hp / c.maxHp));
      const plateY = Math.min(-66, mod.chassis.barrelPivotOffset.y - 42);

      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.5;
      ctx.fillRect(-barW / 2 - 2, plateY - 2, barW + 4, barH + 4);
      ctx.strokeRect(-barW / 2 - 2, plateY - 2, barW + 4, barH + 4);

      ctx.fillStyle = hpRatio > 0.45 ? '#059669' : hpRatio > 0.22 ? '#d97706' : '#dc2626';
      ctx.fillRect(-barW / 2, plateY, barW * hpRatio, barH);

      // Wolf pup summon gauge sub-bar (shown whenever gauge > 0, zero tankId branching)
      if (c.wolfGauge > 0) {
        const gRatio = Math.max(0, Math.min(1, c.wolfGauge / 100));
        const gY = plateY + barH + 3;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1;
        ctx.fillRect(-barW / 2 - 1, gY - 1, barW + 2, 5);
        ctx.strokeRect(-barW / 2 - 1, gY - 1, barW + 2, 5);
        ctx.fillStyle = '#0284c7';
        ctx.fillRect(-barW / 2, gY, barW * gRatio, 3);
        ctx.font = '800 8px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#0284c7';
        ctx.fillText(`PUP ${Math.round(c.wolfGauge)}%`, barW / 2 + 5, gY + 1.5);
      }

      // Non-bloody Shark leak warning badge next to HP bar
      if (c.bleedTurns > 0) {
        ctx.font = '800 9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const leakLabel = `[LEAK ${c.bleedTurns}T]`;
        const lx = barW / 2 + 6;
        const ly = plateY + barH * 0.5;
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
        ctx.strokeText(leakLabel, lx, ly);
        ctx.fillStyle = '#d97706';
        ctx.fillText(leakLabel, lx, ly);
      }

      // Status badges above HP bar
      const badges: string[] = [];
      if (c.stealthed) {
        badges.push('[STEALTH]');
      }
      if (c.defenseMode) {
        badges.push('[DEF]');
      }
      if (c.airborne) {
        badges.push('[AIR]');
      }
      if (c.burrowed) {
        badges.push(`[BURROW ${c.burrowTurns}/3]`);
      }
      if (c.submerged) {
        badges.push('[DIVE]');
      }

      const nameOffsetY = badges.length > 0 ? plateY - 17 : plateY - 6;
      if (badges.length > 0) {
        ctx.font = '800 9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        const badgeText = badges.join(' ');
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.strokeText(badgeText, 0, plateY - 5);
        ctx.fillStyle = '#0284c7';
        ctx.fillText(badgeText, 0, plateY - 5);
      }

      if (isActive) {
        const bob = Math.sin(nowMs * 0.008) * 4;
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.moveTo(0, nameOffsetY - 12 + bob);
        ctx.lineTo(-6, nameOffsetY - 20 + bob);
        ctx.lineTo(6, nameOffsetY - 20 + bob);
        ctx.closePath();
        ctx.fill();
      }

      ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      const tag = isMe
        ? `★ ${c.name}`
        : c.kind === 'ai'
          ? c.name.startsWith('AI')
            ? c.name
            : `[AI] ${c.name}`
          : c.name;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.strokeText(tag, 0, nameOffsetY);
      ctx.fillStyle = '#0f172a';
      ctx.fillText(tag, 0, nameOffsetY);
      ctx.restore();

      ctx.restore();
    }
  }

  /**
   * Renders summoned WolfPup companions as crisp wireframe wolf triangles with ears, legs,
   * and remaining turn counter label.
   */
  public renderSummons(
    ctx: CanvasRenderingContext2D,
    summons: readonly WolfPupDTO[],
    nowMs: number,
  ): void {
    for (const pup of summons) {
      const bob = Math.sin(nowMs * 0.01 + pup.x * 0.1) * 1.2;
      ctx.save();
      ctx.translate(pup.x, pup.y + bob);

      // Wireframe wolf pup silhouette (flipped to facing)
      ctx.save();
      ctx.scale(pup.facing, 1);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.5;
      ctx.lineJoin = 'round';

      // Body triangle
      ctx.beginPath();
      ctx.moveTo(-10, -4);
      ctx.lineTo(10, -7);
      ctx.lineTo(4, -14);
      ctx.lineTo(-9, -11);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Pointed ears
      ctx.beginPath();
      ctx.moveTo(4, -14);
      ctx.lineTo(6, -20);
      ctx.lineTo(8, -12);
      ctx.moveTo(1, -13);
      ctx.lineTo(2, -19);
      ctx.lineTo(5, -13);
      ctx.stroke();

      // Tiny tail & legs
      ctx.beginPath();
      ctx.moveTo(-9, -10);
      ctx.lineTo(-14, -14);
      ctx.moveTo(-6, -4);
      ctx.lineTo(-7, 0);
      ctx.moveTo(5, -6);
      ctx.lineTo(6, 0);
      ctx.stroke();
      ctx.restore();

      // Remaining turns label
      ctx.font = '800 9px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      const label = `${pup.turnsRemaining}T`;
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.strokeText(label, 0, -23);
      ctx.fillStyle = pup.turnsRemaining <= 1 ? '#dc2626' : '#0f172a';
      ctx.fillText(label, 0, -23);

      ctx.restore();
    }
  }

  private drawAnimalWireframeSilhouette(
    ctx: CanvasRenderingContext2D,
    tank: ReadonlyTankView,
    chassis: TankChassisSpec,
    locomotion: LocomotionProfile,
    _drawW: number,
    drawH: number,
    recoilPx: number,
    isHitFlashing: boolean,
    nowMs: number,
  ): void {
    const strokeColor = isHitFlashing ? '#ef4444' : '#0f172a';
    const fillWash = isHitFlashing ? 'rgba(239, 68, 68, 0.14)' : 'rgba(255, 255, 255, 0.76)';
    const r = chassis.bodyRadius;
    const baseY = resolveSilhouetteBaseY(locomotion, drawH);

    ctx.save();
    ctx.translate(-recoilPx * 0.35, 0);
    ctx.strokeStyle = strokeColor;
    ctx.fillStyle = fillWash;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const drawer = SILHOUETTE_DRAWERS[tank.tankId];
    drawer(ctx, tank, r, baseY, nowMs);

    ctx.restore();
  }
}

type SilhouetteDrawer = (
  ctx: CanvasRenderingContext2D,
  tank: ReadonlyTankView,
  r: number,
  baseY: number,
  nowMs: number,
) => void;

function resolveSilhouetteBaseY(locomotion: LocomotionProfile, drawH: number): number {
  switch (locomotion.kind) {
    case 'tracked':
      return locomotion.loop.topY * drawH;
    case 'quadruped':
      return -locomotion.legHeightPx + 1;
    case 'avian':
      return -locomotion.legHeightPx + 2;
    case 'burrower':
      return -4;
    case 'aquatic':
      return -6;
    case 'spider':
      return -drawH * 0.28;
  }
}

const SILHOUETTE_DRAWERS: Readonly<Record<TankId, SilhouetteDrawer>> = {
  lion(ctx, _tank, r, baseY) {
    // Stout body + mane zig-zag ruff
    ctx.beginPath();
    ctx.moveTo(-r * 1.15, baseY);
    ctx.lineTo(-r * 1.0, baseY - 14);
    ctx.lineTo(r * 0.55, baseY - 16);
    ctx.lineTo(r * 1.0, baseY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Mane zig-zag
    ctx.beginPath();
    ctx.moveTo(r * 0.2, baseY - 16);
    ctx.lineTo(r * 0.5, baseY - 26);
    ctx.lineTo(r * 0.72, baseY - 21);
    ctx.lineTo(r * 0.98, baseY - 27);
    ctx.lineTo(r * 1.12, baseY - 18);
    ctx.lineTo(r * 1.32, baseY - 16);
    ctx.lineTo(r * 1.15, baseY - 8);
    ctx.lineTo(r * 0.9, baseY - 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Tufted tail
    ctx.beginPath();
    ctx.moveTo(-r * 1.1, baseY - 8);
    ctx.quadraticCurveTo(-r * 1.55, baseY - 18, -r * 1.35, baseY - 26);
    ctx.stroke();
  },

  giraffe(ctx, _tank, r, baseY) {
    // Compact body
    ctx.beginPath();
    ctx.moveTo(-r * 1.05, baseY);
    ctx.lineTo(-r * 0.85, baseY - 14);
    ctx.lineTo(r * 0.75, baseY - 16);
    ctx.lineTo(r * 0.95, baseY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Tall neck + elevated turret head + ossicones
    ctx.beginPath();
    ctx.moveTo(r * 0.2, baseY - 15);
    ctx.lineTo(r * 0.05, -36);
    ctx.lineTo(r * 0.48, -36);
    ctx.lineTo(r * 0.65, baseY - 15);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Elevated head
    ctx.beginPath();
    ctx.moveTo(r * 0.0, -36);
    ctx.lineTo(r * 0.82, -39);
    ctx.lineTo(r * 0.78, -32);
    ctx.lineTo(r * 0.05, -31);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Ossicones
    ctx.beginPath();
    ctx.moveTo(r * 0.16, -37);
    ctx.lineTo(r * 0.12, -45);
    ctx.moveTo(r * 0.34, -37);
    ctx.lineTo(r * 0.36, -45);
    ctx.stroke();
  },

  elephant(ctx, _tank, r, baseY) {
    // Massive hull dome
    ctx.beginPath();
    ctx.moveTo(-r * 1.25, baseY);
    ctx.lineTo(-r * 1.15, baseY - 22);
    ctx.lineTo(r * 0.85, baseY - 25);
    ctx.lineTo(r * 1.15, baseY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Big curved ear
    ctx.beginPath();
    ctx.ellipse(r * 0.22, baseY - 16, r * 0.45, 11, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Forward sweeping trunk
    ctx.beginPath();
    ctx.moveTo(r * 0.85, baseY - 20);
    ctx.quadraticCurveTo(r * 1.48, baseY - 18, r * 1.38, baseY - 4);
    ctx.quadraticCurveTo(r * 1.28, baseY - 1, r * 1.12, baseY - 7);
    ctx.stroke();
  },

  turtle(ctx, tank, r, baseY) {
    const shellY = tank.defenseMode ? 0 : baseY;
    // Domed hexagonal shell
    ctx.beginPath();
    ctx.moveTo(-r * 1.22, shellY);
    ctx.lineTo(-r * 0.92, shellY - 18);
    ctx.lineTo(-r * 0.25, shellY - 26);
    ctx.lineTo(r * 0.52, shellY - 24);
    ctx.lineTo(r * 1.15, shellY - 10);
    ctx.lineTo(r * 1.22, shellY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Shell plate ridges
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-r * 0.92, shellY - 18);
    ctx.lineTo(r * 1.0, shellY - 12);
    ctx.moveTo(-r * 0.25, shellY - 26);
    ctx.lineTo(-r * 0.45, shellY);
    ctx.moveTo(r * 0.52, shellY - 24);
    ctx.lineTo(r * 0.32, shellY);
    ctx.stroke();
    ctx.lineWidth = 2;

    if (!tank.defenseMode) {
      // Extended head & tucked tail
      ctx.beginPath();
      ctx.moveTo(r * 1.15, shellY - 10);
      ctx.lineTo(r * 1.52, shellY - 12);
      ctx.lineTo(r * 1.48, shellY - 4);
      ctx.lineTo(r * 1.18, shellY - 2);
      ctx.stroke();
    }
  },

  chameleon(ctx, _tank, r, baseY) {
    // Arched chameleon body
    ctx.beginPath();
    ctx.moveTo(-r * 1.05, baseY);
    ctx.quadraticCurveTo(-r * 0.2, baseY - 28, r * 0.85, baseY - 18);
    ctx.lineTo(r * 1.28, baseY - 13);
    ctx.lineTo(r * 1.02, baseY - 3);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Helmet crest
    ctx.beginPath();
    ctx.moveTo(r * 0.42, baseY - 18);
    ctx.lineTo(r * 0.7, baseY - 29);
    ctx.lineTo(r * 1.02, baseY - 16);
    ctx.stroke();

    // Curled spiral tail
    ctx.beginPath();
    ctx.arc(-r * 1.25, baseY - 8, 8, 0, Math.PI * 1.6);
    ctx.stroke();
  },

  leopard(ctx, _tank, r, baseY) {
    // Sleek arched feline body
    ctx.beginPath();
    ctx.moveTo(-r * 1.25, baseY);
    ctx.quadraticCurveTo(-r * 0.6, baseY - 20, r * 0.5, baseY - 16);
    ctx.lineTo(r * 1.08, baseY - 18);
    ctx.lineTo(r * 1.32, baseY - 11);
    ctx.lineTo(r * 1.0, baseY - 3);
    ctx.lineTo(-r * 0.9, baseY - 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Pointed ear & long sweeping tail
    ctx.beginPath();
    ctx.moveTo(r * 0.86, baseY - 18);
    ctx.lineTo(r * 0.95, baseY - 24);
    ctx.lineTo(r * 1.08, baseY - 18);
    ctx.moveTo(-r * 1.2, baseY - 5);
    ctx.quadraticCurveTo(-r * 1.65, baseY - 18, -r * 1.3, baseY - 24);
    ctx.stroke();
  },

  eagle(ctx, tank, r, baseY, nowMs) {
    // Raptor body
    ctx.beginPath();
    ctx.moveTo(-r * 1.0, baseY - 4);
    ctx.lineTo(-r * 0.2, baseY - 22);
    ctx.lineTo(r * 0.9, baseY - 18);
    ctx.lineTo(r * 1.35, baseY - 12);
    ctx.lineTo(r * 0.95, baseY - 7);
    ctx.lineTo(-r * 0.85, baseY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Wings: wide & flapping when airborne, folded when grounded
    if (tank.airborne) {
      const flap = Math.sin(nowMs * 0.012) * 10;
      ctx.beginPath();
      ctx.moveTo(-r * 0.3, baseY - 18);
      ctx.lineTo(-r * 1.75, baseY - 34 + flap);
      ctx.lineTo(-r * 0.95, baseY - 14 + flap * 0.5);
      ctx.moveTo(r * 0.25, baseY - 18);
      ctx.lineTo(r * 1.6, baseY - 36 - flap * 0.8);
      ctx.lineTo(r * 0.78, baseY - 15 - flap * 0.4);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(-r * 0.3, baseY - 19);
      ctx.lineTo(-r * 1.28, baseY - 10);
      ctx.lineTo(-r * 0.55, baseY - 4);
      ctx.stroke();
    }
  },

  rhinoceros(ctx, _tank, r, baseY) {
    // Heavy armored hump
    ctx.beginPath();
    ctx.moveTo(-r * 1.22, baseY);
    ctx.lineTo(-r * 1.05, baseY - 20);
    ctx.lineTo(r * 0.25, baseY - 26);
    ctx.lineTo(r * 0.92, baseY - 16);
    ctx.lineTo(r * 1.18, baseY - 6);
    ctx.lineTo(r * 1.02, baseY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Stout front horn
    ctx.beginPath();
    ctx.moveTo(r * 0.85, baseY - 15);
    ctx.lineTo(r * 1.48, baseY - 26);
    ctx.lineTo(r * 1.18, baseY - 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  },

  crocodile(ctx, _tank, r, baseY) {
    // Low armored profile + long toothed snout
    ctx.beginPath();
    ctx.moveTo(-r * 1.45, baseY - 4);
    ctx.lineTo(-r * 0.8, baseY - 14);
    ctx.lineTo(r * 0.45, baseY - 15);
    ctx.lineTo(r * 1.55, baseY - 10);
    ctx.lineTo(r * 1.52, baseY - 4);
    ctx.lineTo(r * 0.65, baseY - 2);
    ctx.lineTo(-r * 1.2, baseY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Toothed snout zig-zag
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(r * 0.72, baseY - 7);
    ctx.lineTo(r * 0.86, baseY - 4);
    ctx.lineTo(r * 1.0, baseY - 7);
    ctx.lineTo(r * 1.14, baseY - 4);
    ctx.lineTo(r * 1.28, baseY - 7);
    ctx.lineTo(r * 1.42, baseY - 4);
    ctx.stroke();
    ctx.lineWidth = 2;
  },

  wolf(ctx, _tank, r, baseY) {
    // Angular lupine body + pointed ears + bushy tail
    ctx.beginPath();
    ctx.moveTo(-r * 1.05, baseY);
    ctx.lineTo(-r * 0.9, baseY - 16);
    ctx.lineTo(r * 0.52, baseY - 18);
    ctx.lineTo(r * 1.15, baseY - 14);
    ctx.lineTo(r * 1.32, baseY - 9);
    ctx.lineTo(r * 0.88, baseY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Pointed ears
    ctx.beginPath();
    ctx.moveTo(r * 0.45, baseY - 18);
    ctx.lineTo(r * 0.55, baseY - 28);
    ctx.lineTo(r * 0.72, baseY - 17);
    ctx.moveTo(r * 0.72, baseY - 17);
    ctx.lineTo(r * 0.88, baseY - 26);
    ctx.lineTo(r * 0.95, baseY - 15);
    ctx.stroke();

    // Bushy tail
    ctx.beginPath();
    ctx.moveTo(-r * 0.92, baseY - 14);
    ctx.lineTo(-r * 1.55, baseY - 20);
    ctx.lineTo(-r * 1.35, baseY - 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  },

  mole(ctx, tank, r, baseY) {
    if (tank.burrowed) {
      // Dirt mound dome underground
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.25, Math.PI, 0, false);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-r * 0.8, -4);
      ctx.lineTo(-r * 0.4, -12);
      ctx.moveTo(0, -16);
      ctx.lineTo(r * 0.35, -6);
      ctx.moveTo(r * 0.65, -4);
      ctx.lineTo(r * 0.9, -10);
      ctx.stroke();
      ctx.lineWidth = 2;
    } else {
      // Low rounded mole body + digging claws
      ctx.beginPath();
      ctx.moveTo(-r * 1.15, baseY);
      ctx.quadraticCurveTo(-r * 0.1, baseY - 24, r * 1.0, baseY - 12);
      ctx.lineTo(r * 1.3, baseY - 6);
      ctx.lineTo(r * 1.05, baseY);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Front digging claws
      ctx.beginPath();
      ctx.moveTo(r * 0.95, baseY - 2);
      ctx.lineTo(r * 1.38, baseY - 2);
      ctx.moveTo(r * 1.02, baseY - 5);
      ctx.lineTo(r * 1.44, baseY - 7);
      ctx.moveTo(r * 0.95, baseY + 1);
      ctx.lineTo(r * 1.32, baseY + 3);
      ctx.stroke();
    }
  },

  shark(ctx, _tank, r, baseY) {
    // Streamlined torpedo hull + dorsal fin + caudal tail fin
    ctx.beginPath();
    ctx.moveTo(-r * 1.35, baseY - 10);
    ctx.quadraticCurveTo(-r * 0.15, baseY - 24, r * 1.38, baseY - 11);
    ctx.quadraticCurveTo(r * 0.25, baseY + 2, -r * 1.35, baseY - 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Dorsal fin
    ctx.beginPath();
    ctx.moveTo(-r * 0.22, baseY - 19);
    ctx.lineTo(-r * 0.48, baseY - 34);
    ctx.lineTo(r * 0.18, baseY - 18);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Forked caudal tail fin
    ctx.beginPath();
    ctx.moveTo(-r * 1.25, baseY - 10);
    ctx.lineTo(-r * 1.72, baseY - 24);
    ctx.lineTo(-r * 1.5, baseY - 10);
    ctx.lineTo(-r * 1.72, baseY + 1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  },
};
