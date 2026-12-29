import { computeWorldAimDeg } from '../engine/core/AimGeometry.js';
import type { ReadonlyMatchView } from '../engine/core/MatchViews.js';
import type { ReadonlyTankView } from '../engine/entities/Tank.js';
import type { WeaponBehaviorId, WeaponSlot } from '../engine/weapons/WeaponBehavior.js';
import type { TankWeaponEntry } from '../registry/TankModule.js';
import { TankRegistry, tankRegistry } from '../registry/TankRegistry.js';

export interface WireframeControlCallbacks {
  readonly onAngleHold: (dir: -1 | 0 | 1) => void;
  readonly onMoveHold: (dir: -1 | 0 | 1) => void;
  readonly onFlipFacing: () => void;
  readonly onSelectWeapon: (slot: WeaponSlot) => void;
  readonly onStartCharge: () => void;
  readonly onReleaseFire: () => void;
  readonly onCancelCharge: () => void;
  readonly onQuickFirePrevPower: (power: number) => void;
  readonly onExecuteTrait: () => void;
  readonly onPassTurn: () => void;
  readonly onRematch: () => void;
}

export interface WireframeControlPanelOptions {
  readonly callbacks: WireframeControlCallbacks;
  readonly tankRegistry?: TankRegistry;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_SCOREBOARD_ROWS = 8;
const GEAR_TEETH_COUNT = 16;

const BEHAVIOR_BADGE_MAP: Readonly<Record<WeaponBehaviorId, string>> = {
  standard: '',
  ap: 'AP',
  crossover: 'CROSS',
  homing: 'HOM',
  hazard: 'HAZ',
  orbital: 'ORB',
  gravity: 'GRV',
  emp_chain: 'EMP',
  napalm: 'NAP',
  gatling_rain: 'RAIN',
  seismic: 'QUAKE',
};

let orbClipIdCounter = 0;

function buildCogwheelPath(cx: number, cy: number, rRoot: number, rOuter: number, teeth: number): string {
  const step = (Math.PI * 2) / teeth;
  const parts: string[] = [];
  for (let i = 0; i < teeth; i++) {
    const center = -Math.PI / 2 + i * step;
    const a0 = center - step * 0.24;
    const a1 = center - step * 0.16;
    const a2 = center + step * 0.16;
    const a3 = center + step * 0.24;
    const cmd = i === 0 ? 'M' : 'L';
    parts.push(
      `${cmd} ${(cx + rRoot * Math.cos(a0)).toFixed(2)} ${(cy + rRoot * Math.sin(a0)).toFixed(2)}`,
      `L ${(cx + rOuter * Math.cos(a1)).toFixed(2)} ${(cy + rOuter * Math.sin(a1)).toFixed(2)}`,
      `L ${(cx + rOuter * Math.cos(a2)).toFixed(2)} ${(cy + rOuter * Math.sin(a2)).toFixed(2)}`,
      `L ${(cx + rRoot * Math.cos(a3)).toFixed(2)} ${(cy + rRoot * Math.sin(a3)).toFixed(2)}`,
    );
  }
  parts.push('Z');
  return parts.join(' ');
}

function buildAnnularWedgePath(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  startDeg: number,
  endDeg: number,
): string {
  const a0 = (startDeg * Math.PI) / 180;
  const a1 = (endDeg * Math.PI) / 180;
  const x1 = cx + rOuter * Math.cos(a0);
  const y1 = cy + rOuter * Math.sin(a0);
  const x2 = cx + rOuter * Math.cos(a1);
  const y2 = cy + rOuter * Math.sin(a1);
  const x3 = cx + rInner * Math.cos(a1);
  const y3 = cy + rInner * Math.sin(a1);
  const x4 = cx + rInner * Math.cos(a0);
  const y4 = cy + rInner * Math.sin(a0);
  return [
    `M ${x1.toFixed(2)} ${y1.toFixed(2)}`,
    `A ${rOuter} ${rOuter} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    `L ${x3.toFixed(2)} ${y3.toFixed(2)}`,
    `A ${rInner} ${rInner} 0 0 0 ${x4.toFixed(2)} ${y4.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function createSvgElement<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Readonly<Record<string, string | number>>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, String(value));
  }
  return el;
}

/**
 * Pure TypeScript transparent wireframe bottom control panel and game-over modal.
 * Features a 16-tooth SVG gear 4-way joystick, 60fps power gauge + 2-slot weapon bay,
 * and vertically split HP/Fuel transparent glass liquid orb with zero raster images.
 */
export class WireframeControlPanel {
  private readonly callbacks: WireframeControlCallbacks;
  private readonly tankReg: TankRegistry;

  private readonly root: HTMLDivElement;
  private readonly deckEl: HTMLDivElement;

  private readonly angPlusBtn: HTMLButtonElement;
  private readonly angMinusBtn: HTMLButtonElement;
  private readonly moveLeftBtn: HTMLButtonElement;
  private readonly moveRightBtn: HTMLButtonElement;
  private readonly flipBtn: HTMLButtonElement;
  private readonly joyCenterDegEl: HTMLSpanElement;
  private readonly joyCenterArrowEl: HTMLSpanElement;
  private readonly joySectorUp: SVGGElement;
  private readonly joySectorDown: SVGGElement;
  private readonly joySectorLeft: SVGGElement;
  private readonly joySectorRight: SVGGElement;

  private readonly powerLabelEl: HTMLSpanElement;
  private readonly angleMetaEl: HTMLSpanElement;
  private readonly prevPowerBtn: HTMLButtonElement;
  private readonly powerFillEl: HTMLDivElement;

  private readonly weapon1Btn: HTMLButtonElement;
  private readonly weapon2Btn: HTMLButtonElement;

  private readonly orbWrap: HTMLDivElement;
  private readonly hpLiquidLevelEl: SVGGElement;
  private readonly fuelLiquidLevelEl: SVGGElement;
  private readonly hpOrbTextEl: SVGTextElement;
  private readonly fuelOrbTextEl: SVGTextElement;
  private readonly hpLeakBadgeEl: SVGTextElement;

  private readonly fireBtn: HTMLButtonElement;
  private readonly actBtn: HTMLButtonElement;
  private readonly passBtn: HTMLButtonElement;

  private readonly modalEl: HTMLDivElement;
  private readonly winnerTitleEl: HTMLDivElement;
  private readonly scoreboardRows: HTMLDivElement[] = [];
  private readonly rematchBtn: HTMLButtonElement;

  private readonly cleanups: Array<() => void> = [];
  private activeAngleDir: -1 | 0 | 1 = 0;
  private activeMoveDir: -1 | 0 | 1 = 0;
  private firePointerId: number | null = null;
  private lastPower: number | null = null;
  private disposed = false;

  constructor(options: WireframeControlPanelOptions) {
    this.callbacks = options.callbacks;
    this.tankReg = options.tankRegistry ?? tankRegistry;

    this.root = document.createElement('div');
    this.root.className = 'wf-dock-bottom';
    this.root.setAttribute('data-testid', 'wf-bottom-panel');

    this.deckEl = document.createElement('div');
    this.deckEl.className = 'wf-dock-deck';

    // ── Left: Circular 16-Tooth Gear 4-Way Wireframe Joystick ──
    const joyWrap = document.createElement('div');
    joyWrap.className = 'wf-joy-wrap';

    const joySvg = createSvgElement('svg', {
      viewBox: '0 0 100 100',
      class: 'wf-joy-svg',
      'aria-hidden': 'true',
    });

    joySvg.appendChild(
      createSvgElement('path', {
        d: buildCogwheelPath(50, 50, 42.6, 48.2, GEAR_TEETH_COUNT),
        fill: 'rgba(255,255,255,0.78)',
        stroke: '#0f172a',
        'stroke-width': 1.5,
        'stroke-linejoin': 'round',
      }),
    );

    joySvg.appendChild(
      createSvgElement('circle', {
        cx: 50,
        cy: 50,
        r: 37,
        fill: 'none',
        stroke: '#0f172a',
        'stroke-width': 1.3,
      }),
    );

    this.joySectorUp = this.createJoySector(
      buildAnnularWedgePath(50, 50, 18, 37, -135, -45),
      '50,20.5 45.8,27.5 54.2,27.5',
    );
    this.joySectorRight = this.createJoySector(
      buildAnnularWedgePath(50, 50, 18, 37, -45, 45),
      '79.5,50 72.5,45.8 72.5,54.2',
    );
    this.joySectorDown = this.createJoySector(
      buildAnnularWedgePath(50, 50, 18, 37, 45, 135),
      '50,79.5 45.8,72.5 54.2,72.5',
    );
    this.joySectorLeft = this.createJoySector(
      buildAnnularWedgePath(50, 50, 18, 37, 135, 225),
      '20.5,50 27.5,45.8 27.5,54.2',
    );
    joySvg.append(this.joySectorUp, this.joySectorRight, this.joySectorDown, this.joySectorLeft);

    for (const diagDeg of [45, 135, 225, 315]) {
      const rad = (diagDeg * Math.PI) / 180;
      joySvg.appendChild(
        createSvgElement('line', {
          x1: (50 + 18 * Math.cos(rad)).toFixed(2),
          y1: (50 + 18 * Math.sin(rad)).toFixed(2),
          x2: (50 + 37 * Math.cos(rad)).toFixed(2),
          y2: (50 + 37 * Math.sin(rad)).toFixed(2),
          stroke: '#0f172a',
          'stroke-width': 1.2,
        }),
      );
    }

    joySvg.appendChild(
      createSvgElement('circle', {
        cx: 50,
        cy: 50,
        r: 18,
        fill: 'rgba(255,255,255,0.88)',
        stroke: '#0f172a',
        'stroke-width': 1.5,
      }),
    );

    this.angPlusBtn = this.createHoldButton(
      'wf-joy-quad wf-joy-quad-up',
      'Aim elevation +',
      (down) => {
        this.joySectorUp.classList.toggle('is-pressed', down);
        this.setAngleHoldState(down ? 1 : 0);
      },
    );
    this.angMinusBtn = this.createHoldButton(
      'wf-joy-quad wf-joy-quad-down',
      'Aim elevation -',
      (down) => {
        this.joySectorDown.classList.toggle('is-pressed', down);
        this.setAngleHoldState(down ? -1 : 0);
      },
    );
    this.moveLeftBtn = this.createHoldButton(
      'wf-joy-quad wf-joy-quad-left',
      'Move tank left',
      (down) => {
        this.joySectorLeft.classList.toggle('is-pressed', down);
        this.setMoveHoldState(down ? -1 : 0);
      },
    );
    this.moveRightBtn = this.createHoldButton(
      'wf-joy-quad wf-joy-quad-right',
      'Move tank right',
      (down) => {
        this.joySectorRight.classList.toggle('is-pressed', down);
        this.setMoveHoldState(down ? 1 : 0);
      },
    );

    this.flipBtn = this.createClickButton('', 'wf-joy-center-btn', () => {
      this.callbacks.onFlipFacing();
    });
    this.flipBtn.title = 'Flip tank facing';
    this.flipBtn.setAttribute('aria-label', 'Flip tank facing');
    this.flipBtn.textContent = '';

    this.joyCenterDegEl = document.createElement('span');
    this.joyCenterDegEl.className = 'wf-joy-center-deg';
    this.joyCenterDegEl.textContent = '45°';
    this.joyCenterArrowEl = document.createElement('span');
    this.joyCenterArrowEl.className = 'wf-joy-center-arrow';
    this.joyCenterArrowEl.textContent = '→';
    this.flipBtn.append(this.joyCenterDegEl, this.joyCenterArrowEl);

    joyWrap.append(
      joySvg,
      this.angPlusBtn,
      this.angMinusBtn,
      this.moveLeftBtn,
      this.moveRightBtn,
      this.flipBtn,
    );

    // ── Center Bridge: 60fps Wireframe Power Gauge + 2-Slot Weapon Bay ──
    const centerCluster = document.createElement('div');
    centerCluster.className = 'wf-box wf-center-cluster';

    const powerBox = document.createElement('div');
    powerBox.className = 'wf-power-box';

    const powerHeader = document.createElement('div');
    powerHeader.className = 'wf-power-header';

    this.powerLabelEl = document.createElement('span');
    this.powerLabelEl.className = 'wf-power-label';
    this.powerLabelEl.textContent = 'PWR 50%';

    const powerTicksEl = document.createElement('span');
    powerTicksEl.className = 'wf-power-ticks';
    powerTicksEl.textContent = '0% · 50% · 100%';

    this.angleMetaEl = document.createElement('span');
    this.angleMetaEl.className = 'wf-angle-meta';
    this.angleMetaEl.textContent = 'WLD:45° | TUR:45° | SLP:0°';

    powerHeader.append(this.powerLabelEl, powerTicksEl, this.angleMetaEl);

    const gaugeWrap = document.createElement('div');
    gaugeWrap.className = 'wf-power-gauge-wrap';

    this.prevPowerBtn = this.createClickButton('▼', 'wf-prev-power-btn', () => {
      if (this.lastPower !== null) {
        this.callbacks.onQuickFirePrevPower(this.lastPower);
      }
    });
    this.prevPowerBtn.title = 'Quick-fire previous power';
    this.prevPowerBtn.hidden = true;

    const powerTrack = document.createElement('div');
    powerTrack.className = 'wf-power-track';
    this.powerFillEl = document.createElement('div');
    this.powerFillEl.className = 'wf-power-fill';
    const midTick = document.createElement('div');
    midTick.className = 'wf-power-tick-mid';
    powerTrack.append(this.powerFillEl, midTick);

    gaugeWrap.append(this.prevPowerBtn, powerTrack);
    powerBox.append(powerHeader, gaugeWrap);

    const weaponRow = document.createElement('div');
    weaponRow.className = 'wf-weapon-row';
    this.weapon1Btn = this.createClickButton('[1] -', 'wf-btn wf-weapon-btn', () => {
      this.callbacks.onSelectWeapon(1);
    });
    this.weapon2Btn = this.createClickButton('[2] -', 'wf-btn wf-weapon-btn', () => {
      this.callbacks.onSelectWeapon(2);
    });
    weaponRow.append(this.weapon1Btn, this.weapon2Btn);

    centerCluster.append(powerBox, weaponRow);

    // ── Right: Vertically Split Glass Liquid Orb (HP | Fuel) + Action Stack ──
    const rightCluster = document.createElement('div');
    rightCluster.className = 'wf-right-cluster';

    this.orbWrap = document.createElement('div');
    this.orbWrap.className = 'wf-orb-wrap';
    this.orbWrap.setAttribute('aria-label', 'Tank HP and Fuel status orb');

    const uid = `wf-orb-${++orbClipIdCounter}`;
    const hpClipId = `${uid}-hp`;
    const fuelClipId = `${uid}-fuel`;

    const orbSvg = createSvgElement('svg', {
      viewBox: '0 0 100 100',
      class: 'wf-orb-svg',
      'aria-hidden': 'true',
    });

    const defs = createSvgElement('defs', {});
    const hpClip = createSvgElement('clipPath', { id: hpClipId });
    hpClip.appendChild(createSvgElement('path', { d: 'M 50 8 A 42 42 0 0 0 50 92 Z' }));
    const fuelClip = createSvgElement('clipPath', { id: fuelClipId });
    fuelClip.appendChild(createSvgElement('path', { d: 'M 50 8 A 42 42 0 0 1 50 92 Z' }));
    defs.append(hpClip, fuelClip);
    orbSvg.appendChild(defs);

    // Outer double-ring transparent glass sphere
    orbSvg.appendChild(
      createSvgElement('circle', {
        cx: 50,
        cy: 50,
        r: 46,
        fill: 'rgba(255,255,255,0.72)',
        stroke: '#0f172a',
        'stroke-width': 1.6,
      }),
    );
    orbSvg.appendChild(
      createSvgElement('circle', {
        cx: 50,
        cy: 50,
        r: 42,
        fill: 'none',
        stroke: '#0f172a',
        'stroke-width': 1.1,
      }),
    );

    const waveBodyPath =
      'M 0 0 Q 12 -2.4 24 0 T 48 0 T 72 0 T 96 0 T 120 0 T 144 0 L 144 108 L 0 108 Z';
    const waveLinePath = 'M 0 0 Q 12 -2.4 24 0 T 48 0 T 72 0 T 96 0 T 120 0 T 144 0';

    // Left Semicircle (HP Chamber)
    const hpChamber = createSvgElement('g', { 'clip-path': `url(#${hpClipId})` });
    this.hpLiquidLevelEl = createSvgElement('g', { transform: 'translate(0, 5)' });
    const hpWaveSlide = createSvgElement('g', { class: 'wf-orb-wave-slide' });
    hpWaveSlide.append(
      createSvgElement('path', { d: waveBodyPath, fill: 'rgba(220, 38, 38, 0.24)' }),
      createSvgElement('path', {
        d: waveLinePath,
        fill: 'none',
        stroke: '#dc2626',
        'stroke-width': 1.4,
      }),
    );
    this.hpLiquidLevelEl.append(
      hpWaveSlide,
      createSvgElement('circle', {
        cx: 27,
        cy: 18,
        r: 2.0,
        fill: 'none',
        stroke: '#dc2626',
        'stroke-width': 1,
        class: 'wf-orb-bubble wf-orb-bubble-a',
      }),
      createSvgElement('circle', {
        cx: 38,
        cy: 30,
        r: 1.4,
        fill: 'none',
        stroke: '#dc2626',
        'stroke-width': 1,
        class: 'wf-orb-bubble wf-orb-bubble-b',
      }),
    );
    hpChamber.appendChild(this.hpLiquidLevelEl);

    // Right Semicircle (Fuel Chamber)
    const fuelChamber = createSvgElement('g', { 'clip-path': `url(#${fuelClipId})` });
    this.fuelLiquidLevelEl = createSvgElement('g', { transform: 'translate(0, 5)' });
    const fuelWaveSlide = createSvgElement('g', { class: 'wf-orb-wave-slide wf-orb-wave-alt' });
    fuelWaveSlide.append(
      createSvgElement('path', { d: waveBodyPath, fill: 'rgba(2, 132, 199, 0.22)' }),
      createSvgElement('path', {
        d: waveLinePath,
        fill: 'none',
        stroke: '#0284c7',
        'stroke-width': 1.4,
      }),
    );
    this.fuelLiquidLevelEl.append(
      fuelWaveSlide,
      createSvgElement('circle', {
        cx: 62,
        cy: 19,
        r: 2.0,
        fill: 'none',
        stroke: '#0284c7',
        'stroke-width': 1,
        class: 'wf-orb-bubble wf-orb-bubble-b',
      }),
      createSvgElement('circle', {
        cx: 73,
        cy: 31,
        r: 1.4,
        fill: 'none',
        stroke: '#0284c7',
        'stroke-width': 1,
        class: 'wf-orb-bubble wf-orb-bubble-a',
      }),
    );
    fuelChamber.appendChild(this.fuelLiquidLevelEl);

    // Center vertical divider & specular glass highlight arc
    const dividerLine = createSvgElement('line', {
      x1: 50,
      y1: 6,
      x2: 50,
      y2: 94,
      stroke: '#0f172a',
      'stroke-width': 1.5,
    });

    const specularArc = createSvgElement('path', {
      d: 'M 21 28 A 34 34 0 0 1 42 14',
      fill: 'none',
      stroke: 'rgba(15,23,42,0.28)',
      'stroke-width': 2.0,
      'stroke-linecap': 'round',
    });
    const specularDot = createSvgElement('circle', {
      cx: 17.5,
      cy: 34,
      r: 1.1,
      fill: 'rgba(15,23,42,0.26)',
    });

    // Chamber monospace readouts
    const hpTagText = createSvgElement('text', {
      x: 30,
      y: 44,
      'text-anchor': 'middle',
      class: 'wf-orb-tag',
    });
    hpTagText.textContent = 'HP';
    this.hpOrbTextEl = createSvgElement('text', {
      x: 30,
      y: 59,
      'text-anchor': 'middle',
      class: 'wf-orb-val',
    });
    this.hpOrbTextEl.textContent = '0';

    const fuelTagText = createSvgElement('text', {
      x: 70,
      y: 44,
      'text-anchor': 'middle',
      class: 'wf-orb-tag',
    });
    fuelTagText.textContent = 'FL';
    this.fuelOrbTextEl = createSvgElement('text', {
      x: 70,
      y: 59,
      'text-anchor': 'middle',
      class: 'wf-orb-val',
    });
    this.fuelOrbTextEl.textContent = '0';

    this.hpLeakBadgeEl = createSvgElement('text', {
      x: 30,
      y: 72,
      'text-anchor': 'middle',
      class: 'wf-orb-leak-tag',
    });
    this.hpLeakBadgeEl.textContent = '';

    orbSvg.append(
      hpChamber,
      fuelChamber,
      dividerLine,
      specularArc,
      specularDot,
      hpTagText,
      this.hpOrbTextEl,
      this.hpLeakBadgeEl,
      fuelTagText,
      this.fuelOrbTextEl,
    );
    this.orbWrap.appendChild(orbSvg);

    const fireCluster = document.createElement('div');
    fireCluster.className = 'wf-box wf-fire-cluster';
    this.fireBtn = this.createFireButton();
    this.actBtn = this.createClickButton('ACT', 'wf-btn wf-act-btn', () => {
      this.callbacks.onExecuteTrait();
    });
    this.actBtn.title = 'Activate animal trait (E)';
    this.passBtn = this.createClickButton('PASS', 'wf-btn wf-pass-btn', () => {
      this.callbacks.onPassTurn();
    });
    fireCluster.append(this.fireBtn, this.actBtn, this.passBtn);

    rightCluster.append(this.orbWrap, fireCluster);

    this.deckEl.append(joyWrap, centerCluster, rightCluster);
    this.root.appendChild(this.deckEl);

    // ── Wireframe GameOver Modal ──
    this.modalEl = document.createElement('div');
    this.modalEl.className = 'wf-gameover-modal';
    this.modalEl.setAttribute('data-testid', 'wf-gameover-modal');
    this.modalEl.hidden = true;

    const modalCard = document.createElement('div');
    modalCard.className = 'wf-box wf-gameover-card';

    this.winnerTitleEl = document.createElement('div');
    this.winnerTitleEl.className = 'wf-gameover-title';
    this.winnerTitleEl.textContent = 'MATCH OVER';

    const rowsWrap = document.createElement('div');
    rowsWrap.className = 'wf-gameover-rows';
    for (let i = 0; i < MAX_SCOREBOARD_ROWS; i++) {
      const row = document.createElement('div');
      row.className = 'wf-gameover-row';
      row.hidden = true;
      rowsWrap.appendChild(row);
      this.scoreboardRows.push(row);
    }

    this.rematchBtn = this.createClickButton('REMATCH', 'wf-btn wf-rematch-btn', () => {
      this.callbacks.onRematch();
    });

    modalCard.append(this.winnerTitleEl, rowsWrap, this.rematchBtn);
    this.modalEl.appendChild(modalCard);
  }

  public getElement(): HTMLElement {
    return this.root;
  }

  public getModalElement(): HTMLElement {
    return this.modalEl;
  }

  /**
   * 60fps fast path subscribed directly to ChargeController.
   * Updates only CSS transform and textContent with zero DOM node churn.
   */
  public updateCharge(power: number, charging: boolean): void {
    if (this.disposed) {
      return;
    }
    const clamped = Math.max(0, Math.min(100, Number.isFinite(power) ? power : 0));
    const pct = Math.round(clamped);
    this.powerFillEl.style.transform = `scaleX(${(clamped / 100).toFixed(4)})`;
    this.powerLabelEl.textContent = `PWR ${pct}%`;
    this.fireBtn.classList.toggle('is-charging', charging);
    this.fireBtn.textContent = charging ? `FIRE ${pct}%` : 'HOLD FIRE';
  }

  public updateState(view: ReadonlyMatchView, mySlotIndex: number | null): void {
    if (this.disposed) {
      return;
    }

    const controlledSlot = mySlotIndex ?? view.activeSlotIndex;
    const controlledTank =
      controlledSlot !== null
        ? (view.combatants.find((c) => c.slotIndex === controlledSlot) ?? null)
        : null;
    const activeTank =
      view.activeSlotIndex !== null
        ? (view.combatants.find((c) => c.slotIndex === view.activeSlotIndex) ?? null)
        : null;

    const displayTank: ReadonlyTankView | null = controlledTank ?? activeTank ?? view.combatants[0] ?? null;
    const isGameOver = view.phase === 'gameover';
    const isHumanControlled = controlledTank !== null && controlledTank.kind === 'human';
    const canPreAim = !isGameOver && isHumanControlled && controlledTank.alive;
    const isMyActiveTurn =
      view.phase === 'aiming' &&
      isHumanControlled &&
      controlledTank.alive &&
      view.activeSlotIndex === controlledTank.slotIndex;

    if (!isMyActiveTurn) {
      this.releaseMoveHoldIfNeeded();
    }
    if (!canPreAim) {
      this.releaseAngleHoldIfNeeded();
    }

    if (displayTank) {
      const mod = this.tankReg.get(displayTank.tankId);
      const worldDeg = Math.round(
        computeWorldAimDeg(
          displayTank.facing,
          displayTank.aimAngleDeg,
          displayTank.slopeDeg,
          mod.chassis.maxLocalAimDeg,
        ),
      );
      const turretDeg = Math.round(displayTank.aimAngleDeg);
      const slopeDeg = Math.round(displayTank.slopeDeg);
      const arrow = displayTank.facing === 1 ? '→' : '←';

      this.joyCenterDegEl.textContent = displayTank.airborne ? 'AIR' : `${worldDeg}°`;
      this.joyCenterArrowEl.textContent = arrow;
      const gaugeSuffix =
        displayTank.wolfGauge > 0 ? ` | PUP:${Math.round(displayTank.wolfGauge)}%` : '';
      this.angleMetaEl.textContent = displayTank.airborne
        ? `WLD:${worldDeg}° | FLT:LOCK | SLP:0°${gaugeSuffix}`
        : `WLD:${worldDeg}° | TUR:${turretDeg}° | SLP:${slopeDeg}°${gaugeSuffix}`;

      if (displayTank.airborne) {
        this.angPlusBtn.setAttribute('aria-label', 'Fly up');
        this.angPlusBtn.title = 'Fly up (▲)';
        this.angMinusBtn.setAttribute('aria-label', 'Fly down');
        this.angMinusBtn.title = 'Fly down (▼)';
      } else {
        this.angPlusBtn.setAttribute('aria-label', 'Aim elevation +');
        this.angPlusBtn.title = 'Aim elevation +';
        this.angMinusBtn.setAttribute('aria-label', 'Aim elevation -');
        this.angMinusBtn.title = 'Aim elevation -';
      }

      const [w1, w2] = mod.weapons;
      this.weapon1Btn.textContent = this.formatWeaponLabel(1, w1);
      this.weapon2Btn.textContent = this.formatWeaponLabel(2, w2);
      this.weapon1Btn.classList.toggle('wf-btn-active', displayTank.selectedWeapon === 1);
      this.weapon2Btn.classList.toggle('wf-btn-active', displayTank.selectedWeapon === 2);

      const hpRatio = displayTank.maxHp > 0 ? Math.max(0, Math.min(1, displayTank.hp / displayTank.maxHp)) : 0;
      const fuelRatio =
        displayTank.fuelMax > 0 ? Math.max(0, Math.min(1, displayTank.fuel / displayTank.fuelMax)) : 0;

      this.hpOrbTextEl.textContent = `${Math.max(0, Math.ceil(displayTank.hp))}`;
      this.fuelOrbTextEl.textContent = `${Math.max(0, Math.round(displayTank.fuel))}`;
      this.hpLiquidLevelEl.setAttribute('transform', `translate(0, ${this.computeLiquidY(hpRatio)})`);
      this.fuelLiquidLevelEl.setAttribute('transform', `translate(0, ${this.computeLiquidY(fuelRatio)})`);

      const isLeaking = displayTank.bleedTurns > 0;
      this.orbWrap.classList.toggle('wf-orb-leak', isLeaking);
      this.hpLeakBadgeEl.textContent = isLeaking ? `LEAK ${displayTank.bleedTurns}T` : '';

      const trait = mod.trait;
      this.actBtn.textContent = trait.getActionLabel(displayTank);
      const canUseTrait =
        isMyActiveTurn &&
        displayTank.alive &&
        trait.mode !== 'passive' &&
        this.canDisplayTankActivateTrait(displayTank, view);
      this.setButtonDisabled(this.actBtn, !canUseTrait);
      this.actBtn.classList.toggle(
        'wf-btn-active',
        displayTank.defenseMode || displayTank.airborne || displayTank.burrowed || displayTank.submerged,
      );
    } else {
      this.joyCenterDegEl.textContent = '--°';
      this.joyCenterArrowEl.textContent = '→';
      this.angleMetaEl.textContent = 'WLD:- | TUR:- | SLP:-';
      this.weapon1Btn.textContent = '[1] -';
      this.weapon2Btn.textContent = '[2] -';
      this.weapon1Btn.classList.remove('wf-btn-active');
      this.weapon2Btn.classList.remove('wf-btn-active');
      this.hpOrbTextEl.textContent = '0';
      this.fuelOrbTextEl.textContent = '0';
      this.hpLiquidLevelEl.setAttribute('transform', 'translate(0, 96)');
      this.fuelLiquidLevelEl.setAttribute('transform', 'translate(0, 96)');
      this.orbWrap.classList.remove('wf-orb-leak');
      this.hpLeakBadgeEl.textContent = '';
      this.actBtn.textContent = 'ACT';
      this.actBtn.classList.remove('wf-btn-active');
      this.setButtonDisabled(this.actBtn, true);
    }

    this.lastPower = controlledTank?.lastPower ?? null;
    if (this.lastPower !== null && canPreAim) {
      this.prevPowerBtn.hidden = false;
      this.prevPowerBtn.style.left = `${Math.max(0, Math.min(100, this.lastPower))}%`;
      this.prevPowerBtn.disabled = !isMyActiveTurn;
      this.prevPowerBtn.title = `Quick-fire previous power (${Math.round(this.lastPower)}%)`;
    } else {
      this.prevPowerBtn.hidden = true;
      this.prevPowerBtn.disabled = true;
    }

    const hasFuel = (controlledTank?.fuel ?? 0) > 0;
    const isAirborne = controlledTank?.airborne ?? false;
    const canUpDown = isAirborne ? isMyActiveTurn && hasFuel : canPreAim;
    this.setButtonDisabled(this.angPlusBtn, !canUpDown);
    this.setButtonDisabled(this.angMinusBtn, !canUpDown);
    this.setButtonDisabled(this.flipBtn, !canPreAim);
    this.setButtonDisabled(this.weapon1Btn, !canPreAim);
    this.setButtonDisabled(this.weapon2Btn, !canPreAim);
    this.joySectorUp.classList.toggle('is-disabled', !canUpDown);
    this.joySectorDown.classList.toggle('is-disabled', !canUpDown);
    const canMove = isMyActiveTurn && hasFuel;
    this.setButtonDisabled(this.moveLeftBtn, !canMove);
    this.setButtonDisabled(this.moveRightBtn, !canMove);
    this.joySectorLeft.classList.toggle('is-disabled', !canMove);
    this.joySectorRight.classList.toggle('is-disabled', !canMove);

    this.setButtonDisabled(this.fireBtn, !isMyActiveTurn);
    this.setButtonDisabled(this.passBtn, !isMyActiveTurn);

    this.updateGameOverModal(view, isGameOver);
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.releaseAngleHoldIfNeeded();
    this.releaseMoveHoldIfNeeded();
    if (this.firePointerId !== null) {
      this.firePointerId = null;
      this.callbacks.onCancelCharge();
    }
    for (const cleanup of this.cleanups) {
      cleanup();
    }
    this.cleanups.length = 0;
    this.root.remove();
    this.modalEl.remove();
  }

  private canDisplayTankActivateTrait(tank: ReadonlyTankView, view: ReadonlyMatchView): boolean {
    switch (tank.tankId) {
      case 'crocodile': {
        if (!tank.alive || tank.airborne || tank.burrowed || tank.submerged) {
          return false;
        }
        return view.combatants.some(
          (other) =>
            other.alive &&
            other.team !== tank.team &&
            !other.airborne &&
            !other.burrowed &&
            !other.submerged &&
            Math.hypot(other.x - tank.x, other.y - tank.y) <= 48,
        );
      }
      case 'shark': {
        if (!tank.alive || tank.airborne || tank.burrowed) {
          return false;
        }
        return tank.submerged || tank.y >= view.terrain.waterLevelY - 40;
      }
      case 'leopard': {
        return !tank.burrowed && !tank.submerged && tank.fuel >= 40;
      }
      default:
        return true;
    }
  }

  private createJoySector(wedgePath: string, glyphPoints: string): SVGGElement {
    const group = createSvgElement('g', { class: 'wf-joy-sector' });
    group.append(
      createSvgElement('path', { d: wedgePath, class: 'wf-joy-wedge' }),
      createSvgElement('polygon', { points: glyphPoints, class: 'wf-joy-glyph' }),
    );
    return group;
  }

  private computeLiquidY(ratio: number): string {
    if (ratio <= 0) {
      return '96.00';
    }
    if (ratio >= 1) {
      return '5.00';
    }
    return (92 - ratio * 84).toFixed(2);
  }

  private updateGameOverModal(view: ReadonlyMatchView, isGameOver: boolean): void {
    this.modalEl.hidden = !isGameOver;
    if (!isGameOver) {
      return;
    }

    const winnerText = view.winnerLabel ? `WINNER: ${view.winnerLabel}` : 'DRAW';
    this.winnerTitleEl.textContent = `MATCH OVER — ${winnerText}`;

    const sorted = view.combatants
      .slice()
      .sort((a, b) => Number(b.alive) - Number(a.alive) || b.damageDealt - a.damageDealt);

    for (let i = 0; i < MAX_SCOREBOARD_ROWS; i++) {
      const row = this.scoreboardRows[i]!;
      const c = sorted[i];
      if (!c) {
        row.hidden = true;
        continue;
      }
      row.hidden = false;
      const status = c.alive
        ? 'ALIVE'
        : c.deathReason === 'drown'
          ? 'DROWN'
          : c.deathReason === 'bungee'
            ? 'FALL'
            : 'KO';
      row.textContent = `S${c.slotIndex} ${c.name} | DMG:${Math.round(c.damageDealt)} | K:${c.kills} | ${status}`;
    }
  }

  private formatWeaponLabel(slot: WeaponSlot, weapon: TankWeaponEntry): string {
    const tag = BEHAVIOR_BADGE_MAP[weapon.behavior.id];
    const badge = tag ? ` [${tag}]` : '';
    const dmg =
      weapon.projectileCount > 1
        ? `${weapon.projectileCount}x${weapon.damage}`
        : `${weapon.damage}`;
    return `[${slot}] ${weapon.shortName}${badge} ${dmg} | R${weapon.explosionRadius} D${weapon.delayCost}`;
  }

  private setButtonDisabled(btn: HTMLButtonElement, disabled: boolean): void {
    btn.disabled = disabled;
    btn.classList.toggle('wf-btn-disabled', disabled);
  }

  private setAngleHoldState(dir: -1 | 0 | 1): void {
    if (this.activeAngleDir === dir) {
      return;
    }
    this.activeAngleDir = dir;
    this.callbacks.onAngleHold(dir);
  }

  private setMoveHoldState(dir: -1 | 0 | 1): void {
    if (this.activeMoveDir === dir) {
      return;
    }
    this.activeMoveDir = dir;
    this.callbacks.onMoveHold(dir);
  }

  private releaseAngleHoldIfNeeded(): void {
    this.joySectorUp.classList.remove('is-pressed');
    this.joySectorDown.classList.remove('is-pressed');
    this.angPlusBtn.classList.remove('is-pressed');
    this.angMinusBtn.classList.remove('is-pressed');
    if (this.activeAngleDir !== 0) {
      this.activeAngleDir = 0;
      this.callbacks.onAngleHold(0);
    }
  }

  private releaseMoveHoldIfNeeded(): void {
    this.joySectorLeft.classList.remove('is-pressed');
    this.joySectorRight.classList.remove('is-pressed');
    this.moveLeftBtn.classList.remove('is-pressed');
    this.moveRightBtn.classList.remove('is-pressed');
    if (this.activeMoveDir !== 0) {
      this.activeMoveDir = 0;
      this.callbacks.onMoveHold(0);
    }
  }

  private createClickButton(
    label: string,
    className: string,
    onClick: () => void,
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;

    const onPointerDown = (ev: PointerEvent): void => {
      ev.stopPropagation();
    };
    const onClickEv = (ev: MouseEvent): void => {
      ev.stopPropagation();
      if (!this.disposed && !btn.disabled) {
        onClick();
      }
    };

    btn.addEventListener('pointerdown', onPointerDown);
    btn.addEventListener('click', onClickEv);
    this.cleanups.push(() => {
      btn.removeEventListener('pointerdown', onPointerDown);
      btn.removeEventListener('click', onClickEv);
    });
    return btn;
  }

  private createHoldButton(
    className: string,
    ariaLabel: string,
    onHoldChange: (down: boolean) => void,
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.title = ariaLabel;
    btn.setAttribute('aria-label', ariaLabel);

    let heldPointerId: number | null = null;

    const release = (ev: PointerEvent): void => {
      if (heldPointerId !== ev.pointerId) {
        return;
      }
      heldPointerId = null;
      btn.classList.remove('is-pressed');
      onHoldChange(false);
    };

    const onPointerDown = (ev: PointerEvent): void => {
      ev.preventDefault();
      ev.stopPropagation();
      if (this.disposed || btn.disabled || heldPointerId !== null) {
        return;
      }
      heldPointerId = ev.pointerId;
      btn.setPointerCapture?.(ev.pointerId);
      btn.classList.add('is-pressed');
      onHoldChange(true);
    };

    btn.addEventListener('pointerdown', onPointerDown);
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);

    this.cleanups.push(() => {
      heldPointerId = null;
      btn.removeEventListener('pointerdown', onPointerDown);
      btn.removeEventListener('pointerup', release);
      btn.removeEventListener('pointercancel', release);
      btn.removeEventListener('lostpointercapture', release);
    });
    return btn;
  }

  private createFireButton(): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'wf-btn wf-btn-danger wf-fire-btn';
    btn.textContent = 'HOLD FIRE';

    const onPointerDown = (ev: PointerEvent): void => {
      ev.preventDefault();
      ev.stopPropagation();
      if (this.disposed || btn.disabled || this.firePointerId !== null) {
        return;
      }
      this.firePointerId = ev.pointerId;
      btn.setPointerCapture?.(ev.pointerId);
      btn.classList.add('is-pressed');
      this.callbacks.onStartCharge();
    };

    const onPointerUp = (ev: PointerEvent): void => {
      if (this.firePointerId !== ev.pointerId) {
        return;
      }
      this.firePointerId = null;
      btn.classList.remove('is-pressed');
      this.callbacks.onReleaseFire();
    };

    const onPointerCancel = (ev: PointerEvent): void => {
      if (this.firePointerId !== ev.pointerId) {
        return;
      }
      this.firePointerId = null;
      btn.classList.remove('is-pressed');
      this.callbacks.onCancelCharge();
    };

    btn.addEventListener('pointerdown', onPointerDown);
    btn.addEventListener('pointerup', onPointerUp);
    btn.addEventListener('pointercancel', onPointerCancel);
    btn.addEventListener('lostpointercapture', onPointerCancel);

    this.cleanups.push(() => {
      btn.removeEventListener('pointerdown', onPointerDown);
      btn.removeEventListener('pointerup', onPointerUp);
      btn.removeEventListener('pointercancel', onPointerCancel);
      btn.removeEventListener('lostpointercapture', onPointerCancel);
    });
    return btn;
  }
}
