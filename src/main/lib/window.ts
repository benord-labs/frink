import { app, type BrowserWindow } from 'electron';
import { windowManager } from '../windows/window-manager';

export function bringToFront(
  win?: BrowserWindow | null,
  activateApp = () => app.focus({ steal: true }),
) {
  const w = win ?? windowManager.getAll()[0];
  if (!w || w.isDestroyed()) return;

  // If you hide to tray / not visible, focus() alone won't show it
  if (!w.isVisible()) w.show();

  if (w.isMinimized()) w.restore();

  // Helps on macOS (activates the app)
  if (process.platform === 'darwin') {
    activateApp();
  }

  // Normal attempt
  w.focus();

  // Windows sometimes ignores focus; this "topmost blip" often works
  if (process.platform === 'win32') {
    w.setAlwaysOnTop(true);
    setTimeout(() => w.setAlwaysOnTop(false), 200);
  }
}
