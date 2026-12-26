import type { ReadonlyMatchView } from '../engine/core/MatchViews.js';
import { MapRegistry, mapRegistry } from '../engine/terrain/MapRegistry.js';
import { TankRegistry, tankRegistry } from '../registry/TankRegistry.js';
import type { CameraMode } from '../renderer/CameraController.js';

export interface WireframeTopHudCallbacks {
  readonly onCycleMap: () => void;
  readonly onCycleTank: () => void;
  readonly onToggleCamera: () => void;
  readonly onSnapCamera: () => void;
  readonly onToggleDebug: () => void;
  readonly onToggleAllAi: () => void;
  readonly onToggleSound: () => void;
  readonly onResetScenario: () => void;
}

export interface TopHudMetaState {
  readonly cameraMode: CameraMode;
  readonly debugEnabled: boolean;
  readonly allAi: boolean;
  readonly soundEnabled: boolean;
}

export interface WireframeTopHudOptions {
  readonly callbacks: WireframeTopHudCallbacks;
  readonly mapRegistry?: MapRegistry;
  readonly tankRegistry?: TankRegistry;
}

const MAX_QUEUE_CHIPS = 4;

/**
 * Pure TypeScript transparent wireframe top HUD bar for Android landscape & web debug.
 * Pre-allocates DOM nodes once and mutates text/classes directly with zero image assets.
 */
export class WireframeTopHud {
  private readonly callbacks: WireframeTopHudCallbacks;
  private readonly mapReg: MapRegistry;
  private readonly tankReg: TankRegistry;

  private readonly root: HTMLDivElement;
  private readonly matchTextEl: HTMLSpanElement;
  private readonly suddenDeathBadgeEl: HTMLSpanElement;
  private readonly windEl: HTMLDivElement;
  private readonly queueChips: HTMLSpanElement[] = [];

  private readonly mapBtn: HTMLButtonElement;
  private readonly tankBtn: HTMLButtonElement;
  private readonly camBtn: HTMLButtonElement;
  private readonly snapBtn: HTMLButtonElement;
  private readonly dbgBtn: HTMLButtonElement;
  private readonly aiBtn: HTMLButtonElement;
  private readonly sfxBtn: HTMLButtonElement;
  private readonly rstBtn: HTMLButtonElement;

  private readonly cleanups: Array<() => void> = [];
  private disposed = false;

  constructor(options: WireframeTopHudOptions) {
    this.callbacks = options.callbacks;
    this.mapReg = options.mapRegistry ?? mapRegistry;
    this.tankReg = options.tankRegistry ?? tankRegistry;

    this.root = document.createElement('div');
    this.root.className = 'wf-hud-top';
    this.root.setAttribute('data-testid', 'wf-top-hud');

    const leftGroup = document.createElement('div');
    leftGroup.className = 'wf-hud-left';

    const matchInfoEl = document.createElement('div');
    matchInfoEl.className = 'wf-box wf-match-info';
    this.matchTextEl = document.createElement('span');
    this.matchTextEl.textContent = 'MAP:- | T1 | - (0s)';
    this.suddenDeathBadgeEl = document.createElement('span');
    this.suddenDeathBadgeEl.className = 'wf-sd-badge';
    this.suddenDeathBadgeEl.textContent = 'SD 1.5x';
    this.suddenDeathBadgeEl.hidden = true;
    matchInfoEl.appendChild(this.matchTextEl);
    matchInfoEl.appendChild(this.suddenDeathBadgeEl);

    this.windEl = document.createElement('div');
    this.windEl.className = 'wf-box wf-wind-box';
    this.windEl.textContent = 'WIND 0';

    const queueStripEl = document.createElement('div');
    queueStripEl.className = 'wf-queue-strip';
    for (let i = 0; i < MAX_QUEUE_CHIPS; i++) {
      const chip = document.createElement('span');
      chip.className = 'wf-queue-chip';
      chip.hidden = true;
      queueStripEl.appendChild(chip);
      this.queueChips.push(chip);
    }

    leftGroup.appendChild(matchInfoEl);
    leftGroup.appendChild(this.windEl);
    leftGroup.appendChild(queueStripEl);

    const actionsGroup = document.createElement('div');
    actionsGroup.className = 'wf-actions-group';

    this.mapBtn = this.createActionButton('MAP', 'Cycle map (M)', this.callbacks.onCycleMap);
    this.tankBtn = this.createActionButton('TANK', 'Cycle tank (T)', this.callbacks.onCycleTank);
    this.camBtn = this.createActionButton('CAM:FLW', 'Toggle camera mode (Tab)', this.callbacks.onToggleCamera);
    this.snapBtn = this.createActionButton('◎', 'Snap camera to active tank (C)', this.callbacks.onSnapCamera);
    this.dbgBtn = this.createActionButton('DBG', 'Toggle debug vectors (F1)', this.callbacks.onToggleDebug);
    this.aiBtn = this.createActionButton('AI', 'Toggle All-AI spectator mode (A)', this.callbacks.onToggleAllAi);
    this.sfxBtn = this.createActionButton('SFX:ON', 'Toggle sound synthesis', this.callbacks.onToggleSound);
    this.rstBtn = this.createActionButton('RST', 'Reset scenario (R)', this.callbacks.onResetScenario);

    actionsGroup.append(
      this.mapBtn,
      this.tankBtn,
      this.camBtn,
      this.snapBtn,
      this.dbgBtn,
      this.aiBtn,
      this.sfxBtn,
      this.rstBtn,
    );

    this.root.appendChild(leftGroup);
    this.root.appendChild(actionsGroup);
  }

  public getElement(): HTMLElement {
    return this.root;
  }

  public update(view: ReadonlyMatchView, meta: TopHudMetaState): void {
    if (this.disposed) {
      return;
    }

    const mapDef = this.mapReg.getDefinition(view.mapId);
    const active = view.combatants.find((c) => c.slotIndex === view.activeSlotIndex) ?? null;
    const activeLabel = active ? active.name : view.phase === 'gameover' ? 'GAMEOVER' : '-';
    const sec = Math.max(0, Math.ceil(view.turnTimeLeftSec));

    this.matchTextEl.textContent = `MAP:${mapDef.name} | T${view.turnNumber} | ${activeLabel} (${sec}s)`;
    this.suddenDeathBadgeEl.hidden = !view.suddenDeath;

    const windRounded = Math.round(view.wind);
    if (windRounded < 0) {
      this.windEl.textContent = `WIND ← ${Math.abs(windRounded)}`;
    } else if (windRounded > 0) {
      this.windEl.textContent = `WIND → ${windRounded}`;
    } else {
      this.windEl.textContent = 'WIND 0';
    }

    const queue = view.combatants
      .filter((c) => c.alive)
      .slice()
      .sort((a, b) => a.delay - b.delay || a.slotIndex - b.slotIndex)
      .slice(0, MAX_QUEUE_CHIPS);

    for (let i = 0; i < MAX_QUEUE_CHIPS; i++) {
      const chip = this.queueChips[i]!;
      const c = queue[i];
      if (!c) {
        chip.hidden = true;
        chip.classList.remove('wf-chip-active');
        continue;
      }
      const mod = this.tankReg.get(c.tankId);
      chip.hidden = false;
      chip.textContent = `S${c.slotIndex} ${mod.meta.name} ${Math.round(c.delay)}`;
      chip.classList.toggle('wf-chip-active', c.slotIndex === view.activeSlotIndex);
    }

    this.camBtn.textContent = meta.cameraMode === 'follow' ? 'CAM:FLW' : 'CAM:ALL';
    this.camBtn.classList.toggle('wf-btn-active', meta.cameraMode === 'overview');
    this.dbgBtn.classList.toggle('wf-btn-active', meta.debugEnabled);
    this.aiBtn.classList.toggle('wf-btn-active', meta.allAi);
    this.sfxBtn.textContent = meta.soundEnabled ? 'SFX:ON' : 'SFX:OFF';
    this.sfxBtn.classList.toggle('wf-btn-active', meta.soundEnabled);
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const cleanup of this.cleanups) {
      cleanup();
    }
    this.cleanups.length = 0;
    this.root.remove();
  }

  private createActionButton(
    label: string,
    title: string,
    onClick: () => void,
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'wf-btn wf-hud-action-btn';
    btn.textContent = label;
    btn.title = title;

    const handlePointerDown = (ev: PointerEvent): void => {
      ev.stopPropagation();
    };
    const handleClick = (ev: MouseEvent): void => {
      ev.stopPropagation();
      if (!this.disposed) {
        onClick();
      }
    };

    btn.addEventListener('pointerdown', handlePointerDown);
    btn.addEventListener('click', handleClick);
    this.cleanups.push(() => {
      btn.removeEventListener('pointerdown', handlePointerDown);
      btn.removeEventListener('click', handleClick);
    });
    return btn;
  }
}
