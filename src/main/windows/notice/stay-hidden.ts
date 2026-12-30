import type { App, BrowserWindow } from 'electron';
import { windowManager } from '../window-manager';

/** The Electron side of a Frink hidden with ⌘H; tests pass a fake. */
export type HiddenHost = {
  app: () => Pick<App, 'isHidden' | 'once'>;
  windows: () => BrowserWindow[];
};

/** Call before showing a card. macOS brings back every window of a hidden app as soon as one of them
 * shows, so each is hidden by itself, and Frink's own window returns with the person. */
export function stayHidden({ app, windows }: HiddenHost): void {
  if (process.platform !== 'darwin' || !app().isHidden()) return;
  // One in the Dock or in a space of its own does not come forward, and hiding it would lose that place.
  const hidden = windows().filter((window) => !window.isMinimized() && !window.isFullScreen());
  for (const window of hidden) window.hide();
  // Not `activate`, which is silent when the person comes back with ⌘Tab.
  app().once('did-become-active', () => {
    // The brief stays away: it opens with its shortcut, as it was left.
    for (const window of windowManager.getAll()) if (hidden.includes(window)) window.show();
  });
}
