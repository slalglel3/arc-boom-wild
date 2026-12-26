import type { ReadonlyMatchView } from '../engine/core/MatchViews.js';
import { HOMING_ACQUIRE_RADIUS } from '../engine/core/PhysicsConstants.js';
import { TankRegistry, tankRegistry } from '../registry/TankRegistry.js';
import type { CameraController } from './CameraController.js';
import { resolveTankCenter, resolveTankMuzzle } from './TankRenderer.js';

export interface DebugOverlayConfig {
  enabled: boolean;
  showHitboxes: boolean;
  showMuzzles: boolean;
  showSlopes: boolean;
  showHomingCones: boolean;
  showHazards: boolean;
  showCamera: boolean;
  showStats: boolean;
}

const DEFAULT_DEBUG_CONFIG: DebugOverlayConfig = {
  enabled: false,
  showHitboxes: true,
  showMuzzles: true,
  showSlopes: true,
  showHomingCones: true,
  showHazards: true,
  showCamera: true,
  showStats: true,
};

const HOMING_CONE_HALF_ANGLE_RAD = Math.acos(0.42);

/**
 * Renders world-space and screen-space light-theme blueprint engineering overlays for verifying
 * Tank hitboxes, muzzle geometry, terrain slopes, homing cones, orbital columns, hazards, and camera state.
 */
export class DebugOverlayRenderer {
  private readonly tankReg: TankRegistry;
  private config: DebugOverlayConfig;

  constructor(
    initialConfig?: Partial<DebugOverlayConfig>,
    tanksReg: TankRegistry = tankRegistry,
  ) {
    this.tankReg = tanksReg;
    this.config = {
      ...DEFAULT_DEBUG_CONFIG,
      ...initialConfig,
    };
  }

  public getConfig(): DebugOverlayConfig {
    return { ...this.config };
  }

  public setConfig(patch: Partial<DebugOverlayConfig>): void {
    this.config = {
      ...this.config,
      ...patch,
    };
  }

  public renderWorldOverlays(
    ctx: CanvasRenderingContext2D,
    view: ReadonlyMatchView,
    camera: CameraController,
  ): void {
    if (!this.config.enabled) {
      return;
    }

    ctx.save();
    ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';

    for (const tank of view.combatants) {
      if (!tank.alive) {
        continue;
      }

      if (this.config.showHitboxes) {
        const center = resolveTankCenter(tank);
        const rx = tank.bodyRadius + 3;
        const ry = Math.max(14, tank.bodyRadius * 0.85);

        ctx.save();
        ctx.strokeStyle = '#4f46e5';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.ellipse(center.x, center.y, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#4f46e5';
        ctx.beginPath();
        ctx.arc(center.x, center.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.fillText(
          `S${tank.slotIndex} (${Math.round(rx)}x${Math.round(ry)})`,
          center.x + rx + 4,
          center.y + 3,
        );
        ctx.restore();
      }

      if (this.config.showMuzzles) {
        const chassis = this.tankReg.get(tank.tankId).chassis;
        const muzzle = resolveTankMuzzle(tank, chassis);

        ctx.save();
        ctx.strokeStyle = '#0d9488';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(muzzle.pivotX, muzzle.pivotY);
        ctx.lineTo(muzzle.x, muzzle.y);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(13, 148, 136, 0.72)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(muzzle.x, muzzle.y);
        ctx.lineTo(muzzle.x + Math.cos(muzzle.rad) * 32, muzzle.y + Math.sin(muzzle.rad) * 32);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#dc2626';
        ctx.beginPath();
        ctx.arc(muzzle.pivotX, muzzle.pivotY, 2.6, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#0d9488';
        ctx.beginPath();
        ctx.arc(muzzle.x, muzzle.y, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      if (this.config.showSlopes) {
        const slopeRad = (tank.slopeDeg * Math.PI) / 180;
        const tx = Math.cos(slopeRad) * 26;
        const ty = Math.sin(slopeRad) * 26;
        const nx = Math.sin(slopeRad) * 22;
        const ny = -Math.cos(slopeRad) * 22;

        ctx.save();
        ctx.strokeStyle = '#0d9488';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(tank.x - tx, tank.y - ty);
        ctx.lineTo(tank.x + tx, tank.y + ty);
        ctx.stroke();

        ctx.strokeStyle = '#4f46e5';
        ctx.beginPath();
        ctx.moveTo(tank.x, tank.y);
        ctx.lineTo(tank.x + nx, tank.y + ny);
        ctx.stroke();

        ctx.fillStyle = '#0f172a';
        ctx.fillText(`${tank.slopeDeg.toFixed(1)}°`, tank.x + 8, tank.y + 13);
        ctx.restore();
      }
    }

    if (this.config.showHomingCones) {
      for (const p of view.liveProjectiles) {
        if (!p.launched || p.impacted) {
          continue;
        }
        const velAngle = Math.atan2(p.vy, p.vx);
        const speed = Math.hypot(p.vx, p.vy);
        const vecLen = Math.min(72, Math.max(18, speed * 0.08));

        ctx.save();
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x + Math.cos(velAngle) * vecLen, p.y + Math.sin(velAngle) * vecLen);
        ctx.stroke();

        if (p.seed.behaviorId === 'homing') {
          ctx.fillStyle = 'rgba(13, 148, 136, 0.09)';
          ctx.strokeStyle = '#0d9488';
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.arc(
            p.x,
            p.y,
            HOMING_ACQUIRE_RADIUS,
            velAngle - HOMING_CONE_HALF_ANGLE_RAD,
            velAngle + HOMING_CONE_HALF_ANGLE_RAD,
          );
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (p.seed.behaviorId === 'orbital') {
          const halfW = p.seed.explosionRadius * 0.62;
          ctx.fillStyle = 'rgba(79, 70, 229, 0.07)';
          ctx.strokeStyle = '#4f46e5';
          ctx.setLineDash([5, 4]);
          ctx.fillRect(p.x - halfW, 0, halfW * 2, Math.min(view.terrain.height, p.y + 220));
          ctx.strokeRect(p.x - halfW, 0, halfW * 2, Math.min(view.terrain.height, p.y + 220));
          ctx.setLineDash([]);
        }
        ctx.restore();
      }
    }

    if (this.config.showHazards) {
      for (const h of view.hazards) {
        ctx.save();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.arc(h.x, h.y, h.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.strokeStyle = '#dc2626';
        ctx.beginPath();
        ctx.moveTo(h.x - 6, h.y);
        ctx.lineTo(h.x + 6, h.y);
        ctx.moveTo(h.x, h.y - 6);
        ctx.lineTo(h.x, h.y + 6);
        ctx.stroke();

        ctx.fillStyle = '#0f172a';
        ctx.fillText(
          `HAZ -${h.damagePerTurn} (${h.turnsRemaining}T)`,
          h.x - 36,
          h.y - h.radius - 6,
        );
        ctx.restore();
      }
    }

    if (this.config.showCamera) {
      const cam = camera.getState();
      ctx.save();
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cam.x - 14, cam.y);
      ctx.lineTo(cam.x + 14, cam.y);
      ctx.moveTo(cam.x, cam.y - 14);
      ctx.lineTo(cam.x, cam.y + 14);
      ctx.stroke();

      ctx.strokeStyle = '#4f46e5';
      ctx.beginPath();
      ctx.arc(cam.x, cam.y, 7, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.fillText(`CAM:${cam.focusState}`, cam.x + 12, cam.y - 8);
      ctx.restore();
    }

    ctx.restore();
  }

  public renderScreenHud(
    ctx: CanvasRenderingContext2D,
    view: ReadonlyMatchView,
    camera: CameraController,
    viewW: number,
    viewH: number,
    fps: number,
  ): void {
    if (!this.config.enabled || !this.config.showStats) {
      return;
    }

    const cam = camera.getState();
    const lines = [
      `ARC-BOOM DEBUG | ${Math.round(viewW)}x${Math.round(viewH)} | ${fps.toFixed(0)} FPS`,
      `TURN ${view.turnNumber} (${view.phase}) | ACTIVE S${view.activeSlotIndex ?? '-'} | WIND ${view.wind}`,
      `CAM [${camera.getMode()}/${cam.focusState}] (${cam.x.toFixed(0)}, ${cam.y.toFixed(0)}) z=${cam.zoom.toFixed(2)} tr=${cam.trauma.toFixed(2)}`,
      `CRATERS ${view.terrain.getCraters().length} | HAZARDS ${view.hazards.length} | PROJ ${view.liveProjectiles.length}`,
    ];

    ctx.save();
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    const padX = 10;
    const padY = 8;
    const lineH = 15;
    let maxW = 0;
    for (const line of lines) {
      maxW = Math.max(maxW, ctx.measureText(line).width);
    }

    const boxW = maxW + padX * 2;
    const boxH = lines.length * lineH + padY * 2;

    const boxX = 8;
    const boxY = 38;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.5;
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeRect(boxX, boxY, boxW, boxH);

    ctx.fillStyle = '#0f172a';
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i]!, boxX + padX, boxY + padY + i * lineH);
    }
    ctx.restore();
  }
}
