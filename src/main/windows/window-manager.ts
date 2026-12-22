import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { refreshLoginShellEnvInBackground } from '../lib/platform/login-shell-env';
import { startKeepAwake } from '../lib/power';

/**
 * Tracks the application's windows (Frink is single-window) for focus resolution and lookup.
 * The brief's floating panel never registers, so "Frink's window" is never the panel.
 */
class WindowManager {
  private windows: Map<number, BrowserWindow> = new Map();
  private focusedWindowId: number | null = null;
  /** Electron's app-wide window events, for app windows only */
  readonly events = new EventEmitter();

  /** Register a window with the manager so it can be focused / looked up. */
  register(window: BrowserWindow): void {
    const electronId = window.id;
    this.windows.set(electronId, window);
    this.events.emit('browser-window-created');

    // Track focus
    window.on('focus', () => {
      this.focusedWindowId = electronId;
      // The user may have installed a tool in a terminal meanwhile.
      refreshLoginShellEnvInBackground();
      this.events.emit('browser-window-focus');
    });
    window.on('blur', () => this.events.emit('browser-window-blur'));

    // Clean up on close
    window.on('closed', () => {
      this.windows.delete(electronId);
      if (this.focusedWindowId === electronId) {
        this.focusedWindowId = null;
      }
      if (this.windows.size === 0) this.events.emit('window-all-closed');
    });

    if (this.windows.size === 1) {
      this.focusedWindowId = electronId;
    }
    // Idempotent; from here agent work can run, and keep-awake holds the Mac only while it does.
    startKeepAwake();
  }

  /** Unregister a window */
  unregister(window: BrowserWindow): void {
    this.windows.delete(window.id);
    if (this.focusedWindowId === window.id) {
      this.focusedWindowId = null;
    }
  }

  /** Get a window by Electron ID */
  get(id: number): BrowserWindow | undefined {
    return this.windows.get(id);
  }

  /** The app window focused last, if it still exists */
  getFocused(): BrowserWindow | null {
    if (this.focusedWindowId !== null) {
      const win = this.windows.get(this.focusedWindowId);
      if (win && !win.isDestroyed()) {
        return win;
      }
    }
    return null;
  }

  /** Get all active windows */
  getAll(): BrowserWindow[] {
    return Array.from(this.windows.values()).filter((w) => !w.isDestroyed());
  }

  /** Get the number of active windows */
  count(): number {
    return this.windows.size;
  }

  /** Find window by webContents ID */
  findByWebContentsId(webContentsId: number): BrowserWindow | undefined {
    for (const window of this.windows.values()) {
      if (!window.isDestroyed() && window.webContents.id === webContentsId) {
        return window;
      }
    }
    return undefined;
  }
}

// Singleton instance
export const windowManager = new WindowManager();
