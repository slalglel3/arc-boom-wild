import { App } from '@capacitor/app';
import type { PluginListenerHandle } from '@capacitor/core';

interface LockableScreenOrientation {
  lock?(orientation: string): Promise<void>;
}

/**
 * Locks mobile landscape viewport behavior, blocks pinch/zoom gestures,
 * attempts WebView landscape orientation lock, and registers a safe Capacitor back-button guard.
 */
export class ViewportGuard {
  private attached = false;
  private disposed = false;
  private backButtonHandle: PluginListenerHandle | null = null;

  private readonly onGesturePrevent = (ev: Event): void => {
    ev.preventDefault();
  };

  private readonly onTouchMove = (ev: TouchEvent): void => {
    if (ev.touches.length > 1) {
      ev.preventDefault();
    }
  };

  private readonly onWheel = (ev: WheelEvent): void => {
    if (ev.ctrlKey) {
      ev.preventDefault();
    }
  };

  public attach(): void {
    if (this.attached || this.disposed) {
      return;
    }
    this.attached = true;

    if (typeof document !== 'undefined') {
      document.addEventListener('gesturestart', this.onGesturePrevent, { passive: false });
      document.addEventListener('gesturechange', this.onGesturePrevent, { passive: false });
      document.addEventListener('gestureend', this.onGesturePrevent, { passive: false });
      document.addEventListener('touchmove', this.onTouchMove, { passive: false });
      document.addEventListener('contextmenu', this.onGesturePrevent);
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('wheel', this.onWheel, { passive: false });
    }

    this.lockLandscapeOrientation();
    this.registerCapacitorBackButton();
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    if (this.attached) {
      this.attached = false;
      if (typeof document !== 'undefined') {
        document.removeEventListener('gesturestart', this.onGesturePrevent);
        document.removeEventListener('gesturechange', this.onGesturePrevent);
        document.removeEventListener('gestureend', this.onGesturePrevent);
        document.removeEventListener('touchmove', this.onTouchMove);
        document.removeEventListener('contextmenu', this.onGesturePrevent);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('wheel', this.onWheel);
      }
    }

    if (this.backButtonHandle) {
      const handle = this.backButtonHandle;
      this.backButtonHandle = null;
      void handle.remove().catch(() => {});
    }
  }

  private lockLandscapeOrientation(): void {
    try {
      if (typeof screen === 'undefined' || !screen.orientation) {
        return;
      }
      const orientation = screen.orientation as unknown as LockableScreenOrientation;
      if (typeof orientation.lock === 'function') {
        void orientation.lock('landscape').catch(() => {});
      }
    } catch {
      // Orientation lock is unsupported in desktop browsers or unlocked contexts.
    }
  }

  private registerCapacitorBackButton(): void {
    try {
      const maybePromise = App.addListener('backButton', ({ canGoBack }) => {
        if (canGoBack && typeof window !== 'undefined') {
          window.history.back();
        }
      });
      void maybePromise
        .then((handle) => {
          if (this.disposed) {
            void handle.remove().catch(() => {});
            return;
          }
          this.backButtonHandle = handle;
        })
        .catch(() => {});
    } catch {
      // Capacitor App plugin unavailable outside native WebView; browser fallback no-op.
    }
  }
}
