import { RealTimeClock } from '../engine/core/Clock.js';
import type { ISimulationClock, TimerHandle } from '../engine/core/Clock.js';
import type { ClientMessage, ServerMessage } from '../engine/protocol/Messages.js';
import { DEFAULT_SERVER_PORT } from '../engine/protocol/RoomTypes.js';
import type { RoomState, RoomSummary, ServerInfo } from '../engine/protocol/RoomTypes.js';

export const DEFAULT_PC_TAILSCALE_URL = `ws://100.124.217.42:${DEFAULT_SERVER_PORT}`;

const STORAGE_SERVER_KEY = 'arc_boom_server_url';
const STORAGE_NICK_KEY = 'arc_boom_nickname';
const STORAGE_TOKEN_KEY = 'arc_boom_client_token';
const WS_OPEN_STATE = 1;

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected';
export type ClientEventListener = (msg: ServerMessage) => void;

export interface IWebSocketLike {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

export type WebSocketConstructor = new (url: string) => IWebSocketLike;

export interface IKeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ArcBoomWsClientOptions {
  readonly webSocketFactory?: WebSocketConstructor;
  readonly storage?: IKeyValueStorage;
  readonly clock?: ISimulationClock;
  readonly connectTimeoutMs?: number;
  readonly pingIntervalMs?: number;
}

class MemoryStorage implements IKeyValueStorage {
  private readonly map = new Map<string, string>();

  public getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  public setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

function getBrowserStorage(): IKeyValueStorage | null {
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    return window.localStorage;
  }
  return null;
}

export function getInitialServerUrl(): string {
  const storage = getBrowserStorage();
  if (storage) {
    const saved = storage.getItem(STORAGE_SERVER_KEY);
    if (saved) {
      return saved;
    }
  }
  if (typeof window !== 'undefined' && typeof window.location !== 'undefined') {
    const proto = window.location.protocol;
    const host = window.location.hostname;
    if (
      (proto === 'http:' || proto === 'https:') &&
      host &&
      host !== 'localhost' &&
      !window.location.port.startsWith('517')
    ) {
      const wsProto = proto === 'https:' ? 'wss:' : 'ws:';
      return `${wsProto}//${window.location.host}`;
    }
  }
  return DEFAULT_PC_TAILSCALE_URL;
}

export function normalizeWsUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_PC_TAILSCALE_URL;
  if (trimmed.startsWith('ws://') || trimmed.startsWith('wss://')) return trimmed;
  if (trimmed.startsWith('http://')) return `ws://${trimmed.slice(7)}`;
  if (trimmed.startsWith('https://')) return `wss://${trimmed.slice(8)}`;
  if (trimmed.includes(':')) return `ws://${trimmed}`;
  return `ws://${trimmed}:${DEFAULT_SERVER_PORT}`;
}

export function getSavedNickname(): string {
  const storage = getBrowserStorage();
  if (!storage) {
    return '사령관';
  }
  return storage.getItem(STORAGE_NICK_KEY) || `사령관_${Math.floor(100 + Math.random() * 899)}`;
}

export function saveNickname(name: string): void {
  getBrowserStorage()?.setItem(STORAGE_NICK_KEY, name);
}

export function saveServerUrl(url: string): void {
  getBrowserStorage()?.setItem(STORAGE_SERVER_KEY, url);
}

/**
 * Environment-agnostic WebSocket client for Arc-Boom multiplayer supporting browser WebSocket
 * and injectable WebSocket constructors for Node verification.
 */
export class ArcBoomWsClient {
  private readonly webSocketFactory: WebSocketConstructor | null;
  private readonly storage: IKeyValueStorage;
  private readonly clock: ISimulationClock;
  private readonly connectTimeoutMs: number;
  private readonly pingIntervalMs: number;

  private ws: IWebSocketLike | null = null;
  private readonly listeners = new Set<ClientEventListener>();
  private readonly statusListeners = new Set<(status: ConnectionStatus) => void>();
  private pingTimer: TimerHandle | null = null;

  private _status: ConnectionStatus = 'disconnected';
  private _playerId: string | null = null;
  private _serverInfo: ServerInfo | null = null;
  private _rooms: RoomSummary[] = [];
  private _currentRoom: RoomState | null = null;
  private _mySlotIndex: number | null = null;
  private _rttMs: number | null = null;

  constructor(options: ArcBoomWsClientOptions = {}) {
    this.webSocketFactory = options.webSocketFactory ?? null;
    this.storage = options.storage ?? getBrowserStorage() ?? new MemoryStorage();
    this.clock = options.clock ?? new RealTimeClock();
    this.connectTimeoutMs = options.connectTimeoutMs ?? 6000;
    this.pingIntervalMs = options.pingIntervalMs ?? 5000;
  }

  public get status(): ConnectionStatus {
    return this._status;
  }

  public get playerId(): string | null {
    return this._playerId;
  }

  public get serverInfo(): ServerInfo | null {
    return this._serverInfo;
  }

  public get rooms(): readonly RoomSummary[] {
    return this._rooms;
  }

  public get currentRoom(): RoomState | null {
    return this._currentRoom;
  }

  public get mySlotIndex(): number | null {
    return this._mySlotIndex;
  }

  public get rttMs(): number | null {
    return this._rttMs;
  }

  public onMessage(fn: ClientEventListener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  public onStatus(fn: (status: ConnectionStatus) => void): () => void {
    this.statusListeners.add(fn);
    return () => {
      this.statusListeners.delete(fn);
    };
  }

  public connect(rawUrl: string, playerName: string): Promise<void> {
    this.disconnect();
    const url = normalizeWsUrl(rawUrl);
    this.storage.setItem(STORAGE_SERVER_KEY, url);
    this.storage.setItem(STORAGE_NICK_KEY, playerName);
    this.setStatus('connecting');

    const WsCtor = this.resolveWebSocketConstructor();
    if (!WsCtor) {
      this.setStatus('disconnected');
      return Promise.reject(new Error('WebSocket implementation is not available in this environment.'));
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WsCtor(url);
      this.ws = ws;

      const timeout = this.clock.setTimeout(() => {
        if (!settled) {
          settled = true;
          ws.close();
          this.setStatus('disconnected');
          reject(new Error('서버 응답 시간이 초과되었습니다. PC 서버 실행 및 주소를 확인하세요.'));
        }
      }, this.connectTimeoutMs);

      ws.onopen = () => {
        const savedToken = this.storage.getItem(STORAGE_TOKEN_KEY) ?? undefined;
        this.send({ type: 'hello', playerName, clientToken: savedToken });
        this.startPing();
      };

      ws.onmessage = (evt) => {
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(evt.data)) as ServerMessage;
        } catch {
          return;
        }

        if (msg.type === 'welcome') {
          this._playerId = msg.playerId;
          this._serverInfo = msg.serverInfo;
          this.storage.setItem(STORAGE_TOKEN_KEY, msg.clientToken);
          this.setStatus('connected');
          if (!settled) {
            settled = true;
            timeout.cancel();
            resolve();
          }
        } else if (msg.type === 'pong') {
          this._rttMs = Math.max(1, this.clock.nowMs() - msg.ts);
        } else if (msg.type === 'room_list') {
          this._rooms = msg.rooms;
        } else if (msg.type === 'room_joined') {
          this._currentRoom = msg.state;
          this._mySlotIndex = msg.mySlotIndex;
        } else if (msg.type === 'room_left') {
          this._currentRoom = null;
          this._mySlotIndex = null;
        } else if (msg.type === 'room_state') {
          this._currentRoom = msg.state;
          if (msg.state.match) {
            const combatant = msg.state.match.combatants.find((c) => c.id === this._playerId);
            if (combatant) {
              this._mySlotIndex = combatant.slotIndex;
            }
          } else {
            const mySlot = msg.state.slots.find((s) => s.playerId === this._playerId);
            if (mySlot) {
              this._mySlotIndex = mySlot.slotIndex;
            }
          }
        } else if (msg.type === 'turn_resolved') {
          this._currentRoom = msg.state;
        }

        for (const fn of [...this.listeners]) {
          fn(msg);
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          timeout.cancel();
          this.setStatus('disconnected');
          reject(new Error('PC 서버에 연결할 수 없습니다. 방화벽/Tailscale/주소를 확인하세요.'));
        }
      };

      ws.onclose = () => {
        this.stopPing();
        if (this.ws === ws) {
          this.ws = null;
          this.setStatus('disconnected');
        }
        if (!settled) {
          settled = true;
          timeout.cancel();
          reject(new Error('서버와의 연결이 종료되었습니다.'));
        }
      };
    });
  }

  public disconnect(): void {
    this.stopPing();
    if (this.ws) {
      const target = this.ws;
      this.ws = null;
      target.close();
    }
    this._currentRoom = null;
    this._mySlotIndex = null;
    this._playerId = null;
    this.setStatus('disconnected');
  }

  public send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WS_OPEN_STATE) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private resolveWebSocketConstructor(): WebSocketConstructor | null {
    if (this.webSocketFactory) {
      return this.webSocketFactory;
    }
    if (typeof globalThis.WebSocket !== 'undefined') {
      return globalThis.WebSocket as unknown as WebSocketConstructor;
    }
    return null;
  }

  private setStatus(next: ConnectionStatus): void {
    this._status = next;
    for (const fn of [...this.statusListeners]) {
      fn(next);
    }
  }

  private startPing(): void {
    this.stopPing();
    if (this.pingIntervalMs <= 0) {
      return;
    }
    this.pingTimer = this.clock.setInterval(() => {
      this.send({ type: 'ping', ts: this.clock.nowMs() });
    }, this.pingIntervalMs);
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      this.pingTimer.cancel();
      this.pingTimer = null;
    }
  }
}
