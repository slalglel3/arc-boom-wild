import type { DomainEvent } from '../engine/core/DomainEvents.js';
import type { ReadonlyMatchView } from '../engine/core/MatchViews.js';
import { MapRegistry, mapRegistry } from '../engine/terrain/MapRegistry.js';
import type { ProjectileSeed } from '../engine/weapons/WeaponBehavior.js';
import type {
  ExplosionVfxStyle,
  MuzzleVfxStyle,
  TrailVfxStyle,
} from '../registry/TankModule.js';
import { TankRegistry, tankRegistry } from '../registry/TankRegistry.js';

export interface VfxParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  gravity: number;
  kind: 'spark' | 'smoke' | 'debris' | 'ember' | 'acid';
}

export interface VfxFireball {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface VfxShockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface VfxBeam {
  x: number;
  y: number;
  width: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface VfxLightningArc {
  points: Array<{ x: number; y: number }>;
  color: string;
  width: number;
  life: number;
  maxLife: number;
}

export interface VfxFloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

interface VfxBlastRef {
  x: number;
  y: number;
  radius: number;
  color: string;
  life: number;
  maxLife: number;
}

interface WindStreak {
  x: number;
  y: number;
  len: number;
  speedMul: number;
  alpha: number;
}

export interface VfxEventReaction {
  readonly traumaDelta: number;
  readonly hitstopMs: number;
}

const RECOIL_DURATION_MS = 240;
const HIT_FLASH_DURATION_MS = 480;

function toBlueprintAccent(color: string): string {
  const lower = color.trim().toLowerCase();
  switch (lower) {
    case '#ffffff':
    case '#fef08a':
    case '#fde047':
    case '#ffedd5':
      return '#dc2626';
    case '#67e8f9':
    case '#bae6fd':
    case '#7dd3fc':
    case '#38bdf8':
      return '#0284c7';
    case '#c084fc':
    case '#e879f9':
      return '#7c3aed';
    case '#bef264':
    case '#ecfccb':
    case '#a3e635':
    case '#22c55e':
      return '#16a34a';
    case '#f97316':
    case '#fb923c':
      return '#ea580c';
    case '#cbd5e1':
    case '#94a3b8':
    case '#334155':
    case '#475569':
      return '#475569';
    default:
      return color;
  }
}

function buildJaggedBolt(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  segments = 6,
  jitter = 18,
): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [{ x: x1, y: y1 }];
  for (let i = 1; i < segments; i++) {
    const t = i / segments;
    pts.push({
      x: x1 + (x2 - x1) * t + (Math.random() - 0.5) * jitter,
      y: y1 + (y2 - y1) * t + (Math.random() - 0.5) * jitter,
    });
  }
  pts.push({ x: x2, y: y2 });
  return pts;
}

function createInitialWindStreaks(): WindStreak[] {
  return Array.from({ length: 34 }, (_, i) => ({
    x: (i * 197) % 2200,
    y: 40 + ((i * 131) % 720),
    len: 28 + (i % 5) * 14,
    speedMul: 0.7 + (i % 4) * 0.25,
    alpha: 0.35 + (i % 3) * 0.12,
  }));
}

/**
 * Stateful world VFX system rendering pure wireframe blueprint rings, blast-radius guides,
 * jagged lightning polylines, dashed orbital columns, hollow trail dots, debris ticks,
 * slate wind arrows, and high-contrast monospace floating texts on white backgrounds.
 */
export class VfxSystem {
  private readonly tankReg: TankRegistry;
  private readonly mapReg: MapRegistry;

  private particles: VfxParticle[] = [];
  private fireballs: VfxFireball[] = [];
  private shockwaves: VfxShockwave[] = [];
  private blastRefs: VfxBlastRef[] = [];
  private beams: VfxBeam[] = [];
  private lightningArcs: VfxLightningArc[] = [];
  private floatingTexts: VfxFloatingText[] = [];
  private windStreaks: WindStreak[] = createInitialWindStreaks();
  private readonly hitFlashes = new Map<number, number>();
  private readonly recoilUntilMs = new Map<number, number>();
  private readonly prevMovedPos = new Map<number, { x: number; y: number }>();

  constructor(tanksReg: TankRegistry = tankRegistry, mapsReg: MapRegistry = mapRegistry) {
    this.tankReg = tanksReg;
    this.mapReg = mapsReg;
  }

  public reset(): void {
    this.particles = [];
    this.fireballs = [];
    this.shockwaves = [];
    this.blastRefs = [];
    this.beams = [];
    this.lightningArcs = [];
    this.floatingTexts = [];
    this.hitFlashes.clear();
    this.recoilUntilMs.clear();
    this.prevMovedPos.clear();
    this.windStreaks = createInitialWindStreaks();
  }

  public getRecoilPx(slotIndex: number, nowMs: number): number {
    const until = this.recoilUntilMs.get(slotIndex) ?? 0;
    return nowMs < until ? ((until - nowMs) / RECOIL_DURATION_MS) * 6 : 0;
  }

  public isHitFlashing(slotIndex: number, nowMs: number): boolean {
    const until = this.hitFlashes.get(slotIndex) ?? 0;
    return nowMs < until;
  }

  public handleDomainEvent(
    ev: DomainEvent,
    view: ReadonlyMatchView,
    nowMs: number,
  ): VfxEventReaction {
    switch (ev.kind) {
      case 'MuzzleFired': {
        this.recoilUntilMs.set(ev.shooterSlotIndex, nowMs + RECOIL_DURATION_MS);
        const weapon = this.tankReg.get(ev.tankId).weapons[ev.weaponSlot - 1];
        this.spawnMuzzleVfx(
          ev.x,
          ev.y,
          ev.angleRad,
          weapon.vfx.muzzleStyle,
          weapon.vfx.muzzleAccent,
          weapon.color,
        );
        return { traumaDelta: 0, hitstopMs: 0 };
      }

      case 'ProjectileImpacted': {
        const weapon = this.tankReg.get(ev.seed.tankId).weapons[ev.seed.weaponSlot - 1];
        const mapDef = this.mapReg.getDefinition(view.mapId);
        const imp = ev.impact;

        if (imp.outOfBounds) {
          const clampedX = Math.max(120, Math.min(mapDef.width - 120, imp.x));
          const clampedY = Math.max(140, Math.min(mapDef.height - 180, imp.y - 30));
          this.floatingTexts.push({
            x: clampedX,
            y: clampedY,
            vy: -30,
            text: '장외!',
            color: '#475569',
            life: 1.4,
            maxLife: 1.4,
          });
          return { traumaDelta: 0, hitstopMs: 0 };
        }

        const blastR = Math.max(36, ev.seed.explosionRadius);
        this.spawnExplosionVfx(
          imp.x,
          imp.y,
          Math.max(24, ev.seed.explosionRadius || 30),
          ev.seed.color,
          weapon.vfx.explosion,
        );

        for (const dmg of imp.damageEvents) {
          this.hitFlashes.set(dmg.targetSlotIndex, nowMs + HIT_FLASH_DURATION_MS);
          const target = view.combatants.find((c) => c.slotIndex === dmg.targetSlotIndex);
          const tx = target?.x ?? imp.x;
          const ty = target?.y ?? imp.y;

          if (dmg.killed) {
            this.fireballs.push({
              x: tx,
              y: ty - 16,
              radius: 14,
              maxRadius: 72,
              color: '#dc2626',
              life: 0.55,
              maxLife: 0.55,
            });
            this.floatingTexts.push({
              x: tx,
              y: ty - 72,
              vy: -56,
              text: '격파!',
              color: '#dc2626',
              life: 1.6,
              maxLife: 1.6,
            });
          } else if (dmg.delayPenalty && dmg.delayPenalty > 0) {
            this.floatingTexts.push({
              x: tx,
              y: ty - 72,
              vy: -42,
              text: `EMP 지연 +${dmg.delayPenalty}`,
              color: '#0284c7',
              life: 1.45,
              maxLife: 1.45,
            });
          }

          this.floatingTexts.push({
            x: tx + (Math.random() - 0.5) * 18,
            y: ty - 46,
            vy: -52,
            text: dmg.damage >= 260 ? `치명타 -${dmg.damage}!` : `-${dmg.damage}`,
            color: dmg.damage >= 260 ? '#dc2626' : '#0f172a',
            life: 1.55,
            maxLife: 1.55,
          });
        }

        return {
          traumaDelta: Math.min(1, 0.58 + blastR / 95),
          hitstopMs: imp.damageEvents.length > 0 ? 65 : 0,
        };
      }

      case 'TankFell': {
        const mapDef = this.mapReg.getDefinition(view.mapId);
        const isDrown = ev.reason === 'drown';
        this.floatingTexts.push({
          x: ev.x,
          y: isDrown ? Math.min(mapDef.height - 60, ev.y - 24) : mapDef.height - 80,
          vy: -50,
          text: isDrown ? 'DROWN KO!' : '번지 KO!',
          color: isDrown ? '#0284c7' : '#dc2626',
          life: 1.5,
          maxLife: 1.5,
        });
        for (let k = 0; k < 12; k++) {
          this.particles.push({
            x: ev.x + (Math.random() - 0.5) * 32,
            y: ev.y,
            vx: (Math.random() - 0.5) * 140,
            vy: -90 - Math.random() * 160,
            radius: 3 + Math.random() * 3,
            color: '#0284c7',
            alpha: 0.9,
            life: 0.55,
            maxLife: 0.55,
            gravity: 340,
            kind: 'spark',
          });
        }
        return { traumaDelta: 0.25, hitstopMs: 0 };
      }

      case 'WaterEntered': {
        // Expanding concentric cyan rings + splash ticks
        this.shockwaves.push(
          {
            x: ev.x,
            y: ev.y,
            radius: 4,
            maxRadius: 34,
            color: '#0284c7',
            life: 0.48,
            maxLife: 0.48,
          },
          {
            x: ev.x,
            y: ev.y,
            radius: 2,
            maxRadius: 20,
            color: '#0f172a',
            life: 0.34,
            maxLife: 0.34,
          },
        );
        for (let k = 0; k < 8; k++) {
          this.particles.push({
            x: ev.x + (Math.random() - 0.5) * 14,
            y: ev.y,
            vx: (Math.random() - 0.5) * 110,
            vy: -80 - Math.random() * 110,
            radius: 2 + Math.random() * 2,
            color: '#0284c7',
            alpha: 0.9,
            life: 0.42,
            maxLife: 0.42,
            gravity: 300,
            kind: 'spark',
          });
        }
        return { traumaDelta: 0, hitstopMs: 0 };
      }

      case 'GroundTremor': {
        const src = view.combatants.find((c) => c.slotIndex === ev.sourceSlotIndex);
        const y = src?.y ?? view.terrain.waterLevelY - 40;
        this.blastRefs.push({
          x: ev.centerX,
          y,
          radius: ev.radius,
          color: '#0f172a',
          life: 0.72,
          maxLife: 0.72,
        });
        this.shockwaves.push({
          x: ev.centerX,
          y,
          radius: 16,
          maxRadius: ev.radius,
          color: '#475569',
          life: 0.52,
          maxLife: 0.52,
        });
        this.floatingTexts.push({
          x: ev.centerX,
          y: y - 58,
          vy: -30,
          text: 'TREMOR!',
          color: '#475569',
          life: 1.0,
          maxLife: 1.0,
        });
        return { traumaDelta: 0.38, hitstopMs: 0 };
      }

      case 'CritTriggered': {
        const target = view.combatants.find((c) => c.slotIndex === ev.slotIndex);
        if (target) {
          this.floatingTexts.push({
            x: target.x,
            y: target.y - 84,
            vy: -48,
            text: 'CRIT x2!',
            color: '#dc2626',
            life: 1.35,
            maxLife: 1.35,
          });
        }
        return { traumaDelta: 0.25, hitstopMs: 0 };
      }

      case 'CrocodileThrow': {
        this.shockwaves.push({
          x: ev.toX,
          y: ev.toY,
          radius: 6,
          maxRadius: 42,
          color: '#16a34a',
          life: 0.45,
          maxLife: 0.45,
        });
        this.floatingTexts.push({
          x: ev.toX,
          y: ev.toY - 68,
          vy: -44,
          text: 'CHOMP & THROW!',
          color: '#16a34a',
          life: 1.4,
          maxLife: 1.4,
        });
        return { traumaDelta: 0.35, hitstopMs: 45 };
      }

      case 'WolfPupExploded': {
        const r = Math.max(20, ev.crater.radius);
        this.blastRefs.push({
          x: ev.x,
          y: ev.y,
          radius: r,
          color: '#0f172a',
          life: 0.65,
          maxLife: 0.65,
        });
        this.shockwaves.push({
          x: ev.x,
          y: ev.y,
          radius: 6,
          maxRadius: r * 1.9,
          color: '#dc2626',
          life: 0.48,
          maxLife: 0.48,
        });
        this.floatingTexts.push({
          x: ev.x,
          y: ev.y - 44,
          vy: -48,
          text: 'BITE BOOM!',
          color: '#dc2626',
          life: 1.25,
          maxLife: 1.25,
        });
        for (const dmg of ev.damageEvents) {
          this.hitFlashes.set(dmg.targetSlotIndex, nowMs + HIT_FLASH_DURATION_MS);
          const target = view.combatants.find((c) => c.slotIndex === dmg.targetSlotIndex);
          this.floatingTexts.push({
            x: target?.x ?? ev.x,
            y: (target?.y ?? ev.y) - 62,
            vy: -44,
            text: `-${dmg.damage}`,
            color: '#0f172a',
            life: 1.2,
            maxLife: 1.2,
          });
        }
        return { traumaDelta: 0.32, hitstopMs: ev.damageEvents.length > 0 ? 40 : 0 };
      }

      case 'StatusTicked': {
        const target = view.combatants.find((c) => c.slotIndex === ev.slotIndex);
        if (target) {
          this.hitFlashes.set(ev.slotIndex, nowMs + HIT_FLASH_DURATION_MS);
          const prefix =
            ev.status === 'bleed'
              ? 'LEAK'
              : ev.status === 'suffocation'
                ? 'SUFFOCATE'
                : 'FALL';
          const color =
            ev.status === 'bleed'
              ? '#d97706'
              : ev.status === 'suffocation'
                ? '#475569'
                : '#dc2626';
          this.floatingTexts.push({
            x: target.x,
            y: target.y - 74,
            vy: -40,
            text: `${prefix} -${ev.damage}`,
            color,
            life: 1.35,
            maxLife: 1.35,
          });
        }
        return { traumaDelta: 0.12, hitstopMs: 0 };
      }

      case 'HazardTicked': {
        let anyHit = false;
        for (const tick of ev.ticks) {
          const target = view.combatants.find((c) => c.slotIndex === tick.slotIndex);
          if (!target) {
            continue;
          }
          anyHit = true;
          this.hitFlashes.set(tick.slotIndex, nowMs + HIT_FLASH_DURATION_MS);
          if (tick.killed) {
            this.fireballs.push({
              x: target.x,
              y: target.y - 16,
              radius: 14,
              maxRadius: 72,
              color: '#dc2626',
              life: 0.55,
              maxLife: 0.55,
            });
            this.floatingTexts.push({
              x: target.x,
              y: target.y - 72,
              vy: -56,
              text: '격파!',
              color: '#dc2626',
              life: 1.6,
              maxLife: 1.6,
            });
          }
          this.floatingTexts.push({
            x: target.x,
            y: target.y - 46,
            vy: -42,
            text: `HAZARD -${tick.damage}`,
            color: '#ea580c',
            life: 1.35,
            maxLife: 1.35,
          });
        }
        return { traumaDelta: anyHit ? 0.16 : 0, hitstopMs: 0 };
      }

      case 'TraitActivated': {
        const actor = view.combatants.find((c) => c.slotIndex === ev.slotIndex);
        if (actor) {
          this.floatingTexts.push({
            x: actor.x,
            y: actor.y - 86,
            vy: -36,
            text: ev.label,
            color: '#0284c7',
            life: 0.95,
            maxLife: 0.95,
          });
        }
        return { traumaDelta: 0, hitstopMs: 0 };
      }

      case 'WolfPupSpawned':
        return { traumaDelta: 0, hitstopMs: 0 };

      case 'TurnPassed': {
        this.floatingTexts.push({
          x: ev.x,
          y: ev.y - 55,
          vy: -32,
          text: '턴 패스',
          color: '#475569',
          life: 1.0,
          maxLife: 1.0,
        });
        return { traumaDelta: 0, hitstopMs: 0 };
      }

      case 'TankMoved': {
        const prev = this.prevMovedPos.get(ev.slotIndex);
        this.prevMovedPos.set(ev.slotIndex, { x: ev.x, y: ev.y });
        if (!ev.alive) {
          return { traumaDelta: 0, hitstopMs: 0 };
        }
        const dx = prev ? ev.x - prev.x : ev.facing * 2;
        const dy = prev ? ev.y - prev.y : 0;
        if (Math.abs(dx) > 0.05) {
          const dirSign = Math.sign(dx);
          if (Math.abs(dy) >= 1.5) {
            for (let k = 0; k < 2; k++) {
              this.particles.push({
                x: ev.x - dirSign * 14 + (Math.random() - 0.5) * 10,
                y: ev.y - 2,
                vx: -dirSign * (26 + Math.random() * 35),
                vy: -24 - Math.random() * 32,
                radius: 2 + Math.random() * 2,
                color: '#0f172a',
                alpha: 0.8,
                life: 0.34,
                maxLife: 0.34,
                gravity: 140,
                kind: 'debris',
              });
            }
          }
          if (Math.random() < 0.65) {
            this.particles.push({
              x: ev.x - dirSign * 20 + (Math.random() - 0.5) * 8,
              y: ev.y - 2,
              vx: -dirSign * (18 + Math.random() * 26),
              vy: -12 - Math.random() * 22,
              radius: 2.5 + Math.random() * 2.5,
              color: '#64748b',
              alpha: 0.7,
              life: 0.42,
              maxLife: 0.42,
              gravity: 28,
              kind: 'smoke',
            });
          }
        }
        return { traumaDelta: 0, hitstopMs: 0 };
      }

      case 'TankAimed':
      case 'TurnStarted':
      case 'TurnResolved':
      case 'MatchEnded':
        return { traumaDelta: 0, hitstopMs: 0 };
    }
  }

  public spawnFlightTrail(seed: ProjectileSeed, x: number, y: number): void {
    if (Math.random() > 0.86) {
      return;
    }
    const weapon = this.tankReg.get(seed.tankId).weapons[seed.weaponSlot - 1];
    const style: TrailVfxStyle = weapon.vfx.trailStyle;

    switch (style) {
      case 'ember':
        this.particles.push({
          x: x + (Math.random() - 0.5) * 4,
          y: y + (Math.random() - 0.5) * 4,
          vx: (Math.random() - 0.5) * 24,
          vy: -10 - Math.random() * 20,
          radius: 2.6 + Math.random() * 2.2,
          color: Math.random() < 0.5 ? '#ea580c' : '#dc2626',
          alpha: 0.85,
          life: 0.36,
          maxLife: 0.36,
          gravity: -25,
          kind: 'ember',
        });
        return;

      case 'electric_spark':
        this.particles.push({
          x: x + (Math.random() - 0.5) * 7,
          y: y + (Math.random() - 0.5) * 7,
          vx: (Math.random() - 0.5) * 46,
          vy: (Math.random() - 0.5) * 46,
          radius: 2 + Math.random() * 1.8,
          color: '#0284c7',
          alpha: 0.9,
          life: 0.28,
          maxLife: 0.28,
          gravity: 0,
          kind: 'spark',
        });
        return;

      case 'plasma_spark':
        this.particles.push({
          x: x + (Math.random() - 0.5) * 7,
          y: y + (Math.random() - 0.5) * 7,
          vx: (Math.random() - 0.5) * 46,
          vy: (Math.random() - 0.5) * 46,
          radius: 2 + Math.random() * 1.8,
          color: Math.random() < 0.5 ? '#7c3aed' : '#0284c7',
          alpha: 0.9,
          life: 0.28,
          maxLife: 0.28,
          gravity: 0,
          kind: 'spark',
        });
        return;

      case 'heavy_smoke':
        this.particles.push({
          x,
          y,
          vx: (Math.random() - 0.5) * 18,
          vy: (Math.random() - 0.5) * 18,
          radius: 3.8,
          color: '#475569',
          alpha: 0.82,
          life: 0.38,
          maxLife: 0.38,
          gravity: -14,
          kind: 'smoke',
        });
        return;

      case 'standard_smoke':
        this.particles.push({
          x,
          y,
          vx: (Math.random() - 0.5) * 18,
          vy: (Math.random() - 0.5) * 18,
          radius: 2.2 + Math.random() * 1.6,
          color: '#64748b',
          alpha: 0.8,
          life: 0.38,
          maxLife: 0.38,
          gravity: -14,
          kind: 'smoke',
        });
        return;
    }
  }

  public step(dtSec: number, wind: number, mapWidth: number): void {
    const dt = Math.max(0, Math.min(0.1, dtSec));

    for (let i = this.fireballs.length - 1; i >= 0; i--) {
      const fb = this.fireballs[i]!;
      fb.life -= dt;
      if (fb.life <= 0) {
        this.fireballs.splice(i, 1);
        continue;
      }
      const prog = 1 - fb.life / fb.maxLife;
      fb.radius = fb.maxRadius * Math.sin(prog * Math.PI * 0.5);
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]!;
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.alpha = Math.max(0, p.life / p.maxLife);
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i]!;
      s.life -= dt;
      if (s.life <= 0) {
        this.shockwaves.splice(i, 1);
        continue;
      }
      const prog = 1 - s.life / s.maxLife;
      s.radius = s.maxRadius * prog;
    }

    for (let i = this.blastRefs.length - 1; i >= 0; i--) {
      const ref = this.blastRefs[i]!;
      ref.life -= dt;
      if (ref.life <= 0) {
        this.blastRefs.splice(i, 1);
      }
    }

    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i]!;
      b.life -= dt;
      if (b.life <= 0) {
        this.beams.splice(i, 1);
      }
    }

    for (let i = this.lightningArcs.length - 1; i >= 0; i--) {
      const arc = this.lightningArcs[i]!;
      arc.life -= dt;
      if (arc.life <= 0) {
        this.lightningArcs.splice(i, 1);
      }
    }

    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i]!;
      ft.life -= dt;
      ft.y += ft.vy * dt;
      if (ft.life <= 0) {
        this.floatingTexts.splice(i, 1);
      }
    }

    for (const ws of this.windStreaks) {
      ws.x += wind * 26 * ws.speedMul * dt;
      if (ws.x > mapWidth + 60) {
        ws.x = -60;
      } else if (ws.x < -60) {
        ws.x = mapWidth + 60;
      }
    }
  }

  public renderWindStreaks(ctx: CanvasRenderingContext2D, wind: number): void {
    if (Math.abs(wind) <= 0) {
      return;
    }
    const dir = Math.sign(wind);
    const windStrength = Math.min(1.4, Math.abs(wind) / 12 + 0.35);
    ctx.save();
    ctx.strokeStyle = 'rgba(71, 85, 105, 0.35)';
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    for (const ws of this.windStreaks) {
      ctx.globalAlpha = Math.min(0.65, ws.alpha * windStrength);
      const endX = ws.x + dir * ws.len;
      ctx.beginPath();
      ctx.moveTo(ws.x, ws.y);
      ctx.lineTo(endX, ws.y);
      ctx.moveTo(endX - dir * 4, ws.y - 2.5);
      ctx.lineTo(endX, ws.y);
      ctx.lineTo(endX - dir * 4, ws.y + 2.5);
      ctx.stroke();
    }
    ctx.restore();
  }

  public renderWorldVfx(ctx: CanvasRenderingContext2D): void {
    // Dashed wireframe vertical orbital beam columns with width ticks
    for (const b of this.beams) {
      const a = Math.max(0, b.life / b.maxLife);
      const halfW = b.width * 0.5;
      const bottomY = b.y + 20;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.moveTo(b.x - halfW, 0);
      ctx.lineTo(b.x - halfW, bottomY);
      ctx.moveTo(b.x + halfW, 0);
      ctx.lineTo(b.x + halfW, bottomY);
      ctx.stroke();

      ctx.strokeStyle = toBlueprintAccent(b.color);
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(b.x, 0);
      ctx.lineTo(b.x, bottomY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Width calibration ticks along the beam column
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let ty = 30; ty < bottomY; ty += 48) {
        ctx.moveTo(b.x - halfW - 4, ty);
        ctx.lineTo(b.x - halfW + 4, ty);
        ctx.moveTo(b.x + halfW - 4, ty);
        ctx.lineTo(b.x + halfW + 4, ty);
      }
      ctx.moveTo(b.x - halfW, bottomY);
      ctx.lineTo(b.x + halfW, bottomY);
      ctx.stroke();
      ctx.restore();
    }

    // Wireframe blast-radius reference circles
    for (const ref of this.blastRefs) {
      const a = Math.max(0, ref.life / ref.maxLife);
      ctx.save();
      ctx.globalAlpha = a * 0.65;
      ctx.strokeStyle = toBlueprintAccent(ref.color);
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(ref.x, ref.y, ref.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Jagged wireframe lightning polylines
    for (const arc of this.lightningArcs) {
      if (arc.points.length < 2) {
        continue;
      }
      const a = Math.max(0, arc.life / arc.maxLife);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = Math.max(1.8, arc.width);
      ctx.beginPath();
      ctx.moveTo(arc.points[0]!.x, arc.points[0]!.y);
      for (let i = 1; i < arc.points.length; i++) {
        ctx.lineTo(arc.points[i]!.x, arc.points[i]!.y);
      }
      ctx.stroke();

      ctx.strokeStyle = toBlueprintAccent(arc.color);
      ctx.lineWidth = Math.max(1, arc.width * 0.55);
      ctx.stroke();
      ctx.restore();
    }

    // Expanding concentric wireframe explosion rings
    for (const fb of this.fireballs) {
      const a = Math.max(0, fb.life / fb.maxLife);
      const r = Math.max(4, fb.radius);
      const accent = toBlueprintAccent(fb.color);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(fb.x, fb.y, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(fb.x, fb.y, r * 0.62, 0, Math.PI * 2);
      ctx.stroke();

      const crossArm = Math.min(8, r * 0.35);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(fb.x - crossArm, fb.y);
      ctx.lineTo(fb.x + crossArm, fb.y);
      ctx.moveTo(fb.x, fb.y - crossArm);
      ctx.lineTo(fb.x, fb.y + crossArm);
      ctx.stroke();
      ctx.restore();
    }

    // Expanding shockwave wireframe rings
    for (const s of this.shockwaves) {
      const a = Math.max(0, s.life / s.maxLife);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.strokeStyle = toBlueprintAccent(s.color);
      ctx.lineWidth = Math.max(1.4, 3.2 * a + 1);
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Hollow wireframe particles & flying debris squares/ticks
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = p.kind === 'smoke' ? p.alpha * 0.65 : p.alpha;
      ctx.strokeStyle = toBlueprintAccent(p.color);
      ctx.lineWidth = p.kind === 'debris' ? 1.4 : 1.2;
      if (p.kind === 'debris') {
        const half = Math.max(2, p.radius * 0.7);
        ctx.strokeRect(p.x - half, p.y - half, half * 2, half * 2);
      } else if (p.kind === 'ember') {
        const d = Math.max(2, p.radius);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - d);
        ctx.lineTo(p.x + d, p.y);
        ctx.lineTo(p.x, p.y + d);
        ctx.lineTo(p.x - d, p.y);
        ctx.closePath();
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(1.5, p.radius), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // High-contrast bold monospace floating damage/status texts with white 3px halo
    for (const ft of this.floatingTexts) {
      const a = Math.max(0, Math.min(1, ft.life / ft.maxLife));
      const popScale = Math.min(1.18, 0.92 + (1 - a) * 0.35);
      const isHighlight = ft.text.includes('!') || ft.text.includes('KO');
      ctx.save();
      ctx.translate(ft.x, ft.y);
      ctx.scale(popScale, popScale);
      ctx.globalAlpha = a;
      ctx.font = isHighlight
        ? '800 18px ui-monospace, SFMono-Regular, Menlo, monospace'
        : '700 16px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ffffff';
      ctx.strokeText(ft.text, 0, 0);
      ctx.fillStyle = toBlueprintAccent(ft.color);
      ctx.fillText(ft.text, 0, 0);
      ctx.restore();
    }
  }

  private spawnMuzzleVfx(
    x: number,
    y: number,
    angleRad: number,
    muzzleStyle: MuzzleVfxStyle,
    muzzleAccent: string,
    weaponColor: string,
  ): void {
    const accent = toBlueprintAccent(muzzleAccent);
    const wColor = toBlueprintAccent(weaponColor);

    switch (muzzleStyle) {
      case 'flame_cone': {
        for (let i = 0; i < 16; i++) {
          const spread = (Math.random() - 0.5) * 0.65;
          const ang = angleRad + spread;
          const spd = 95 + Math.random() * 195;
          this.particles.push({
            x,
            y,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            radius: 3.5 + Math.random() * 3.5,
            color: i % 2 === 0 ? accent : '#dc2626',
            alpha: 0.95,
            life: 0.32 + Math.random() * 0.22,
            maxLife: 0.54,
            gravity: -35,
            kind: 'ember',
          });
        }
        return;
      }

      case 'rail_ring': {
        this.shockwaves.push({
          x: x + Math.cos(angleRad) * 6,
          y: y + Math.sin(angleRad) * 6,
          radius: 4,
          maxRadius: 28,
          color: '#7c3aed',
          life: 0.24,
          maxLife: 0.24,
        });
        for (let i = 0; i < 12; i++) {
          const ang = angleRad + (Math.random() - 0.5) * 0.55;
          const spd = 110 + Math.random() * 180;
          this.particles.push({
            x,
            y,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            radius: 2 + Math.random() * 2.5,
            color: i % 2 === 0 ? '#0284c7' : accent,
            alpha: 1,
            life: 0.28 + Math.random() * 0.14,
            maxLife: 0.42,
            gravity: 0,
            kind: 'spark',
          });
        }
        return;
      }

      case 'tesla_forks': {
        for (let i = 0; i < 3; i++) {
          const ang = angleRad + (Math.random() - 0.5) * 1.1;
          const reach = 26 + Math.random() * 20;
          this.lightningArcs.push({
            points: buildJaggedBolt(
              x,
              y,
              x + Math.cos(ang) * reach,
              y + Math.sin(ang) * reach,
              4,
              9,
            ),
            color: i === 0 ? accent : '#0284c7',
            width: 2,
            life: 0.2,
            maxLife: 0.2,
          });
        }
        for (let i = 0; i < 10; i++) {
          const ang = angleRad + (Math.random() - 0.5) * 0.9;
          const spd = 80 + Math.random() * 130;
          this.particles.push({
            x,
            y,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            radius: 2 + Math.random() * 2.2,
            color: i % 2 === 0 ? '#0284c7' : accent,
            alpha: 1,
            life: 0.25,
            maxLife: 0.25,
            gravity: 0,
            kind: 'spark',
          });
        }
        return;
      }

      case 'acid_spray': {
        for (let i = 0; i < 12; i++) {
          const ang = angleRad + (Math.random() - 0.5) * 0.85;
          const spd = 65 + Math.random() * 125;
          this.particles.push({
            x,
            y,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            radius: 2.5 + Math.random() * 3,
            color: '#16a34a',
            alpha: 0.92,
            life: 0.34 + Math.random() * 0.2,
            maxLife: 0.54,
            gravity: 90,
            kind: 'acid',
          });
        }
        return;
      }

      case 'orbital_uplink': {
        this.shockwaves.push({
          x,
          y,
          radius: 4,
          maxRadius: 34,
          color: '#d97706',
          life: 0.3,
          maxLife: 0.3,
        });
        this.spawnBlastSparks(x, y, angleRad, wColor, false, false);
        return;
      }

      case 'stealth_cone': {
        this.shockwaves.push({
          x: x + Math.cos(angleRad) * 8,
          y: y + Math.sin(angleRad) * 8,
          radius: 3,
          maxRadius: 22,
          color: '#059669',
          life: 0.2,
          maxLife: 0.2,
        });
        this.spawnBlastSparks(x, y, angleRad, wColor, false, false);
        return;
      }

      case 'heavy_blast': {
        this.shockwaves.push({
          x,
          y,
          radius: 4,
          maxRadius: 28,
          color: accent,
          life: 0.24,
          maxLife: 0.24,
        });
        this.spawnBlastSparks(x, y, angleRad, wColor, true, false);
        return;
      }

      case 'rapid_flash': {
        this.spawnBlastSparks(x, y, angleRad, wColor, false, true);
        return;
      }

      case 'standard_blast': {
        this.spawnBlastSparks(x, y, angleRad, wColor, false, false);
        return;
      }
    }
  }

  private spawnBlastSparks(
    x: number,
    y: number,
    angleRad: number,
    weaponColor: string,
    isHeavy: boolean,
    isRapid: boolean,
  ): void {
    const count = isRapid ? 7 : isHeavy ? 14 : 10;
    const accent = toBlueprintAccent(weaponColor);
    for (let i = 0; i < count; i++) {
      const ang = angleRad + (Math.random() - 0.5) * (isRapid ? 0.55 : 0.95);
      const spd = (isRapid ? 95 : 70) + Math.random() * (isHeavy ? 165 : 135);
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        radius: (isRapid ? 2 : 2.6) + Math.random() * (isHeavy ? 3.5 : 2.5),
        color: i % 2 === 0 ? '#0f172a' : accent,
        alpha: 1,
        life: (isRapid ? 0.2 : 0.32) + Math.random() * 0.18,
        maxLife: 0.5,
        gravity: -15,
        kind: isHeavy && i % 3 === 0 ? 'smoke' : 'spark',
      });
    }
  }

  private spawnExplosionVfx(
    x: number,
    y: number,
    blastR: number,
    seedColor: string,
    exp: ExplosionVfxStyle,
  ): void {
    const accentSeed = toBlueprintAccent(seedColor);
    const accentFire = toBlueprintAccent(exp.fireballColor);
    const accentRing = toBlueprintAccent(exp.innerRingColor);

    this.blastRefs.push({
      x,
      y,
      radius: blastR,
      color: accentSeed,
      life: 0.65,
      maxLife: 0.65,
    });

    if (exp.orbitalBeam) {
      this.beams.push({
        x,
        y,
        width: blastR * 1.45,
        color: '#d97706',
        life: 0.9,
        maxLife: 0.9,
      });
    }

    this.fireballs.push({
      x,
      y,
      radius: 12,
      maxRadius: blastR * exp.fireballScale,
      color: accentFire,
      life: 0.5,
      maxLife: 0.5,
    });

    this.shockwaves.push({
      x,
      y,
      radius: 8,
      maxRadius: blastR * 1.75,
      color: accentRing,
      life: 0.36,
      maxLife: 0.36,
    });
    this.shockwaves.push({
      x,
      y,
      radius: 14,
      maxRadius: blastR * exp.outerRingScale,
      color: '#0f172a',
      life: 0.65,
      maxLife: 0.65,
    });

    if (exp.tripleShockwave) {
      this.shockwaves.push({
        x,
        y,
        radius: 18,
        maxRadius: blastR * 3.1,
        color: '#0284c7',
        life: 0.8,
        maxLife: 0.8,
      });
    }

    if (exp.stealthReticle) {
      this.shockwaves.push({
        x,
        y,
        radius: 4,
        maxRadius: blastR * 2.2,
        color: accentFire,
        life: 0.45,
        maxLife: 0.45,
      });
    }

    if (exp.lightningBolts) {
      const { count, skyBolt, accentColor, width } = exp.lightningBolts;
      const boltAccent = toBlueprintAccent(accentColor);
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
        const reach = blastR * (1.5 + Math.random() * 0.9);
        this.lightningArcs.push({
          points: buildJaggedBolt(
            x,
            y,
            x + Math.cos(ang) * reach,
            y + Math.sin(ang) * reach,
            6,
            20,
          ),
          color: i % 2 === 0 ? '#0284c7' : boltAccent,
          width,
          life: 0.45 + Math.random() * 0.18,
          maxLife: 0.63,
        });
      }
      if (skyBolt) {
        this.lightningArcs.push({
          points: buildJaggedBolt(
            x + (Math.random() - 0.5) * 40,
            Math.max(0, y - 260),
            x,
            y,
            9,
            26,
          ),
          color: '#0284c7',
          width: 3.5,
          life: 0.52,
          maxLife: 0.52,
        });
      }
    }

    if (exp.gravityImplosion) {
      this.shockwaves.push({
        x,
        y,
        radius: 10,
        maxRadius: blastR * 2.5,
        color: '#7c3aed',
        life: 0.72,
        maxLife: 0.72,
      });
      for (let i = 0; i < 18; i++) {
        const ang = (Math.PI * 2 * i) / 18 + Math.random() * 0.25;
        const dist = blastR * (1.2 + Math.random() * 0.9);
        const sx = x + Math.cos(ang) * dist;
        const sy = y + Math.sin(ang) * dist;
        this.particles.push({
          x: sx,
          y: sy,
          vx: (x - sx) * 2.4,
          vy: (y - sy) * 2.4,
          radius: 2.5 + Math.random() * 2.2,
          color: i % 2 === 0 ? '#7c3aed' : '#0284c7',
          alpha: 0.95,
          life: 0.44,
          maxLife: 0.44,
          gravity: 0,
          kind: 'spark',
        });
      }
    }

    const sparkCount = Math.min(28, exp.sparkCount);
    for (let i = 0; i < sparkCount; i++) {
      const ang = (Math.PI * 2 * i) / Math.max(1, sparkCount) + (Math.random() - 0.5) * 0.35;
      const spd =
        exp.risingFire && i % 2 === 0
          ? 60 + Math.random() * 140
          : 90 + Math.random() * (exp.tripleShockwave ? 320 : 240);
      const isDebris = i % 3 === 0 && !exp.noDebris;
      const isRisingFire = Boolean(exp.risingFire) && i % 3 === 0;
      const isAcidDrop = Boolean(exp.acidDrops) && i % 2 === 0;

      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd * (isRisingFire ? 0.55 : 1),
        vy: isRisingFire ? -150 - Math.random() * 170 : Math.sin(ang) * spd - 95,
        radius: isDebris ? 3.5 + Math.random() * 3.5 : 2.5 + Math.random() * 3.2,
        color: isDebris
          ? '#0f172a'
          : isAcidDrop
            ? '#16a34a'
            : i % 3 === 0
              ? '#dc2626'
              : accentSeed,
        alpha: 1,
        life: 0.65 + Math.random() * 0.45,
        maxLife: 1.1,
        gravity: isDebris ? 460 : isRisingFire ? -40 : 280,
        kind: isDebris ? 'debris' : isAcidDrop ? 'acid' : isRisingFire ? 'ember' : 'spark',
      });
    }

    const smokeCount = Math.min(10, exp.smokeCount);
    for (let i = 0; i < smokeCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = Math.random() * blastR * 0.5;
      this.particles.push({
        x: x + Math.cos(ang) * dist,
        y: y + Math.sin(ang) * dist * 0.6,
        vx: (Math.random() - 0.5) * 45,
        vy: -45 - Math.random() * 65,
        radius: 6 + Math.random() * 7,
        color: '#64748b',
        alpha: 0.55,
        life: 0.85 + Math.random() * 0.45,
        maxLife: 1.3,
        gravity: -22,
        kind: 'smoke',
      });
    }
  }
}
