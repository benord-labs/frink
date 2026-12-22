import type { BrowserWindow } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { askUserNatively } from '../lib/browser/safety/native-prompt';
import * as database from '../lib/db';
import { setPreference } from '../lib/db/repos/composer-settings';
import { freshDb } from '../lib/db/test-utils/fresh-db';
import { desktopPresence } from '../lib/mobile';
import { executionReady } from '../lib/mobile/domain/context';
import { bringToFront } from '../lib/window';
import { showFrinkAt, startTray } from './tray';

// The brief's panel never registers with the window manager, so on macOS with the main window
// closed there is no app window, even while the panel is open and in front.
describe("with no window but the brief's panel", () => {
  it('is not ready to run work, and Frink is not in view', () => {
    const power = { getSystemIdleState: () => 'active' as const, getSystemIdleTime: () => 0 };
    expect(executionReady()).toBe(false);
    expect(desktopPresence(power).inView).toBe(false);
  });

  it('raises nothing after a finished sign-in', () => {
    const activateApp = vi.fn();
    bringToFront(null, activateApp);
    expect(activateApp).not.toHaveBeenCalled();
  });

  it('never holds a native question that would vanish with it', async () => {
    const showMessageBox = vi.fn(async () => ({ response: 0, checkboxChecked: false }));
    await askUserNatively({ message: 'Allow this site?' }, { showMessageBox });
    expect(showMessageBox).toHaveBeenCalledWith({ message: 'Allow this site?' });
  });

  it('opens a new main window at the chat', () => {
    const db = freshDb();
    vi.spyOn(database, 'getDatabase').mockReturnValue(db);
    setPreference(db, 'tray.showStatus', false);
    const open = vi.fn<(search?: URLSearchParams) => void>();
    startTray(open);

    showFrinkAt({ chatId: 'c1' });

    expect(open.mock.calls[0][0]?.toString()).toBe('chat=c1');
  });
});

describe('bringToFront', () => {
  it.each<[NodeJS.Platform, string[]]>([
    ['darwin', ['show', 'restore', 'activate', 'focus']],
    // Only Windows needs the brief spell on top, and it must not stay there.
    ['win32', ['show', 'restore', 'focus', 'on top: true', 'on top: false']],
  ])('shows, restores and focuses on %s', (platform, expected) => {
    vi.useFakeTimers();
    vi.spyOn(process, 'platform', 'get').mockReturnValue(platform);
    const calls: string[] = [];
    // SAFETY: bringToFront calls only these methods.
    const window = {
      isDestroyed: () => false,
      isVisible: () => false,
      isMinimized: () => true,
      show: () => void calls.push('show'),
      restore: () => void calls.push('restore'),
      focus: () => void calls.push('focus'),
      setAlwaysOnTop: (onTop: boolean) => void calls.push(`on top: ${onTop}`),
    } as BrowserWindow;
    bringToFront(window, () => void calls.push('activate'));
    vi.runAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();

    expect(calls).toEqual(expected);
  });
});
