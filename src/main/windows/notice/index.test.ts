import { EventEmitter } from 'node:events';
import type {
  App,
  BrowserWindow,
  BrowserWindowConstructorOptions,
  Display,
  Notification,
  Rectangle,
  WebContents,
} from 'electron';
import log from 'electron-log';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTICE_MESSAGE, type Notice, type NoticeMessage } from '../../../shared/types/notice';
import * as database from '../../lib/db';
import { freshDb } from '../../lib/db/test-utils/fresh-db';
import * as sentry from '../../lib/sentry/init';
import { windowManager } from '../window-manager';
import * as windowSettings from '../window-settings';
import { createNotices } from '.';

type FakePage = { ipc: EventEmitter } & Pick<
  WebContents,
  'send' | 'getZoomFactor' | 'setZoomFactor' | 'setWindowOpenHandler'
>;
type FakeMembers = Pick<
  BrowserWindow,
  | 'webContents'
  | 'loadFile'
  | 'isVisible'
  | 'getBounds'
  | 'setBounds'
  | 'setVisibleOnAllWorkspaces'
  | 'focus'
  | 'show'
  | 'showInactive'
  | 'hide'
  | 'isMinimized'
  | 'isFullScreen'
  | 'isAlwaysOnTop'
  | 'isDestroyed'
  | 'destroy'
>;

/** A window that keeps its own visibility, zoom and bounds, as a real one does. */
function fakeWindow({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  alwaysOnTop = false,
}: BrowserWindowConstructorOptions) {
  let visible = false;
  let destroyed = false;
  let zoom = 1;
  let bounds: Rectangle = { x, y, width, height };
  const page: FakePage = {
    ipc: new EventEmitter(),
    send: vi.fn(),
    getZoomFactor: () => zoom,
    setZoomFactor: (next) => void (zoom = next),
    setWindowOpenHandler: () => undefined,
  };
  const members: FakeMembers = {
    // SAFETY: the cards use only a page's events and the members above.
    webContents: Object.assign(new EventEmitter(), page) as WebContents,
    loadFile: vi.fn(),
    isVisible: () => visible,
    getBounds: () => bounds,
    setBounds: (next) => void (bounds = { ...bounds, ...next }),
    setVisibleOnAllWorkspaces: () => undefined,
    focus: vi.fn(),
    show: vi.fn(() => void (visible = true)),
    showInactive: vi.fn(() => void (visible = true)),
    hide: vi.fn(() => void (visible = false)),
    isMinimized: () => false,
    isFullScreen: () => false,
    isAlwaysOnTop: () => alwaysOnTop,
    isDestroyed: () => destroyed,
    destroy: vi.fn(() => {
      destroyed = true;
      window.emit('closed');
    }),
  };
  // SAFETY: the cards use only a window's events and the members above.
  const window = Object.assign(new EventEmitter(), members) as BrowserWindow;
  return window;
}

type Outcome = 'show' | 'failed' | 'nothing';

const LEFT = { x: 0, y: 25, width: 1500, height: 875 };
const RIGHT = { x: 1500, y: 100, width: 1000, height: 700 };
const STAY_MS = 12_000;

type Setup = { isPackaged?: boolean; isSupported?: boolean; others?: BrowserWindow[] };

function start({ isPackaged = true, isSupported = true, others = [] }: Setup = {}) {
  let outcome: Outcome = 'failed';
  let cursor = { x: 10, y: 500 };
  const options: BrowserWindowConstructorOptions[] = [];
  const windows: BrowserWindow[] = [];
  const system: Notification[] = [];
  let isHidden = false;
  const app = Object.assign(new EventEmitter(), { isHidden: () => isHidden });
  // SAFETY: the cards read only a display's work area.
  const displayAt = (x: number) => ({ workArea: x < RIGHT.x ? LEFT : RIGHT }) as Display;
  const notices = createNotices({
    isSupported: () => isSupported,
    isPackaged: () => isPackaged,
    createNotification: () => {
      const show = () => {
        if (outcome === 'nothing') return;
        notification.emit(outcome, {}, 'UNErrorDomain error 1.');
      };
      // SAFETY: only a notification's events and `show` are used.
      const notification = Object.assign(new EventEmitter(), { show }) as Notification;
      system.push(notification);
      return notification;
    },
    createWindow: (asked) => {
      options.push(asked);
      windows.push(fakeWindow(asked));
      return windows[windows.length - 1];
    },
    screen: () => ({
      getCursorScreenPoint: () => cursor,
      getDisplayNearestPoint: ({ x }) => displayAt(x),
      getDisplayMatching: ({ x }) => displayAt(x),
    }),
    // SAFETY: only whether the app is hidden and its events are used.
    app: () => app as App,
    windows: () => [...others, ...windows],
  });
  const latest = () => windows[windows.length - 1];
  const tell = (message: NoticeMessage) =>
    latest().webContents.ipc.emit(NOTICE_MESSAGE, {}, message);
  return {
    ...notices,
    options,
    windows,
    system,
    tell,
    latest,
    nextOutcome: (next: Outcome) => void (outcome = next),
    moveCursor: (x: number, y: number) => void (cursor = { x, y }),
    /** ⌘H, and the person coming back. */
    hideApp: () => void (isHidden = true),
    comeBack: () => app.emit('did-become-active'),
    /** The page loads, draws what it was sent and says how tall that is. */
    draw(height = 100) {
      tell({ kind: 'ready' });
      tell({ kind: 'size', height });
    },
    /** The cards the page was last sent. */
    cards: (): Notice[] => vi.mocked(latest().webContents.send).mock.lastCall?.[1],
  };
}

const words = (title: string) => ({ title, body: 'Two orders came in' });
const nothing = () => undefined;

const realPlatform = process.platform;
function onPlatform(platform: NodeJS.Platform) {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
}

beforeEach(() => {
  vi.useFakeTimers();
  onPlatform('darwin');
  vi.spyOn(database, 'getDatabase').mockReturnValue(freshDb());
  vi.spyOn(windowSettings, 'getPersistedZoomFactor').mockReturnValue(1);
  vi.spyOn(log, 'warn').mockImplementation(nothing);
  // Set in shells that `electron-vite dev` opened.
  vi.stubEnv('ELECTRON_RENDERER_URL', undefined);
});
afterEach(() => {
  onPlatform(realPlatform);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('sending', () => {
  it('leaves a notification the system shows to the system, and hears its click', () => {
    const { notify, nextOutcome, windows, system, refusalHelp } = start();
    nextOutcome('show');
    const onClick = vi.fn();
    notify(words('Stockroom'), onClick);
    system[0].emit('click');

    expect(onClick).toHaveBeenCalledOnce();
    expect(windows).toEqual([]);
    expect(refusalHelp()).toBeNull();
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('shows the same words itself when the system refuses, and logs why', () => {
    const { notify, cards } = start();
    notify(words('Stockroom'), nothing);

    expect(cards()).toEqual([
      expect.objectContaining({ ...words('Stockroom'), sound: 'turnComplete' }),
    ]);
    expect(log.warn).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      expect.stringContaining('UNErrorDomain'),
    );
  });

  it('keeps to its own card on a Mac whose owner said no to notifications', () => {
    const report = vi.spyOn(sentry, 'captureMainMessage');
    const { notify, cards, refusalHelp } = start({ isPackaged: true });
    // The system refuses each try, also after the five minutes.
    for (const title of ['First', 'Second']) {
      notify(words(title), nothing);
      expect(cards()[0].title).toBe(title);
      vi.advanceTimersByTime(5 * 60_000);
    }
    expect(log.warn).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledOnce();
    expect(refusalHelp()).toContain('System Settings');
  });

  it('hears a refusal that comes later', () => {
    const { notify, nextOutcome, system, windows } = start();
    nextOutcome('nothing');
    notify(words('Stockroom'), nothing);
    expect(windows).toEqual([]);
    system[0].emit('failed', {}, 'Settings prevent it');
    expect(windows).toHaveLength(1);
  });

  it('does not wait for the system again until five minutes later', () => {
    const { notify, nextOutcome, system, cards, windows, refusalHelp } = start();
    notify(words('First'), nothing);
    notify(words('Second'), nothing);
    expect(system).toHaveLength(1);
    expect(cards().map(({ title }) => title)).toEqual(['Second', 'First']);

    vi.advanceTimersByTime(5 * 60_000);
    nextOutcome('show');
    notify(words('Third'), nothing);
    expect(system).toHaveLength(2);
    expect(windows).toHaveLength(1);
    expect(refusalHelp()).toBeNull();
  });

  it('uses the card where the system has no notifications at all', () => {
    const { notify, system, cards } = start({ isSupported: false });
    notify(words('Stockroom'), nothing, { sound: false });
    expect(system).toEqual([]);
    expect(cards()).toEqual([expect.objectContaining({ title: 'Stockroom', sound: false })]);
  });
});

describe('the help', () => {
  it('is on the newest card until the person deals with one', () => {
    const { notify, cards, refusalHelp, draw, tell } = start();
    notify(words('First'), nothing);
    notify(words('Second'), nothing);
    draw();
    expect(cards().map(({ help }) => help)).toEqual([refusalHelp(), undefined]);
    tell({ kind: 'close', id: cards()[0].id });
    expect(cards().map(({ help }) => help)).toEqual([undefined]);

    // A restart keeps the database, so no card says it again. The settings still do.
    const later = start();
    expect(later.refusalHelp()).toBeNull();
    later.notify(words('Third'), nothing);
    expect(later.cards()[0].help).toBeUndefined();
    expect(later.refusalHelp()).toContain('System Settings');
  });

  it('comes back after a card that nobody was there to see', () => {
    const { notify, cards, latest, refusalHelp, draw, moveCursor } = start();
    notify(words('First'), nothing);
    draw();
    vi.advanceTimersByTime(STAY_MS + 1000);
    expect(latest().destroy).toHaveBeenCalledOnce();

    notify(words('Second'), nothing);
    draw();
    expect(cards()[0].help).toBe(refusalHelp());
    // The mouse over the card is somebody reading it.
    const { x, y } = latest().getBounds();
    moveCursor(x + 5, y + 5);
    vi.advanceTimersByTime(1000);
    moveCursor(0, 800);
    vi.advanceTimersByTime(STAY_MS + 1000);

    notify(words('Third'), nothing);
    expect(cards()[0].help).toBeUndefined();
  });

  it.each<[NodeJS.Platform, boolean, string]>([
    ['darwin', true, 'open System Settings, Notifications, Frink'],
    ['darwin', false, 'runs from source'],
    ['win32', true, 'open Settings, System, Notifications'],
    ['linux', true, "your desktop's notification settings"],
  ])('on %s, packaged %s, says: %s', (platform, isPackaged, expected) => {
    onPlatform(platform);
    const { notify, refusalHelp } = start({ isPackaged });
    notify(words('Stockroom'), nothing);
    expect(refusalHelp()).toContain(expected);
  });
});

describe('the cards', () => {
  it('show once drawn, without ever taking the keyboard', () => {
    const { notify, options, latest, draw } = start();
    notify(words('First'), nothing);
    expect(options[0]).toMatchObject({ focusable: false, show: false, type: 'panel' });
    expect(latest().isVisible()).toBe(false);

    draw();
    notify(words('Second'), nothing);
    draw(208);

    expect(latest().showInactive).toHaveBeenCalledOnce();
    expect(latest().show).not.toHaveBeenCalled();
    expect(latest().focus).not.toHaveBeenCalled();
  });

  it('sit at the top right of the screen the cursor is on, at the app zoom', () => {
    vi.mocked(windowSettings.getPersistedZoomFactor).mockReturnValue(1.5);
    const { notify, latest, draw, moveCursor } = start();
    moveCursor(1600, 400);
    notify(words('Stockroom'), nothing);
    draw(100);
    // 360 wide and 100 tall at 1.5, 12 in from the corner.
    expect(latest().getBounds()).toEqual({ x: 1948, y: 112, width: 540, height: 150 });
  });

  it('open their own place once, then go', () => {
    const { notify, latest, tell, draw, cards } = start();
    const [openFirst, openSecond] = [vi.fn(), vi.fn()];
    notify(words('First'), openFirst);
    notify(words('Second'), openSecond);
    draw();
    const [second, first] = cards();

    tell({ kind: 'open', id: first.id });
    tell({ kind: 'open', id: first.id });
    expect(openFirst).toHaveBeenCalledOnce();
    expect(cards()).toEqual([second]);

    tell({ kind: 'close', id: second.id });
    expect(openSecond).not.toHaveBeenCalled();
    expect(latest().destroy).toHaveBeenCalledOnce();
  });

  it('are three at most, the newest', () => {
    const { notify, cards } = start();
    for (const title of ['1', '2', '3', '4']) notify(words(title), nothing);
    expect(cards().map(({ title }) => title)).toEqual(['4', '3', '2']);
  });

  it('go after 12 seconds on screen, and the next one gets a new window', () => {
    const { notify, latest, draw, windows } = start();
    notify(words('First'), nothing);
    // A slow first load does not use up the time.
    vi.advanceTimersByTime(20_000);
    draw();
    vi.advanceTimersByTime(STAY_MS - 1000);
    expect(latest().destroy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1500);
    expect(latest().destroy).toHaveBeenCalledOnce();

    notify(words('Second'), nothing);
    expect(windows).toHaveLength(2);
  });

  it('stay while the mouse is over them', () => {
    const { notify, latest, draw, moveCursor } = start();
    notify(words('Stockroom'), nothing);
    draw();
    const { x, y } = latest().getBounds();
    moveCursor(x + 5, y + 5);
    vi.advanceTimersByTime(60_000);
    expect(latest().destroy).not.toHaveBeenCalled();

    moveCursor(0, 800);
    vi.advanceTimersByTime(STAY_MS + 1000);
    expect(latest().destroy).toHaveBeenCalledOnce();
  });

  it('do not bring back a Frink hidden with ⌘H, whose own windows return with the person', () => {
    const [main, popup, closed] = [fakeWindow({}), fakeWindow({}), fakeWindow({})];
    const brief = fakeWindow({ alwaysOnTop: true });
    const inDock = Object.assign(fakeWindow({}), { isMinimized: () => true });
    const others = [main, popup, closed, brief, inDock];
    const { notify, draw, latest, hideApp, comeBack } = start({ others });
    hideApp();
    notify(words('Stockroom'), nothing);
    draw();
    expect(main.hide).toHaveBeenCalledBefore(vi.mocked(latest().showInactive));
    expect(brief.hide).toHaveBeenCalledOnce();
    expect(latest().isVisible()).toBe(true);
    expect(main.show).not.toHaveBeenCalled();

    closed.destroy();
    comeBack();
    expect(main.show).toHaveBeenCalledOnce();
    // A sign-in window that a page opened, which the window manager does not know.
    expect(popup.show).toHaveBeenCalledOnce();
    expect(closed.show).not.toHaveBeenCalled();
    expect(brief.show).not.toHaveBeenCalled();
    // What sits in the Dock stays there.
    expect(inDock.hide).not.toHaveBeenCalled();
    expect(inDock.show).not.toHaveBeenCalled();
  });

  it('leave the windows of a Frink that is not hidden alone', () => {
    const main = fakeWindow({});
    const { notify, draw } = start({ others: [main] });
    notify(words('Stockroom'), nothing);
    draw();
    expect(main.hide).not.toHaveBeenCalled();
  });

  it.each<[NodeJS.Platform, number]>([
    ['win32', 1],
    ['linux', 1],
    // Frink stays open on a Mac, so its cards do too.
    ['darwin', 0],
  ])('on %s, go %i times with the last window of Frink', (platform, times) => {
    onPlatform(platform);
    const { notify, latest } = start();
    notify(words('Stockroom'), nothing);
    windowManager.events.emit('window-all-closed');
    expect(latest().destroy).toHaveBeenCalledTimes(times);
  });

  it('leave a window the system closed alone', () => {
    const { notify, windows } = start();
    notify(words('First'), nothing);
    windows[0].emit('closed');
    notify(words('Second'), nothing);
    expect(windows[0].destroy).not.toHaveBeenCalled();
    expect(windows).toHaveLength(2);
  });

  it('start afresh after their page dies', () => {
    const { notify, latest, windows, cards } = start();
    notify(words('First'), nothing);
    latest().webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    notify(words('Second'), nothing);
    expect(windows).toHaveLength(2);
    expect(cards().map(({ title }) => title)).toEqual(['Second']);
  });
});
