import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { SoundController } from '../../src/audio/SoundController.js';
import { SoundSynth } from '../../src/audio/SoundSynth.js';
import type {
  FilteredNoiseParams,
  ISoundBackend,
  OscSweepParams,
} from '../../src/audio/SoundSynth.js';
import { VirtualClock } from '../../src/engine/core/Clock.js';
import type { DomainEvent, DomainEventListener } from '../../src/engine/core/DomainEvents.js';
import type { ReadonlyMatchView } from '../../src/engine/core/MatchViews.js';
import type { CombatantConfig } from '../../src/engine/entities/Tank.js';
import type { WeaponSlot } from '../../src/engine/weapons/WeaponBehavior.js';
import { LocalMatchSession } from '../../src/net/LocalMatchSession.js';
import type { IMatchSession } from '../../src/net/MatchSession.js';
import { tankRegistry } from '../../src/registry/TankRegistry.js';

class SpySoundBackend implements ISoundBackend {
  public readonly oscCalls: OscSweepParams[] = [];
  public readonly noiseCalls: FilteredNoiseParams[] = [];
  public disposed = false;

  public playOscSweep(params: OscSweepParams): void {
    this.oscCalls.push(params);
  }

  public playFilteredNoise(params: FilteredNoiseParams): void {
    this.noiseCalls.push(params);
  }

  public dispose(): void {
    this.disposed = true;
  }
}

class StubEventSession implements IMatchSession {
  public readonly mode = 'online' as const;
  public mySlotIndex: number | null = 0;
  private readonly listeners = new Set<DomainEventListener>();

  public getReadView(): ReadonlyMatchView | null {
    return null;
  }

  public subscribeEvents(listener: DomainEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public subscribeState(_listener: (view: ReadonlyMatchView) => void): () => void {
    return () => {};
  }

  public move(_dir: -1 | 1, _dtSec: number): void {}

  public updateAim(
    _slotIndex: number,
    _updates: { facing?: 1 | -1; aimAngleDeg?: number; weaponSlot?: WeaponSlot },
  ): void {}

  public fire(_params: {
    power: number;
    angleDeg: number;
    facing: 1 | -1;
    weaponSlot: WeaponSlot;
  }): void {}

  public passTurn(): void {}

  public emit(ev: DomainEvent): void {
    for (const listener of [...this.listeners]) {
      listener(ev);
    }
  }

  public dispose(): void {
    this.listeners.clear();
  }
}

function makeStingerMatchCombatants(): CombatantConfig[] {
  return [
    {
      slotIndex: 0,
      id: 'p1',
      name: 'Stinger P1',
      kind: 'human',
      aiDifficulty: 'normal',
      tankId: 'wolf',
      team: 0,
      color: '',
    },
    {
      slotIndex: 1,
      id: 'p2',
      name: 'Titan P2',
      kind: 'human',
      aiDifficulty: 'normal',
      tankId: 'turtle',
      team: 1,
      color: '',
    },
  ];
}

describe('SoundSynth & SoundController', () => {
  it('safely no-ops in headless Node without window/AudioContext and plays patches polymorphically', () => {
    const headlessSynth = new SoundSynth();
    expect(() => {
      headlessSynth.playClick();
      headlessSynth.playTurnChime(true);
      headlessSynth.playTurnChime(false);
      headlessSynth.playVictory();
      headlessSynth.playBungeeSplash();
      headlessSynth.playPatch(tankRegistry.get('wolf').weapons[0].fireAudio);
      headlessSynth.playPatch(tankRegistry.get('leopard').weapons[0].impactAudio, {
        intensity: 1.2,
        playCoreBoom: true,
      });
      headlessSynth.dispose();
    }).not.toThrow();

    const backend = new SpySoundBackend();
    const synth = new SoundSynth({ backend });

    for (const mod of tankRegistry.list()) {
      for (const weapon of mod.weapons) {
        synth.playPatch(weapon.fireAudio);
        synth.playPatch(weapon.impactAudio, { intensity: 1.0, playCoreBoom: true });
      }
    }

    expect(backend.oscCalls.length).toBeGreaterThan(0);
    expect(backend.noiseCalls.length).toBeGreaterThan(0);

    // Toggle off suppresses subsequent backend calls
    expect(synth.toggle()).toBe(false);
    const oscBefore = backend.oscCalls.length;
    const noiseBefore = backend.noiseCalls.length;
    synth.playClick();
    synth.playPatch(tankRegistry.get('crocodile').weapons[0].impactAudio, { playCoreBoom: true });
    expect(backend.oscCalls.length).toBe(oscBefore);
    expect(backend.noiseCalls.length).toBe(noiseBefore);

    synth.setEnabled(true);
    expect(synth.isEnabled()).toBe(true);
    synth.dispose();
    expect(backend.disposed).toBe(true);
  });

  it('triggers MuzzleFired once per wave (Stinger 4-shot salvo) and ProjectileImpacted with playCoreBoom', () => {
    const clock = new VirtualClock();
    const session = new LocalMatchSession({
      clock,
      simIntervalMs: 16,
      engineOptions: {
        seed: 202612,
        mapId: 'sky_citadel',
        teamMode: 'teams2',
        combatants: makeStingerMatchCombatants(),
      },
    });

    const backend = new SpySoundBackend();
    const synth = new SoundSynth({ backend });
    const playPatchSpy = vi.spyOn(synth, 'playPatch');
    const playTurnChimeSpy = vi.spyOn(synth, 'playTurnChime');

    const controller = new SoundController({ session, synth, tankRegistry });
    expect(controller.getSynth()).toBe(synth);

    const active = session.getReadView()!.combatants[session.getReadView()!.activeSlotIndex!]!;
    const stingerWeapon1 = tankRegistry.get('wolf').weapons[0];

    // Fire Stinger slot 1 (4-shot salvo in 1 wave)
    session.fire({
      power: 55,
      angleDeg: 45,
      facing: active.facing,
      weaponSlot: 1,
    });

    // Advance enough simulated time for all 4 projectiles to launch, impact, and resolve turn
    clock.advance(8000);

    const firePatchCalls = playPatchSpy.mock.calls.filter(
      ([patch, opts]) => patch === stingerWeapon1.fireAudio && opts === undefined,
    );
    expect(firePatchCalls.length).toBe(1);

    const impactPatchCalls = playPatchSpy.mock.calls.filter(
      ([patch, opts]) => patch === stingerWeapon1.impactAudio && opts?.playCoreBoom === true,
    );
    expect(impactPatchCalls.length).toBeGreaterThanOrEqual(1);
    expect(impactPatchCalls.length).toBeLessThanOrEqual(4);
    for (const [, opts] of impactPatchCalls) {
      expect(opts?.intensity).toBeGreaterThanOrEqual(0.8);
    }

    // TurnStarted emitted when turn resolved
    expect(playTurnChimeSpy).toHaveBeenCalled();

    controller.dispose();
    session.dispose();
    clock.clearAll();
  });

  it('routes TankFell, TurnStarted, MatchEnded, and skips outOfBounds ProjectileImpacted', () => {
    const session = new StubEventSession();
    const synth = new SoundSynth({ backend: new SpySoundBackend() });

    const playPatchSpy = vi.spyOn(synth, 'playPatch');
    const playSplashSpy = vi.spyOn(synth, 'playBungeeSplash');
    const playChimeSpy = vi.spyOn(synth, 'playTurnChime');
    const playVictorySpy = vi.spyOn(synth, 'playVictory');

    const controller = new SoundController({ session, synth, tankRegistry });
    const hammerWeapon2 = tankRegistry.get('elephant').weapons[1];

    // Out-of-bounds impact must NOT play impact sound
    session.emit({
      id: 1,
      kind: 'ProjectileImpacted',
      seed: {
        id: 'p_oob',
        ownerSlotIndex: 0,
        tankId: 'elephant',
        weaponSlot: 2,
        behaviorId: 'seismic',
        waveIndex: 0,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        windFactor: 1,
        damage: 100,
        explosionRadius: 50,
        color: '#fff',
        trailColor: '#fff',
        launchDelaySec: 0,
      },
      impact: {
        projectileId: 'p_oob',
        x: -10,
        y: 900,
        outOfBounds: true,
        craters: [],
        damageEvents: [],
      },
    });
    expect(playPatchSpy).not.toHaveBeenCalled();

    // Valid impact plays impactAudio with intensity = max(0.8, max(36, 84) / 42) = 2
    session.emit({
      id: 2,
      kind: 'ProjectileImpacted',
      seed: {
        id: 'p_hit',
        ownerSlotIndex: 0,
        tankId: 'elephant',
        weaponSlot: 2,
        behaviorId: 'seismic',
        waveIndex: 0,
        x: 300,
        y: 300,
        vx: 0,
        vy: 100,
        windFactor: 1,
        damage: 100,
        explosionRadius: 84,
        color: '#fff',
        trailColor: '#fff',
        launchDelaySec: 0,
      },
      impact: {
        projectileId: 'p_hit',
        x: 300,
        y: 300,
        outOfBounds: false,
        craters: [],
        damageEvents: [],
      },
    });
    expect(playPatchSpy).toHaveBeenCalledWith(hammerWeapon2.impactAudio, {
      intensity: 2,
      playCoreBoom: true,
    });

    session.emit({
      id: 3,
      kind: 'TankFell',
      slotIndex: 1,
      x: 200,
      y: 780,
      killerSlotIndex: 0,
    });
    expect(playSplashSpy).toHaveBeenCalledTimes(1);

    session.mySlotIndex = 0;
    session.emit({
      id: 4,
      kind: 'TurnStarted',
      turnNumber: 2,
      activeSlotIndex: 0,
      wind: 5,
      suddenDeath: false,
    });
    session.emit({
      id: 5,
      kind: 'TurnStarted',
      turnNumber: 3,
      activeSlotIndex: 1,
      wind: -3,
      suddenDeath: false,
    });
    expect(playChimeSpy).toHaveBeenNthCalledWith(1, true);
    expect(playChimeSpy).toHaveBeenNthCalledWith(2, false);

    session.emit({
      id: 6,
      kind: 'MatchEnded',
      winnerTeam: 0,
      winnerLabel: '블루 팀',
    });
    expect(playVictorySpy).toHaveBeenCalledTimes(1);

    // detach stops listening
    controller.detach();
    session.emit({
      id: 7,
      kind: 'MatchEnded',
      winnerTeam: 0,
      winnerLabel: '블루 팀',
    });
    expect(playVictorySpy).toHaveBeenCalledTimes(1);

    controller.dispose();
  });

  it('enforces static isolation: src/audio/ has zero renderer/Canvas/React imports and zero switch(tankId)', () => {
    const audioDir = path.resolve(process.cwd(), 'src/audio');
    const files = fs.readdirSync(audioDir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(2);

    for (const file of files) {
      const content = fs.readFileSync(path.join(audioDir, file), 'utf8');
      expect(content).not.toMatch(/from\s+['"][^'"]*renderer/i);
      expect(content).not.toMatch(/from\s+['"]react['"]/i);
      expect(content).not.toMatch(/HTMLCanvasElement|CanvasRenderingContext2D|getContext\s*\(/);
      expect(content).not.toMatch(/switch\s*\(\s*tankId\s*\)/);
      expect(content).not.toMatch(/Fortress/i);
    }
  });
});
