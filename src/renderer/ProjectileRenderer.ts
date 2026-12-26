import type { LiveProjectileView } from '../engine/entities/Projectile.js';
import type { ProjectileShapeStyle } from '../registry/TankModule.js';
import { TankRegistry, tankRegistry } from '../registry/TankRegistry.js';

/**
 * Renders live airborne projectiles as pure wireframe blueprint geometry using
 * WeaponVfxDescriptor.projectileShape and projectileScale from TankRegistry.
 */
export class ProjectileRenderer {
  private readonly tankReg: TankRegistry;

  constructor(tanksReg: TankRegistry = tankRegistry) {
    this.tankReg = tanksReg;
  }

  public renderAll(
    ctx: CanvasRenderingContext2D,
    projectiles: readonly LiveProjectileView[],
    nowMs: number,
  ): void {
    for (const p of projectiles) {
      if (!p.launched || p.impacted) {
        continue;
      }
      this.renderProjectile(ctx, p, nowMs);
    }
  }

  public renderProjectile(
    ctx: CanvasRenderingContext2D,
    p: LiveProjectileView,
    nowMs: number,
  ): void {
    const weapon = this.tankReg.get(p.seed.tankId).weapons[p.seed.weaponSlot - 1];
    const shape: ProjectileShapeStyle = weapon.vfx.projectileShape;
    const scale = weapon.vfx.projectileScale ?? 1;
    const angle = Math.atan2(p.vy, p.vx);
    const pulse = 0.85 + Math.sin(nowMs * 0.025) * 0.15;

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(angle);
    if (scale !== 1) {
      ctx.scale(scale, scale);
    }
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    let arrowTipX = 14;

    switch (shape) {
      case 'acid_pod': {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(11, 0);
        ctx.lineTo(-8, -5.5);
        ctx.lineTo(-5.5, 0);
        ctx.lineTo(-8, 5.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = '#16a34a';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(1.5, 0, 5.5, 3, 0, 0, Math.PI * 2);
        ctx.stroke();
        arrowTipX = 15;
        break;
      }

      case 'tesla_sphere': {
        const r = 7.5;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (Math.PI * 2 * i) / 6 + nowMs * 0.015;
          const rx = Math.cos(a) * r * 1.1;
          const ry = Math.sin(a) * r * 1.1;
          if (i === 0) {
            ctx.moveTo(rx, ry);
          } else {
            ctx.lineTo(rx, ry);
          }
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.55 * pulse, 0, Math.PI * 2);
        ctx.stroke();
        arrowTipX = 13;
        break;
      }

      case 'flame_comet': {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(11, 0);
        ctx.quadraticCurveTo(0, -7.5, -13, -3);
        ctx.lineTo(-8.5, 0);
        ctx.lineTo(-13, 3);
        ctx.quadraticCurveTo(0, 7.5, 11, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = '#ea580c';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(2.5, 0, 4 * pulse, 0, Math.PI * 2);
        ctx.stroke();
        arrowTipX = 15;
        break;
      }

      case 'rail_slug': {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(13, 0);
        ctx.lineTo(-9, -4.2);
        ctx.lineTo(-9, 4.2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = '#7c3aed';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(-2, 0, 2.8, 7.5, 0, 0, Math.PI * 2);
        ctx.stroke();
        arrowTipX = 17;
        break;
      }

      case 'stealth_dart': {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(12.5, 0);
        ctx.lineTo(-10, -5);
        ctx.lineTo(-6, 0);
        ctx.lineTo(-10, 5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = '#059669';
        ctx.lineWidth = 1.3;
        ctx.strokeRect(-3, -1.5, 6.5, 3);
        arrowTipX = 16;
        break;
      }

      case 'tracer_bullet': {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.8;
        ctx.fillRect(-8, -2.6, 16, 5.2);
        ctx.strokeRect(-8, -2.6, 16, 5.2);

        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(-2, 0);
        ctx.lineTo(6, 0);
        ctx.stroke();
        arrowTipX = 13;
        break;
      }

      case 'finned_rocket': {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.8;
        ctx.fillRect(-7, -2.8, 12, 5.6);
        ctx.strokeRect(-7, -2.8, 12, 5.6);

        ctx.beginPath();
        ctx.moveTo(11, 0);
        ctx.lineTo(5, -3.5);
        ctx.lineTo(5, 3.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(-10, -5, 4, 2.2);
        ctx.strokeRect(-10, 2.8, 4, 2.2);
        arrowTipX = 15;
        break;
      }

      case 'orbital_beacon': {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(0, 0, 6.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.arc(0, 0, 9.8 * pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        arrowTipX = 14;
        break;
      }

      case 'heavy_siege': {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.ellipse(0, 0, 9.5, 5.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(3.5, 0, 3.6, -Math.PI * 0.5, Math.PI * 0.5);
        ctx.stroke();
        arrowTipX = 14;
        break;
      }

      case 'standard_shell': {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.ellipse(0, 0, 8, 4.6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(-4, 0);
        ctx.lineTo(4, 0);
        ctx.stroke();
        arrowTipX = 13;
        break;
      }
    }

    // Small velocity direction arrow tip
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(arrowTipX - 3.5, -3);
    ctx.lineTo(arrowTipX, 0);
    ctx.lineTo(arrowTipX - 3.5, 3);
    ctx.stroke();

    ctx.restore();
  }
}
