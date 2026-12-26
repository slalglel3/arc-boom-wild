import type { ReadonlyMatchView } from '../engine/core/MatchViews.js';
import type { Vec2 } from '../engine/core/PhysicsConstants.js';
import type { MapDefinition } from '../engine/terrain/MapGenerator.js';

export type CameraMode = 'follow' | 'overview';

export type CameraFocusState =
  | 'overview'
  | 'airborne'
  | 'falling'
  | 'impact_hold'
  | 'manual_pan'
  | 'aiming';

export interface CameraState {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
  readonly trauma: number;
  readonly focusState: CameraFocusState;
  readonly shakeOffset: Readonly<Vec2>;
}

/**
 * Pure framework-agnostic landscape camera controller supporting overview/follow modes,
 * monotonic turn focus tracking, trauma shake, and manual drag panning.
 */
export class CameraController {
  private x: number;
  private y: number;
  private zoom: number;
  private mode: CameraMode = 'follow';
  private focusState: CameraFocusState = 'aiming';
  private trauma = 0;
  private shakeOffsetX = 0;
  private shakeOffsetY = 0;
  private manualPanUntilMs = 0;
  private impactFocus: { readonly x: number; readonly y: number } | null = null;

  constructor(initialX = 1100, initialY = 560, initialZoom = 1) {
    this.x = initialX;
    this.y = initialY;
    this.zoom = Math.max(0.5, Math.min(2.5, initialZoom));
  }

  public setMode(mode: CameraMode): void {
    this.mode = mode;
    if (mode === 'overview') {
      this.focusState = 'overview';
    }
  }

  public getMode(): CameraMode {
    return this.mode;
  }

  public setZoom(zoom: number): void {
    this.zoom = Math.max(0.5, Math.min(2.5, zoom));
  }

  public snapTo(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.manualPanUntilMs = 0;
  }

  public clearManualPan(): void {
    this.manualPanUntilMs = 0;
  }

  public setImpactFocus(x: number, y: number): void {
    this.impactFocus = { x, y };
  }

  public addTrauma(amount: number): void {
    if (amount <= 0) {
      return;
    }
    this.trauma = Math.max(0, Math.min(1, this.trauma + amount));
  }

  public computeViewScale(viewW: number, viewH: number, mapDef: MapDefinition): number {
    const safeW = Math.max(1, viewW);
    const safeH = Math.max(1, viewH);
    if (this.mode === 'overview') {
      return Math.min(safeW / mapDef.width, safeH / mapDef.height) * 0.96;
    }
    return Math.max(safeW / 1180, safeH / 660) * this.zoom;
  }

  public panByScreenDelta(
    dx: number,
    dy: number,
    viewW: number,
    viewH: number,
    mapDef: MapDefinition,
    nowMs: number,
  ): void {
    const scale = Math.max(0.05, this.computeViewScale(viewW, viewH, mapDef));
    const minX = Math.min(180, mapDef.width * 0.5);
    const maxX = Math.max(minX, mapDef.width - 180);
    const minY = Math.min(140, mapDef.height * 0.5);
    const maxY = Math.max(minY, mapDef.height - 140);

    this.x = Math.max(minX, Math.min(maxX, this.x - dx / scale));
    this.y = Math.max(minY, Math.min(maxY, this.y - dy / scale));
    this.manualPanUntilMs = nowMs + 3500;
    this.focusState = 'manual_pan';
  }

  public step(
    dtSec: number,
    nowMs: number,
    view: ReadonlyMatchView,
    mapDef: MapDefinition,
  ): void {
    const safeDt = Math.max(0, Math.min(0.1, dtSec));

    this.trauma = Math.max(0, this.trauma - safeDt * 1.9);
    if (this.trauma > 0.001) {
      const shakePx = this.trauma * this.trauma * 14;
      this.shakeOffsetX = Math.sin(nowMs * 0.37) * shakePx * 0.5;
      this.shakeOffsetY = Math.cos(nowMs * 0.53) * shakePx * 0.5;
    } else {
      this.shakeOffsetX = 0;
      this.shakeOffsetY = 0;
    }

    if (view.phase !== 'resolving') {
      this.impactFocus = null;
    }

    let targetCamX = this.x;
    let targetCamY = this.y;
    let camLerpSpeed = 5.2;

    if (this.mode === 'overview') {
      this.focusState = 'overview';
      targetCamX = mapDef.width / 2;
      targetCamY = mapDef.height / 2 + 45;
      camLerpSpeed = 6.5;
    } else if (view.phase === 'resolving') {
      let focusSumX = 0;
      let focusSumY = 0;
      let airborneCount = 0;
      for (const p of view.liveProjectiles) {
        if (!p.launched || p.impacted) {
          continue;
        }
        focusSumX += p.x;
        focusSumY += p.y;
        airborneCount += 1;
      }

      if (airborneCount > 0) {
        this.focusState = 'airborne';
        targetCamX = focusSumX / airborneCount;
        targetCamY = Math.max(
          180,
          Math.min(mapDef.height - 280, focusSumY / airborneCount),
        );
        camLerpSpeed = 10.5;
      } else {
        const fallingTank = view.combatants.find(
          (c) => c.alive && Math.abs(c.vy) > 25,
        );
        if (fallingTank) {
          this.focusState = 'falling';
          targetCamX = fallingTank.x;
          targetCamY = Math.max(180, Math.min(mapDef.height - 240, fallingTank.y));
          camLerpSpeed = 7.5;
        } else if (this.impactFocus) {
          this.focusState = 'impact_hold';
          targetCamX = Math.max(120, Math.min(mapDef.width - 120, this.impactFocus.x));
          targetCamY = Math.max(
            180,
            Math.min(mapDef.height - 280, this.impactFocus.y + 20),
          );
          camLerpSpeed = 6.5;
        }
      }
    } else if (nowMs <= this.manualPanUntilMs) {
      this.focusState = 'manual_pan';
      return;
    } else {
      this.focusState = 'aiming';
      const active = view.combatants.find((c) => c.slotIndex === view.activeSlotIndex);
      if (active) {
        targetCamX = active.x;
        targetCamY = Math.max(210, Math.min(mapDef.height - 280, active.y - 30));
        camLerpSpeed = 5.0;
      }
    }

    const lerp = 1 - Math.exp(-camLerpSpeed * safeDt);
    this.x += (targetCamX - this.x) * lerp;
    this.y += (targetCamY - this.y) * lerp;
  }

  public getState(): CameraState {
    return {
      x: this.x,
      y: this.y,
      zoom: this.zoom,
      trauma: this.trauma,
      focusState: this.focusState,
      shakeOffset: {
        x: this.shakeOffsetX,
        y: this.shakeOffsetY,
      },
    };
  }
}
