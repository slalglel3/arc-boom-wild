import type { DomainEvent } from '../engine/core/DomainEvents.js';
import type { ReadonlyMatchView } from '../engine/core/MatchViews.js';
import type { HazardZoneDTO } from '../engine/entities/HazardZone.js';
import type { MapDefinition } from '../engine/terrain/MapGenerator.js';
import { MapRegistry, mapRegistry } from '../engine/terrain/MapRegistry.js';
import type { IMatchSession } from '../net/MatchSession.js';
import { TankRegistry, tankRegistry } from '../registry/TankRegistry.js';
import type { AssetStore } from './AssetStore.js';
import { CameraController } from './CameraController.js';
import type { CameraMode } from './CameraController.js';
import { DebugOverlayRenderer } from './DebugOverlayRenderer.js';
import type { DebugOverlayConfig } from './DebugOverlayRenderer.js';
import { ProjectileRenderer } from './ProjectileRenderer.js';
import { TankRenderer } from './TankRenderer.js';
import { TerrainLayer } from './TerrainLayer.js';
import { VfxSystem } from './VfxSystem.js';

export interface WorldRendererOptions {
  readonly canvas: HTMLCanvasElement;
  readonly session: IMatchSession;
  readonly assetStore?: AssetStore;
  readonly getAimPowerPreview?: () => number;
  readonly canPreAim?: () => boolean;
  readonly debugConfig?: Partial<DebugOverlayConfig>;
  readonly tankRegistry?: TankRegistry;
  readonly mapRegistry?: MapRegistry;
}

function hexToRgb(hex: string): readonly [number, number, number] {
  const clean = hex.replace('#', '');
  const normalized = clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean;
  const n = Number.parseInt(normalized, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Top-level landscape Canvas 2D wireframe blueprint renderer orchestrating terrain,
 * camera, tanks, projectiles, VFX, debug overlays, pointer panning, DPR resizing,
 * and domain events.
 */
export class WorldRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly session: IMatchSession;
  private readonly mapReg: MapRegistry;
  private readonly getAimPowerPreview: () => number;
  private readonly canPreAim: () => boolean;

  private readonly terrainLayer: TerrainLayer;
  private readonly camera: CameraController;
  private readonly tankRenderer: TankRenderer;
  private readonly projectileRenderer: ProjectileRenderer;
  private readonly vfx: VfxSystem;
  private readonly debugOverlay: DebugOverlayRenderer;

  private readonly unsubEvents: () => void;
  private readonly resizeObserver: ResizeObserver | null;
  private readonly prevTankPos = new Map<number, { x: number; y: number }>();

  private rafId: number | null = null;
  private lastFrameMs = 0;
  private fps = 60;
  private hitstopUntilMs = 0;
  private currentMatchKey = '';
  private disposed = false;

  private activePointerId: number | null = null;
  private lastClientX = 0;
  private lastClientY = 0;

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.activePointerId !== null) {
      return;
    }
    this.activePointerId = e.pointerId;
    this.lastClientX = e.clientX;
    this.lastClientY = e.clientY;
    this.canvas.setPointerCapture?.(e.pointerId);
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.activePointerId) {
      return;
    }
    const dx = e.clientX - this.lastClientX;
    const dy = e.clientY - this.lastClientY;
    this.lastClientX = e.clientX;
    this.lastClientY = e.clientY;

    const view = this.session.getReadView();
    if (!view) {
      return;
    }
    const mapDef = this.mapReg.getDefinition(view.mapId);
    const rect = this.canvas.getBoundingClientRect();
    const viewW = rect.width > 0 ? rect.width : this.canvas.width;
    const viewH = rect.height > 0 ? rect.height : this.canvas.height;
    this.camera.panByScreenDelta(dx, dy, viewW, viewH, mapDef, Date.now());
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.activePointerId) {
      return;
    }
    this.activePointerId = null;
  };

  constructor(options: WorldRendererOptions) {
    this.canvas = options.canvas;
    this.session = options.session;
    const tanksReg = options.tankRegistry ?? tankRegistry;
    this.mapReg = options.mapRegistry ?? mapRegistry;
    this.getAimPowerPreview = options.getAimPowerPreview ?? (() => 50);
    this.canPreAim = options.canPreAim ?? (() => false);

    this.terrainLayer = new TerrainLayer(this.mapReg);
    this.camera = new CameraController();
    this.tankRenderer = new TankRenderer(tanksReg);
    this.projectileRenderer = new ProjectileRenderer(tanksReg);
    this.vfx = new VfxSystem(tanksReg, this.mapReg);
    this.debugOverlay = new DebugOverlayRenderer(options.debugConfig, tanksReg);

    this.unsubEvents = this.session.subscribeEvents((ev) => {
      this.handleDomainEvent(ev);
    });

    this.canvas.addEventListener?.('pointerdown', this.onPointerDown);
    this.canvas.addEventListener?.('pointermove', this.onPointerMove);
    this.canvas.addEventListener?.('pointerup', this.onPointerUp);
    this.canvas.addEventListener?.('pointercancel', this.onPointerUp);

    this.resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            this.syncCanvasResolution();
          })
        : null;
    this.resizeObserver?.observe(this.canvas);
  }

  public start(): void {
    if (this.disposed || this.rafId !== null) {
      return;
    }
    this.lastFrameMs = performance.now();
    const tick = (nowMs: number): void => {
      if (this.disposed || this.rafId === null) {
        return;
      }
      this.renderOnce(nowMs);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.stop();
    this.unsubEvents();
    this.resizeObserver?.disconnect();
    this.canvas.removeEventListener?.('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener?.('pointermove', this.onPointerMove);
    this.canvas.removeEventListener?.('pointerup', this.onPointerUp);
    this.canvas.removeEventListener?.('pointercancel', this.onPointerUp);
    this.terrainLayer.reset();
    this.tankRenderer.reset();
    this.vfx.reset();
    this.prevTankPos.clear();
  }

  public setCameraMode(mode: CameraMode): void {
    this.camera.setMode(mode);
  }

  public snapCameraToActive(): void {
    const view = this.session.getReadView();
    if (!view) {
      return;
    }
    const mySlot = this.session.mySlotIndex;
    const focus =
      view.combatants.find((c) => c.slotIndex === mySlot && c.alive) ??
      view.combatants.find((c) => c.slotIndex === view.activeSlotIndex);
    if (focus) {
      this.camera.snapTo(focus.x, focus.y - 80);
    }
  }

  public getCameraController(): CameraController {
    return this.camera;
  }

  public getDebugOverlayConfig(): DebugOverlayConfig {
    return this.debugOverlay.getConfig();
  }

  public setDebugOverlayConfig(patch: Partial<DebugOverlayConfig>): void {
    this.debugOverlay.setConfig(patch);
  }

  public renderOnce(nowMs: number = performance.now()): void {
    if (this.disposed) {
      return;
    }

    const dt =
      this.lastFrameMs > 0
        ? Math.min(0.05, Math.max(0, (nowMs - this.lastFrameMs) / 1000))
        : 1 / 60;
    this.lastFrameMs = nowMs;
    if (dt > 0.0001) {
      this.fps = this.fps * 0.9 + (1 / dt) * 0.1;
    }

    if (this.session.mode === 'online' && this.session.stepVisualMirror) {
      this.session.stepVisualMirror(dt);
    }

    const { viewW, viewH, dpr } = this.syncCanvasResolution();
    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    const view = this.session.getReadView();
    if (!view) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }

    const mapDef = this.mapReg.getDefinition(view.mapId);
    this.syncMatchContext(view);
    this.terrainLayer.syncFromMask(view.terrain);

    for (const p of view.liveProjectiles) {
      if (!p.launched || p.impacted) {
        continue;
      }
      this.vfx.spawnFlightTrail(p.seed, p.x, p.y);
    }

    if (nowMs >= this.hitstopUntilMs) {
      this.vfx.step(dt, view.wind, mapDef.width);
      this.tankRenderer.stepMotion(dt);
      this.camera.step(dt, nowMs, view, mapDef);
    }

    const camState = this.camera.getState();
    const viewScale = this.camera.computeViewScale(viewW, viewH, mapDef);

    ctx.save();
    ctx.scale(dpr, dpr);

    this.renderWireframeBackground(ctx, mapDef, camState.x, camState.y, viewW, viewH);

    ctx.save();
    ctx.translate(viewW / 2 + camState.shakeOffset.x, viewH / 2 + camState.shakeOffset.y);
    ctx.scale(viewScale, viewScale);
    ctx.translate(-camState.x, -camState.y);

    this.vfx.renderWindStreaks(ctx, view.wind);
    this.terrainLayer.render(ctx, mapDef);
    this.renderHazards(ctx, view.hazards, nowMs);
    this.tankRenderer.renderAll(ctx, view, null, this.vfx, nowMs, {
      mySlotIndex: this.session.mySlotIndex,
      canPreAim: this.canPreAim(),
      aimPowerPreview: this.getAimPowerPreview(),
    });
    this.tankRenderer.renderSummons(ctx, view.summons, nowMs);
    this.projectileRenderer.renderAll(ctx, view.liveProjectiles, nowMs);
    this.vfx.renderWorldVfx(ctx);
    this.debugOverlay.renderWorldOverlays(ctx, view, this.camera);

    ctx.restore();

    this.renderMobileLandscapeGuides(ctx, viewW, viewH);
    this.debugOverlay.renderScreenHud(ctx, view, this.camera, viewW, viewH, this.fps);
    ctx.restore();
  }

  public renderWireframeBackground(
    ctx: CanvasRenderingContext2D,
    mapDef: MapDefinition,
    camX: number,
    camY: number,
    viewW: number,
    viewH: number,
  ): void {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, viewW, viewH);

    const viewScale = this.camera.computeViewScale(viewW, viewH, mapDef);
    const halfW = viewW / (2 * viewScale);
    const halfH = viewH / (2 * viewScale);
    const minWX = camX - halfW;
    const maxWX = camX + halfW;
    const minWY = camY - halfH;
    const maxWY = camY + halfH;

    const minorStep = 100;
    const majorStep = 500;
    const startWX = Math.floor(minWX / minorStep) * minorStep;
    const startWY = Math.floor(minWY / minorStep) * minorStep;

    ctx.save();
    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let wx = startWX; wx <= maxWX; wx += minorStep) {
      if (Math.round(wx) % majorStep === 0) {
        continue;
      }
      const sx = viewW / 2 + (wx - camX) * viewScale;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, viewH);
    }
    for (let wy = startWY; wy <= maxWY; wy += minorStep) {
      if (Math.round(wy) % majorStep === 0) {
        continue;
      }
      const sy = viewH / 2 + (wy - camY) * viewScale;
      ctx.moveTo(0, sy);
      ctx.lineTo(viewW, sy);
    }
    ctx.stroke();

    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let wx = startWX; wx <= maxWX; wx += minorStep) {
      if (Math.round(wx) % majorStep !== 0) {
        continue;
      }
      const sx = viewW / 2 + (wx - camX) * viewScale;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, viewH);
    }
    for (let wy = startWY; wy <= maxWY; wy += minorStep) {
      if (Math.round(wy) % majorStep !== 0) {
        continue;
      }
      const sy = viewH / 2 + (wy - camY) * viewScale;
      ctx.moveTo(0, sy);
      ctx.lineTo(viewW, sy);
    }
    ctx.stroke();

    const bx = viewW / 2 + (0 - camX) * viewScale;
    const by = viewH / 2 + (0 - camY) * viewScale;
    const bw = mapDef.width * viewScale;
    const bh = mapDef.height * viewScale;
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(bx, by, bw, bh);
    ctx.setLineDash([]);
    ctx.restore();
  }

  public renderMobileLandscapeGuides(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
  ): void {
    if (viewW <= 930 && viewH <= 430) {
      return;
    }

    const guideW = 915;
    const guideH = 412;
    const leftX = (viewW - guideW) * 0.5;
    const topY = (viewH - guideH) * 0.5;

    ctx.save();
    ctx.strokeStyle = 'rgba(79, 70, 229, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(leftX, topY, guideW, guideH);
    ctx.setLineDash([]);

    ctx.fillStyle = 'rgba(79, 70, 229, 0.65)';
    ctx.font = '700 10px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('MOBILE LANDSCAPE 915x412', leftX + 6, topY + 6);
    ctx.restore();
  }

  private handleDomainEvent(ev: DomainEvent): void {
    const view = this.session.getReadView();
    if (!view) {
      return;
    }

    this.syncMatchContext(view);
    const nowMs = performance.now();

    switch (ev.kind) {
      case 'MuzzleFired': {
        this.camera.clearManualPan();
        this.vfx.handleDomainEvent(ev, view, nowMs);
        return;
      }

      case 'ProjectileImpacted': {
        this.camera.setImpactFocus(ev.impact.x, ev.impact.y);
        if (!ev.impact.outOfBounds) {
          this.terrainLayer.syncFromMask(view.terrain);
        }
        const reaction = this.vfx.handleDomainEvent(ev, view, nowMs);
        if (reaction.traumaDelta > 0) {
          this.camera.addTrauma(reaction.traumaDelta);
        }
        if (reaction.hitstopMs > 0) {
          this.hitstopUntilMs = nowMs + reaction.hitstopMs;
        }
        return;
      }

      case 'TankMoved': {
        const prev = this.prevTankPos.get(ev.slotIndex);
        this.prevTankPos.set(ev.slotIndex, { x: ev.x, y: ev.y });
        if (prev && ev.alive) {
          this.tankRenderer.onTankMoved(ev.slotIndex, ev.x - prev.x, ev.y - prev.y);
        } else if (ev.alive) {
          this.tankRenderer.onTankMoved(ev.slotIndex, ev.facing * 2, 0);
        }
        this.vfx.handleDomainEvent(ev, view, nowMs);
        return;
      }

      case 'TurnPassed': {
        this.camera.setImpactFocus(ev.x, ev.y);
        this.vfx.handleDomainEvent(ev, view, nowMs);
        return;
      }

      case 'TankFell': {
        this.vfx.handleDomainEvent(ev, view, nowMs);
        return;
      }

      case 'WolfPupExploded': {
        this.terrainLayer.syncFromMask(view.terrain);
        const reaction = this.vfx.handleDomainEvent(ev, view, nowMs);
        if (reaction.traumaDelta > 0) {
          this.camera.addTrauma(reaction.traumaDelta);
        }
        if (reaction.hitstopMs > 0) {
          this.hitstopUntilMs = nowMs + reaction.hitstopMs;
        }
        return;
      }

      case 'WaterEntered':
      case 'GroundTremor':
      case 'CritTriggered':
      case 'CrocodileThrow':
      case 'StatusTicked':
      case 'TraitActivated': {
        const reaction = this.vfx.handleDomainEvent(ev, view, nowMs);
        if (reaction.traumaDelta > 0) {
          this.camera.addTrauma(reaction.traumaDelta);
        }
        if (reaction.hitstopMs > 0) {
          this.hitstopUntilMs = nowMs + reaction.hitstopMs;
        }
        return;
      }

      case 'WolfPupSpawned':
        return;

      case 'TurnStarted': {
        for (const c of view.combatants) {
          this.prevTankPos.set(c.slotIndex, { x: c.x, y: c.y });
        }
        return;
      }

      case 'TankAimed':
      case 'HazardTicked':
      case 'TurnResolved':
      case 'MatchEnded':
        return;
    }
  }

  private syncMatchContext(view: ReadonlyMatchView): void {
    const key = `${view.mapId}_${view.seed}`;
    if (this.currentMatchKey === key) {
      return;
    }

    this.currentMatchKey = key;
    this.vfx.reset();
    this.tankRenderer.reset();
    this.prevTankPos.clear();
    for (const c of view.combatants) {
      this.prevTankPos.set(c.slotIndex, { x: c.x, y: c.y });
    }
    this.hitstopUntilMs = 0;

    const active = view.combatants.find((c) => c.slotIndex === view.activeSlotIndex);
    if (active) {
      this.camera.snapTo(active.x, active.y - 35);
    }
  }

  private syncCanvasResolution(): { viewW: number; viewH: number; dpr: number } {
    const dpr = Math.min(2, (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1);
    const rect = this.canvas.getBoundingClientRect?.();
    if (rect && rect.width > 0 && rect.height > 0) {
      const targetW = Math.max(1, Math.round(rect.width * dpr));
      const targetH = Math.max(1, Math.round(rect.height * dpr));
      if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
        this.canvas.width = targetW;
        this.canvas.height = targetH;
      }
      return { viewW: rect.width, viewH: rect.height, dpr };
    }
    const fallbackW = Math.max(1, this.canvas.width / dpr);
    const fallbackH = Math.max(1, this.canvas.height / dpr);
    return { viewW: fallbackW, viewH: fallbackH, dpr };
  }

  private renderHazards(
    ctx: CanvasRenderingContext2D,
    hazards: readonly HazardZoneDTO[],
    nowMs: number,
  ): void {
    for (const h of hazards) {
      const [hr, hg] = hexToRgb(h.color || '#22c55e');
      const isAcid = hg > hr;
      const strokeHex = isAcid ? '#16a34a' : '#ea580c';
      const [sr, sg, sb] = hexToRgb(strokeHex);
      const tintAlpha = 0.075 + Math.sin(nowMs * 0.006) * 0.01;

      ctx.save();
      ctx.fillStyle = `rgba(${sr}, ${sg}, ${sb}, ${tintAlpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(h.x, h.y, h.radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = strokeHex;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = `HAZARD -${h.damagePerTurn}/T (${h.turnsRemaining}T)`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.strokeText(label, h.x, h.y);
      ctx.fillStyle = strokeHex;
      ctx.fillText(label, h.x, h.y);
      ctx.restore();
    }
  }
}
