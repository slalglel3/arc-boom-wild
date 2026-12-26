export interface TimerHandle {
  cancel(): void;
}

export interface ISimulationClock {
  nowMs(): number;
  setTimeout(fn: () => void, delayMs: number): TimerHandle;
  setInterval(fn: () => void, intervalMs: number): TimerHandle;
}

interface UnrefableTimer {
  unref?: () => void;
}

/**
 * Wall-clock implementation backed by standard global timers.
 */
export class RealTimeClock implements ISimulationClock {
  public nowMs(): number {
    return Date.now();
  }

  public setTimeout(fn: () => void, delayMs: number): TimerHandle {
    const id = globalThis.setTimeout(fn, delayMs);
    (id as unknown as UnrefableTimer)?.unref?.();
    return {
      cancel: () => {
        globalThis.clearTimeout(id);
      },
    };
  }

  public setInterval(fn: () => void, intervalMs: number): TimerHandle {
    const id = globalThis.setInterval(fn, intervalMs);
    (id as unknown as UnrefableTimer)?.unref?.();
    return {
      cancel: () => {
        globalThis.clearInterval(id);
      },
    };
  }
}

interface ScheduledTask {
  readonly id: number;
  readonly fn: () => void;
  dueMs: number;
  readonly intervalMs: number | null;
  cancelled: boolean;
}

/**
 * Deterministic manual clock for simulation tests.
 */
export class VirtualClock implements ISimulationClock {
  private currentMs = 0;
  private nextId = 1;
  private readonly tasks = new Map<number, ScheduledTask>();

  public nowMs(): number {
    return this.currentMs;
  }

  public setTimeout(fn: () => void, delayMs: number): TimerHandle {
    const delay = Math.max(0, delayMs);
    return this.scheduleTask(fn, this.currentMs + delay, null);
  }

  public setInterval(fn: () => void, intervalMs: number): TimerHandle {
    const interval = Math.max(1, intervalMs);
    return this.scheduleTask(fn, this.currentMs + interval, interval);
  }

  public advance(ms: number): void {
    if (ms < 0) {
      throw new RangeError('VirtualClock.advance duration must be non-negative');
    }
    const targetMs = this.currentMs + ms;

    while (true) {
      const nextTask = this.popNextDueTask(targetMs);
      if (nextTask === null) {
        break;
      }
      this.currentMs = nextTask.dueMs;
      if (nextTask.intervalMs !== null) {
        nextTask.dueMs += nextTask.intervalMs;
        if (!nextTask.cancelled) {
          this.tasks.set(nextTask.id, nextTask);
        }
      }
      nextTask.fn();
    }

    this.currentMs = targetMs;
  }

  public clearAll(): void {
    for (const task of this.tasks.values()) {
      task.cancelled = true;
    }
    this.tasks.clear();
  }

  public getPendingCount(): number {
    return this.tasks.size;
  }

  private scheduleTask(fn: () => void, dueMs: number, intervalMs: number | null): TimerHandle {
    const task: ScheduledTask = {
      id: this.nextId++,
      fn,
      dueMs,
      intervalMs,
      cancelled: false,
    };
    this.tasks.set(task.id, task);

    return {
      cancel: () => {
        if (!task.cancelled) {
          task.cancelled = true;
          this.tasks.delete(task.id);
        }
      },
    };
  }

  private popNextDueTask(targetMs: number): ScheduledTask | null {
    let best: ScheduledTask | null = null;
    for (const task of this.tasks.values()) {
      if (task.cancelled || task.dueMs > targetMs) {
        continue;
      }
      if (
        best === null ||
        task.dueMs < best.dueMs ||
        (task.dueMs === best.dueMs && task.id < best.id)
      ) {
        best = task;
      }
    }
    if (best !== null) {
      this.tasks.delete(best.id);
    }
    return best;
  }
}
