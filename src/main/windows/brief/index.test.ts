import { EventEmitter } from 'node:events';
import type {
  BrowserWindow,
  BrowserWindowConstructorOptions,
  Display,
  WebContents,
} from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readClosedAt, saveClosedAt } from '../../lib/brief/store';
import * as database from '../../lib/db';
import { freshDb } from '../../lib/db/test-utils/fresh-db';
import { windowManager } from '../window-manager';
import { createBrief } from '.';

type FakePage = { ipc: EventEmitter } & Pick<
  WebContents,
  'send' | 'getZoomFactor' | 'setZoomFactor' | 'setWindowOpenHandler'
>;
type FakeMembers = Pick<
  BrowserWindow,
  | 'webContents'
  | 'loadFile'
  | 'isVisible'
  | 'isFocused'
  | 'isDestroyed'
  | 'getBounds'
  | 'setBounds'
  | 'setVisibleOnAllWorkspaces'
  | 'focus'
  | 'show'
  | 'hide'
  | 'blur'
  | 'destroy'
>;

/** A window that keeps its own visibility, focus and bounds, as a real one does. */
function fakeWindow({ height = 0 }: BrowserWindowConstructorOptions = {}): BrowserWindow {
  let visible = false;
  let focused = false;
  let bounds = { x: 0, y: 0, width: 0, height };
  const page: FakePage = {
    ipc: new EventEmitter(),
    send: vi.fn(),
    getZoomFactor: () => 1,
    setZoomFactor: () => undefined,
    setWindowOpenHandler: () => undefined,
  };
  const members: FakeMembers = {
    // SAFETY: the brief uses only a page's events and the members above.
    webContents: Object.assign(new EventEmitter(), page) as WebContents,
    loadFile: vi.fn(),
    isVisible: () => visible,
    isFocused: () => focused,
    isDestroyed: () => false,
    getBounds: () => bounds,
    setBounds: (next) => void (bounds = { ...bounds, ...next }),
    setVisibleOnAllWorkspaces: () => undefined,
    focus: () => void (focused = true),
    show: () => void (visible = focused = true),
    hide: () => void (visible = focused = false),
    blur: () => {
      focused = false;
      window.emit('blur');
    },
    destroy: () => void window.emit('closed'),
  };
  // SAFETY: the brief uses only a window's events and the members above.
  const window = Object.assign(new EventEmitter(), members) as BrowserWindow;
  return window;
}

// SAFETY: the brief reads only a display's work area.
const display = { workArea: { x: 0, y: 0, width: 1500, height: 900 } } as Display;
const screen = {
  getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  getDisplayNearestPoint: () => display,
  getDisplayMatching: () => display,
  getPrimaryDisplay: () => display,
};
const shortcuts = {
  register: vi.fn((_accelerator: string, _press: () => void) => true),
  unregister: vi.fn(),
  unregisterAll: vi.fn(),
  setSuspended: vi.fn(),
};
let panels: BrowserWindow[];

const realPlatform = process.platform;
function onPlatform(platform: NodeJS.Platform) {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
}

/** A main window on `platform`, with the brief ready beside it. */
function start(platform: NodeJS.Platform = 'darwin') {
  onPlatform(platform);
  const onRecording = vi.fn<(listener: (recording: boolean) => void) => void>();
  const brief = createBrief({
    createWindow: (options) => {
      panels.push(fakeWindow(options));
      return panels[panels.length - 1];
    },
    screen: () => screen,
    shortcuts: () => shortcuts,
    onRecording,
    onQuit: vi.fn(),
  });
  const main = fakeWindow();
  const attach = vi.fn();
  brief.start(main, attach);
  const openPanel = () => {
    brief.show();
    const panel = panels[panels.length - 1];
    panel.emit('ready-to-show');
    return panel;
  };
  return { brief, main, attach, openPanel, onRecording };
}

beforeEach(() => {
  const db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  // Set in shells that `electron-vite dev` opened.
  vi.stubEnv('ELECTRON_RENDERER_URL', undefined);
  vi.stubEnv('FRINK_CDP_PORT', undefined);
  panels = [];
});
afterEach(() => {
  onPlatform(realPlatform);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const mock of Object.values(shortcuts)) mock.mockReset();
  shortcuts.register.mockReturnValue(true);
});

describe('the panel', () => {
  it('opens on first use, joins the main window tRPC handler, and tells the page it is shown', () => {
    const { attach, openPanel } = start();
    expect(panels).toEqual([]);

    const panel = openPanel();

    expect(attach).toHaveBeenCalledWith(panel);
    expect(panel.loadFile).toHaveBeenCalledWith(expect.stringMatching(/brief\.html$/), {
      search: 'windowId=brief',
    });
    expect(panel.isVisible()).toBe(true);
    expect(panel.webContents.send).toHaveBeenCalledWith('brief:shown');
  });

  it("is never taken for Frink's own window", () => {
    const { openPanel } = start();
    expect(openPanel().isFocused()).toBe(true);
    expect(windowManager.getAll()).toEqual([]);
    expect(windowManager.getFocused()).toBeNull();
  });

  it('is hidden and shown again, never built twice', () => {
    const { brief, openPanel } = start();
    const panel = openPanel();
    panel.webContents.ipc.emit('brief:hide');
    expect(panel.isVisible()).toBe(false);

    brief.show();

    expect(panel.isVisible()).toBe(true);
    expect(panel.webContents.send).toHaveBeenCalledTimes(2);
    expect(panels).toHaveLength(1);
  });

  it('remembers when it was last looked at, once per hide', () => {
    const { brief, openPanel } = start();
    const panel = openPanel();
    expect(readClosedAt()).toBeUndefined();

    panel.webContents.ipc.emit('brief:hide');
    expect(readClosedAt()).toBeGreaterThan(0);
    expect(brief.isVisible()).toBe(false);

    saveClosedAt(1);
    panel.blur();
    expect(readClosedAt()).toBe(1);
  });

  it('hides when the person clicks away, unless something is pending', () => {
    const { brief, openPanel } = start();
    const panel = openPanel();
    panel.webContents.ipc.emit('brief:set-pending', {}, true);
    panel.blur();
    expect(panel.isVisible()).toBe(true);

    // The Undo ran out while the person was in another app.
    panel.webContents.ipc.emit('brief:set-pending', {}, false);
    expect(panel.isVisible()).toBe(false);

    brief.show();
    panel.blur();
    expect(panel.isVisible()).toBe(false);
  });

  it('stays open when the page first reports nothing pending, before it has focus', () => {
    const { openPanel } = start();
    const panel = openPanel();
    vi.spyOn(panel, 'isFocused').mockReturnValue(false);
    panel.webContents.ipc.emit('brief:set-pending', {}, false);
    expect(panel.isVisible()).toBe(true);
  });

  it('grows with its content up to 80% of the display', () => {
    const { openPanel } = start();
    const panel = openPanel();
    panel.webContents.ipc.emit('brief:resize', {}, 400);
    expect(panel.getBounds().height).toBe(400);
    panel.webContents.ipc.emit('brief:resize', {}, 4000);
    expect(panel.getBounds().height).toBe(720);
  });

  it('starts afresh after its page dies', () => {
    const { openPanel } = start();
    const panel = openPanel();
    panel.webContents.emit('render-process-gone');
    expect(openPanel()).not.toBe(panel);
  });

  it('leaves its close to the system, so quitting is never vetoed', () => {
    const { openPanel } = start();
    const preventDefault = vi.fn();
    openPanel().emit('close', { preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it.each<[NodeJS.Platform, boolean]>([
    ['win32', true],
    ['linux', true],
    ['darwin', false],
  ])('on %s goes with the main window: %s', (platform, gone) => {
    const { main, openPanel } = start(platform);
    const closed = vi.fn();
    openPanel().on('closed', closed);
    main.emit('closed');
    expect(closed).toHaveBeenCalledTimes(gone ? 1 : 0);
  });
});

describe('the shortcut', () => {
  it.each<[NodeJS.Platform, string]>([
    ['darwin', 'Alt+Space'],
    ['win32', 'Ctrl+Alt+Space'],
    ['linux', 'Ctrl+Alt+Space'],
  ])('defaults to a key that is free on %s', (platform, accelerator) => {
    const { brief } = start(platform);
    expect(shortcuts.register).toHaveBeenCalledWith(accelerator, expect.any(Function));
    expect(brief.getShortcut()).toEqual({ shortcut: accelerator, taken: false });
  });

  it('is off in a separate copy, such as the QA app, until someone chooses one', () => {
    vi.stubEnv('FRINK_CDP_PORT', '9333');
    const { brief } = start();
    expect(shortcuts.register).not.toHaveBeenCalled();
    expect(brief.getShortcut()).toEqual({ shortcut: null, taken: false });
  });

  it('opens the panel, and hides it when it is already in front', () => {
    start();
    const press = shortcuts.register.mock.calls[0][1];
    press();
    const [panel] = panels;
    panel.emit('ready-to-show');
    press();
    expect(panel.isVisible()).toBe(false);
    press();
    expect(panel.isVisible()).toBe(true);
  });

  it('replaces the old shortcut, even while recording has shortcuts paused', () => {
    const { brief } = start();
    expect(brief.saveShortcut('Ctrl+Shift+B').shortcut).toBe('Ctrl+Shift+B');
    expect(shortcuts.unregister).toHaveBeenCalledWith('Alt+Space');
    expect(shortcuts.setSuspended).toHaveBeenCalledWith(false);
    expect(shortcuts.setSuspended.mock.invocationCallOrder[0]).toBeLessThan(
      shortcuts.register.mock.invocationCallOrder[1],
    );
  });

  it('pauses while a new one is being recorded', () => {
    const { onRecording } = start();
    const [listener] = onRecording.mock.calls[0];
    listener(true);
    expect(shortcuts.setSuspended).toHaveBeenLastCalledWith(true);
  });

  it('reports a shortcut another app holds, or one the system cannot read, as taken', () => {
    const { brief } = start();
    shortcuts.register.mockReturnValueOnce(false);
    expect(brief.saveShortcut('Alt+K')).toEqual({ shortcut: 'Alt+K', taken: true });
    shortcuts.register.mockImplementationOnce(() => {
      throw new TypeError('conversion failure');
    });
    expect(brief.saveShortcut('Alt+é')).toEqual({ shortcut: 'Alt+é', taken: true });
  });

  it('stays off once turned off', () => {
    const { brief } = start();
    expect(brief.saveShortcut(null)).toEqual({ shortcut: null, taken: false });
    expect(shortcuts.register).toHaveBeenCalledTimes(1);
  });
});
