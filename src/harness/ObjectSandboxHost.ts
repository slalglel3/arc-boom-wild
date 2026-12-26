import { SoundController } from '../audio/SoundController.js';
import { SoundSynth } from '../audio/SoundSynth.js';
import type { DomainEvent } from '../engine/core/DomainEvents.js';
import type { TeamMode } from '../engine/core/MatchViews.js';
import type { CombatantConfig } from '../engine/entities/Tank.js';
import type { MapId } from '../engine/terrain/MapGenerator.js';
import { mapRegistry } from '../engine/terrain/MapRegistry.js';
import type { TankId, WeaponSlot } from '../engine/weapons/WeaponBehavior.js';
import { ChargeController } from '../input/ChargeController.js';
import { InputController } from '../input/InputController.js';
import { ArcBoomWsClient } from '../net/ArcBoomWsClient.js';
import { LocalMatchSession } from '../net/LocalMatchSession.js';
import type { IMatchSession } from '../net/MatchSession.js';
import { OnlineMatchSession } from '../net/OnlineMatchSession.js';
import { SLOT_COLORS, tankRegistry } from '../registry/TankRegistry.js';
import { AssetStore } from '../renderer/AssetStore.js';
import type { CameraMode } from '../renderer/CameraController.js';
import type { DebugOverlayConfig } from '../renderer/DebugOverlayRenderer.js';
import { WorldRenderer } from '../renderer/WorldRenderer.js';
import { WireframeControlPanel } from './WireframeControlPanel.js';
import { WireframeTopHud } from './WireframeTopHud.js';

export interface ScenarioOptions {
  readonly mapId?: MapId;
  readonly tankIds?: readonly TankId[];
  readonly teamMode?: TeamMode;
  readonly seed?: number;
  readonly allAi?: boolean;
  readonly debugOverlay?: boolean;
}

interface ResolvedScenario {
  readonly mapId: MapId;
  readonly tankIds: readonly TankId[];
  readonly teamMode: TeamMode;
  readonly seed: number;
  readonly allAi: boolean;
}

const DEFAULT_TANK_IDS: readonly TankId[] = ['turtle', 'giraffe', 'shark', 'eagle'];
const EVENT_RING_LIMIT = 64;

/**
 * Pure TypeScript sandbox host wiring bare wireframe Canvas WorldRenderer,
 * WireframeTopHud, WireframeControlPanel, MatchSession, ChargeController,
 * InputController, and SoundController with zero image requests or UI frameworks.
 */
export class ObjectSandboxHost {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly assetStore: AssetStore;
  private readonly soundSynth: SoundSynth;
  private readonly chargeController: ChargeController;
  private readonly topHud: WireframeTopHud;
  private readonly controlPanel: WireframeControlPanel;
  private readonly unsubCharge: () => void;
  private readonly eventBuffer: DomainEvent[] = [];

  private session!: IMatchSession;
  private renderer!: WorldRenderer;
  private soundController!: SoundController;
  private inputController!: InputController;
  private wsClient: ArcBoomWsClient | null = null;
  private unsubEvents: (() => void) | null = null;
  private unsubState: (() => void) | null = null;

  private scenario: ResolvedScenario;
  private debugOverlayEnabled = false;
  private cameraMode: CameraMode = 'follow';
  private disposed = false;

  private readonly onWindowKeyDown = (ev: KeyboardEvent): void => {
    if (this.disposed) {
      return;
    }
    const targetTag = (ev.target as { readonly tagName?: string } | null)?.tagName;
    if (targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT') {
      return;
    }

    if (ev.key === 'F1') {
      ev.preventDefault();
      if (ev.repeat) {
        return;
      }
      this.setDebugOverlayConfig({ enabled: !this.debugOverlayEnabled });
      return;
    }

    if (ev.key === 'Tab') {
      ev.preventDefault();
      if (ev.repeat) {
        return;
      }
      this.setCameraMode(this.cameraMode === 'follow' ? 'overview' : 'follow');
      return;
    }

    if (ev.repeat) {
      return;
    }

    const lower = ev.key.toLowerCase();
    if (lower === 'm') {
      ev.preventDefault();
      this.cycleMap();
      return;
    }

    if (lower === 't') {
      ev.preventDefault();
      this.cyclePlayerTank();
      return;
    }

    if (lower === 'r') {
      ev.preventDefault();
      this.loadScenario({});
      return;
    }

    if (lower === 'a') {
      ev.preventDefault();
      this.loadScenario({ allAi: !this.scenario.allAi });
      return;
    }

    if (lower === 'c') {
      ev.preventDefault();
      this.renderer.snapCameraToActive();
      return;
    }

    if (lower === 'e') {
      ev.preventDefault();
      this.executeControlledTrait();
    }
  };

  constructor(container: HTMLElement, initialOptions: ScenarioOptions = {}) {
    this.container = container;
    this.canvas = document.createElement('canvas');

    this.assetStore = new AssetStore();
    this.soundSynth = new SoundSynth();
    this.chargeController = new ChargeController({ initialPower: 50 });

    this.scenario = {
      mapId: initialOptions.mapId ?? 'sky_citadel',
      tankIds:
        initialOptions.tankIds && initialOptions.tankIds.length > 0
          ? [...initialOptions.tankIds]
          : [...DEFAULT_TANK_IDS],
      teamMode: initialOptions.teamMode ?? 'ffa',
      seed: initialOptions.seed ?? 0x41524342,
      allAi: initialOptions.allAi ?? false,
    };

    if (initialOptions.debugOverlay !== undefined) {
      this.debugOverlayEnabled = initialOptions.debugOverlay;
    }

    this.topHud = new WireframeTopHud({
      callbacks: {
        onCycleMap: () => this.cycleMap(),
        onCycleTank: () => this.cyclePlayerTank(),
        onToggleCamera: () =>
          this.setCameraMode(this.cameraMode === 'follow' ? 'overview' : 'follow'),
        onSnapCamera: () => this.renderer.snapCameraToActive(),
        onToggleDebug: () => this.setDebugOverlayConfig({ enabled: !this.debugOverlayEnabled }),
        onToggleAllAi: () => this.loadScenario({ allAi: !this.scenario.allAi }),
        onToggleSound: () => {
          this.soundSynth.toggle();
          this.syncUi();
        },
        onResetScenario: () => this.loadScenario({}),
      },
    });

    this.controlPanel = new WireframeControlPanel({
      callbacks: {
        onAngleHold: (dir) => this.inputController.setAngleHold(dir),
        onMoveHold: (dir) => this.inputController.setMoveHold(dir),
        onFlipFacing: () => this.flipControlledFacing(),
        onSelectWeapon: (slot) => this.selectControlledWeapon(slot),
        onStartCharge: () => {
          if (this.canControlActiveTurn()) {
            this.chargeController.startCharge();
          }
        },
        onReleaseFire: () => {
          if (this.chargeController.isCharging()) {
            const released = this.chargeController.releaseCharge();
            if (released !== null) {
              this.inputController.triggerFire(released);
            }
          }
        },
        onCancelCharge: () => {
          this.chargeController.cancelCharge();
        },
        onQuickFirePrevPower: (power) => {
          if (this.canControlActiveTurn()) {
            this.inputController.triggerFire(power);
          }
        },
        onExecuteTrait: () => {
          this.executeControlledTrait();
        },
        onPassTurn: () => {
          if (this.canControlActiveTurn()) {
            if (this.chargeController.isCharging()) {
              this.chargeController.cancelCharge();
            }
            this.session.passTurn();
          }
        },
        onRematch: () => this.loadScenario({}),
      },
    });

    this.container.appendChild(this.canvas);
    this.container.appendChild(this.topHud.getElement());
    this.container.appendChild(this.controlPanel.getElement());
    this.container.appendChild(this.controlPanel.getModalElement());

    this.unsubCharge = this.chargeController.subscribe((state) => {
      this.controlPanel.updateCharge(state.power, state.charging);
    });
    this.controlPanel.updateCharge(
      this.chargeController.getPower(),
      this.chargeController.isCharging(),
    );

    this.mountLocalSession(this.scenario);

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onWindowKeyDown);
    }
  }

  public loadScenario(opts: ScenarioOptions = {}): void {
    if (this.disposed) {
      return;
    }

    if (opts.debugOverlay !== undefined) {
      this.debugOverlayEnabled = opts.debugOverlay;
    }

    const nextTankIds =
      opts.tankIds && opts.tankIds.length > 0 ? [...opts.tankIds] : this.scenario.tankIds;

    this.scenario = {
      mapId: opts.mapId ?? this.scenario.mapId,
      tankIds: nextTankIds,
      teamMode: opts.teamMode ?? this.scenario.teamMode,
      seed: opts.seed ?? this.scenario.seed,
      allAi: opts.allAi ?? this.scenario.allAi,
    };

    this.closeWsClient();
    this.mountLocalSession(this.scenario);
  }

  public async connectOnline(wsUrl: string, playerName = 'ArcBoomTester'): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.closeWsClient();

    const client = new ArcBoomWsClient();
    await client.connect(wsUrl, playerName);
    if (this.disposed) {
      client.disconnect();
      return;
    }

    this.wsClient = client;
    const onlineSession = new OnlineMatchSession(client);
    this.bindSession(onlineSession);
  }

  public disconnectOnline(): void {
    if (this.disposed) {
      return;
    }
    this.closeWsClient();
    this.mountLocalSession(this.scenario);
  }

  public setDebugOverlayConfig(patch: Partial<DebugOverlayConfig>): void {
    if (patch.enabled !== undefined) {
      this.debugOverlayEnabled = patch.enabled;
    }
    this.renderer.setDebugOverlayConfig(patch);
    this.syncUi();
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.renderer.setCameraMode(mode);
    this.syncUi();
  }

  public getSession(): IMatchSession {
    return this.session;
  }

  public getRenderer(): WorldRenderer {
    return this.renderer;
  }

  public getChargeController(): ChargeController {
    return this.chargeController;
  }

  public getRecentEvents(): readonly DomainEvent[] {
    return [...this.eventBuffer];
  }

  public getTopHudElement(): HTMLElement {
    return this.topHud.getElement();
  }

  public getBottomPanelElement(): HTMLElement {
    return this.controlPanel.getElement();
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onWindowKeyDown);
    }

    this.unsubCharge();
    this.teardownActiveBindings();
    this.closeWsClient();
    this.topHud.dispose();
    this.controlPanel.dispose();
    this.chargeController.dispose();
    this.soundSynth.dispose();

    if (this.canvas.parentElement === this.container) {
      this.container.removeChild(this.canvas);
    }
  }

  private cycleMap(): void {
    const maps = mapRegistry.listIds();
    const idx = maps.indexOf(this.scenario.mapId);
    const nextMap = maps[(idx + 1) % maps.length] ?? 'sky_citadel';
    this.loadScenario({ mapId: nextMap });
  }

  private cyclePlayerTank(): void {
    const tanks = tankRegistry.listIds();
    const currentTankId = this.scenario.tankIds[0] ?? 'turtle';
    const idx = tanks.indexOf(currentTankId);
    const nextTankId = tanks[(idx + 1) % tanks.length] ?? tanks[0]!;
    const nextTankIds = [nextTankId, ...this.scenario.tankIds.slice(1)];
    this.loadScenario({ tankIds: nextTankIds });
  }

  private canControlActiveTurn(): boolean {
    const view = this.session.getReadView();
    if (!view || view.phase !== 'aiming' || view.activeSlotIndex === null) {
      return false;
    }
    const mySlot = this.session.mySlotIndex;
    if (mySlot === null || view.activeSlotIndex !== mySlot) {
      return false;
    }
    const tank = view.combatants.find((c) => c.slotIndex === mySlot);
    return tank !== undefined && tank.alive && tank.kind === 'human';
  }

  private executeControlledTrait(): void {
    if (!this.canControlActiveTurn()) {
      return;
    }
    if (this.chargeController.isCharging()) {
      this.chargeController.cancelCharge();
    }
    this.session.executeTrait();
  }

  private flipControlledFacing(): void {
    const view = this.session.getReadView();
    if (!view || view.phase === 'gameover') {
      return;
    }
    const slotIndex = this.session.mySlotIndex;
    if (slotIndex === null) {
      return;
    }
    const tank = view.combatants.find((c) => c.slotIndex === slotIndex);
    if (!tank || !tank.alive || tank.kind !== 'human') {
      return;
    }
    this.session.updateAim(slotIndex, { facing: tank.facing === 1 ? -1 : 1 });
  }

  private selectControlledWeapon(weaponSlot: WeaponSlot): void {
    const view = this.session.getReadView();
    if (!view || view.phase === 'gameover') {
      return;
    }
    const slotIndex = this.session.mySlotIndex;
    if (slotIndex === null) {
      return;
    }
    const tank = view.combatants.find((c) => c.slotIndex === slotIndex);
    if (!tank || !tank.alive || tank.kind !== 'human' || tank.selectedWeapon === weaponSlot) {
      return;
    }
    this.session.updateAim(slotIndex, { weaponSlot });
  }

  private mountLocalSession(scenario: ResolvedScenario): void {
    const combatants: CombatantConfig[] = scenario.tankIds.map((tankId, idx) => {
      const mod = tankRegistry.get(tankId);
      const isHuman = !scenario.allAi && idx === 0;
      return {
        slotIndex: idx,
        id: `slot_${idx}`,
        name: isHuman ? `P1 ${mod.meta.name}` : `AI ${mod.meta.name}`,
        kind: isHuman ? 'human' : 'ai',
        aiDifficulty: 'normal',
        tankId,
        team: idx,
        color: SLOT_COLORS[idx % SLOT_COLORS.length]!,
      };
    });

    const localSession = new LocalMatchSession({
      engineOptions: {
        seed: scenario.seed,
        mapId: scenario.mapId,
        teamMode: scenario.teamMode,
        combatants,
      },
      autoStart: true,
    });

    this.bindSession(localSession);
  }

  private bindSession(nextSession: IMatchSession): void {
    this.teardownActiveBindings();
    this.eventBuffer.length = 0;

    this.session = nextSession;
    this.unsubEvents = nextSession.subscribeEvents((ev) => {
      this.recordEvent(ev);
      this.syncUi();
    });
    this.unsubState = nextSession.subscribeState(() => {
      this.syncUi();
    });

    this.renderer = new WorldRenderer({
      canvas: this.canvas,
      session: nextSession,
      assetStore: this.assetStore,
      getAimPowerPreview: () => this.chargeController.getPower(),
      canPreAim: () => nextSession.mySlotIndex !== null,
      debugConfig: {
        enabled: this.debugOverlayEnabled,
      },
    });
    this.renderer.setCameraMode(this.cameraMode);
    this.renderer.start();

    this.soundController = new SoundController({
      session: nextSession,
      synth: this.soundSynth,
    });

    this.inputController = new InputController({
      session: nextSession,
      charge: this.chargeController,
    });
    if (typeof window !== 'undefined') {
      this.inputController.attachWindow(window);
    }

    this.syncUi();
  }

  private syncUi(): void {
    if (this.disposed || !this.session) {
      return;
    }
    const view = this.session.getReadView();
    if (!view) {
      return;
    }
    this.topHud.update(view, {
      cameraMode: this.cameraMode,
      debugEnabled: this.debugOverlayEnabled,
      allAi: this.scenario.allAi,
      soundEnabled: this.soundSynth.isEnabled(),
    });
    this.controlPanel.updateState(view, this.session.mySlotIndex);
  }

  private teardownActiveBindings(): void {
    if (this.unsubState) {
      this.unsubState();
      this.unsubState = null;
    }
    if (this.unsubEvents) {
      this.unsubEvents();
      this.unsubEvents = null;
    }
    if (this.inputController) {
      this.inputController.dispose();
    }
    if (this.soundController) {
      this.soundController.dispose();
    }
    if (this.renderer) {
      this.renderer.dispose();
    }
    if (this.session) {
      this.session.dispose();
    }
    if (this.chargeController.isCharging()) {
      this.chargeController.cancelCharge();
    }
  }

  private closeWsClient(): void {
    if (this.wsClient) {
      this.wsClient.disconnect();
      this.wsClient = null;
    }
  }

  private recordEvent(ev: DomainEvent): void {
    this.eventBuffer.push(ev);
    if (this.eventBuffer.length > EVENT_RING_LIMIT) {
      this.eventBuffer.shift();
    }
  }
}
