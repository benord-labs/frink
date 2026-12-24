import { EventEmitter } from 'node:events';
import type {
  BrowserWindow,
  BrowserWindowConstructorOptions,
  DesktopCapturerSource,
  Display,
  NativeImage,
  PowerMonitor,
  SourcesOptions,
  WebContents,
} from 'electron';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { dropPictures, readPictures } from '../../lib/brief/look/pictures';
import { readClosedAt, saveClosedAt, saveTalkAccepted } from '../../lib/brief/store';
import { endTalk, isTalking, setTalk } from '../../lib/brief/talk/current';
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
  | 'showInactive'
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
    showInactive: () => void (visible = true),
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

// SAFETY: the brief reads only these parts of a display.
const display = {
  id: 7,
  scaleFactor: 2,
  size: { width: 1500, height: 900 },
  workArea: { x: 0, y: 0, width: 1500, height: 900 },
} as Display;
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
type ImageMembers = Pick<
  NativeImage,
  'isEmpty' | 'getSize' | 'resize' | 'crop' | 'toBitmap' | 'toJPEG' | 'toPNG'
>;
/** What the screen shows, as the capturer hands it over: every pixel of one brightness. */
function shot(brightness: number, name = 'screen'): NativeImage {
  const members: ImageMembers = {
    isEmpty: () => false,
    getSize: () => ({ width: 1500, height: 900 }),
    resize: () => image,
    crop: () => image,
    toBitmap: () => Buffer.from([brightness, brightness, brightness, 255]),
    toJPEG: () => Buffer.from(name),
    toPNG: () => Buffer.from(name),
  };
  // SAFETY: a picture is only measured, resized, sampled and encoded.
  const image = members as NativeImage;
  return image;
}
function source(display_id: string, thumbnail = shot(90)): DesktopCapturerSource {
  return { id: `screen:${display_id}`, name: 'Screen', display_id, thumbnail, appIcon: shot(0) };
}

type Access = 'granted' | 'denied';
const getSources = vi.fn(async (_options: SourcesOptions): Promise<DesktopCapturerSource[]> => []);
const getMediaAccessStatus = vi.fn((): Access => 'granted');
const createFromBitmap = vi.fn((_pixels: Buffer) => shot(90, 'test picture'));
const openExternal = vi.fn(async () => undefined);
let panels: BrowserWindow[];

const realPlatform = process.platform;
function onPlatform(platform: NodeJS.Platform) {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
}

/** A main window on `platform`, with the brief ready beside it. */
function start(platform: NodeJS.Platform = 'darwin') {
  onPlatform(platform);
  const onRecording = vi.fn<(listener: (recording: boolean) => void) => void>();
  const power = Object.assign(new EventEmitter(), {
    getSystemIdleState: vi.fn<PowerMonitor['getSystemIdleState']>(() => 'active'),
  });
  const brief = createBrief({
    createWindow: (options) => {
      panels.push(fakeWindow(options));
      return panels[panels.length - 1];
    },
    screen: () => screen,
    capturer: () => ({ getSources }),
    permissions: () => ({ getMediaAccessStatus }),
    images: () => ({ createFromBitmap }),
    openExternal,
    shortcuts: () => shortcuts,
    onRecording,
    onQuit: vi.fn(),
    // SAFETY: the brief only listens to it and asks whether the screen is locked.
    power: () => power as Pick<PowerMonitor, 'on'> & typeof power,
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
  return { brief, main, attach, openPanel, onRecording, power };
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
  dropPictures();
  endTalk();
  onPlatform(realPlatform);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const mock of Object.values(shortcuts)) mock.mockReset();
  shortcuts.register.mockReturnValue(true);
  getSources.mockReset().mockResolvedValue([]);
  getMediaAccessStatus.mockReset().mockReturnValue('granted');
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
    expect(panel.webContents.send).toHaveBeenCalledWith('brief:shown', { view: 'brief' });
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
    // The page hears of both, so a voice reading in it stops with the panel.
    const told = ['brief:shown', 'brief:hidden', 'brief:shown'];
    expect(vi.mocked(panel.webContents.send).mock.calls.map(([channel]) => channel)).toEqual(told);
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

describe('a picture of the screen', () => {
  it('is taken by its shortcut before the panel shows, of the display under the cursor', async () => {
    let shownFirst: boolean | null = null;
    const { brief } = start();
    getSources.mockImplementation(async () => {
      shownFirst = brief.isVisible();
      return [source('3', shot(90, 'other display')), source('7', shot(90, 'this display'))];
    });
    shortcuts.register.mock.calls[1][1]();
    await vi.waitFor(() => expect(panels).toHaveLength(1));

    expect(shownFirst).toBe(false);
    expect(getSources).toHaveBeenCalledExactlyOnceWith({
      types: ['screen'],
      thumbnailSize: { width: 3000, height: 1800 },
    });
    expect(readPictures().picture?.jpeg.toString()).toBe('this display');
  });

  it('is a test picture in a separate copy, such as the QA app, and never the real screen', async () => {
    vi.stubEnv('FRINK_CDP_PORT', '9333');
    const { brief } = start();
    await brief.lookAtScreen(null);

    expect(getSources).not.toHaveBeenCalled();
    expect(readPictures().picture?.jpeg.toString()).toBe('test picture');
    expect(createFromBitmap.mock.calls[0][0]).toHaveLength(512 * 320 * 4);
  });

  it('leaves an open panel out, then shows it as it was', async () => {
    const { brief, openPanel } = start();
    const panel = openPanel();
    getSources.mockImplementation(async () => {
      expect(panel.isVisible()).toBe(false);
      panel.emit('blur');
      return [source('7')];
    });
    await brief.lookAtScreen('tab');
    expect(panel.webContents.send).toHaveBeenCalledWith('brief:hidden');

    expect(panel.isVisible()).toBe(true);
    expect(readPictures().picture?.picked).toBe('tab');
    expect(panel.webContents.send).toHaveBeenLastCalledWith('brief:changed', {});
    expect(readClosedAt()).toBeUndefined();
  });

  it('keeps the panel open when the person clicks away, and is forgotten when they close it', async () => {
    const { brief, openPanel } = start();
    const panel = openPanel();
    getSources.mockResolvedValue([source('7')]);
    await brief.lookAtScreen(null);
    panel.blur();
    panel.webContents.ipc.emit('brief:set-pending', {}, true);
    panel.webContents.ipc.emit('brief:set-pending', {}, false);
    expect(panel.isVisible()).toBe(true);

    panel.webContents.ipc.emit('brief:hide');
    expect(panel.isVisible()).toBe(false);
    expect(readPictures().picture).toBeNull();
    expect(panel.webContents.send).toHaveBeenLastCalledWith('brief:changed', {});
  });

  it.each<[NodeJS.Platform, Access, DesktopCapturerSource[] | Error, string | null]>([
    ['darwin', 'denied', [source('7')], 'permission'],
    ['darwin', 'granted', [source('7', shot(0))], 'permission'],
    ['darwin', 'granted', new Error('no'), 'permission'],
    ['linux', 'granted', [], 'failed'],
    ['win32', 'granted', [source('3'), source('4')], 'failed'],
    ['linux', 'granted', [source('')], null],
  ])(
    'on %s with access %s, %o leaves the problem %s',
    async (platform, access, sources, problem) => {
      const { brief, openPanel } = start(platform);
      getMediaAccessStatus.mockReturnValue(access);
      if (sources instanceof Error) getSources.mockRejectedValue(sources);
      else getSources.mockResolvedValue(sources);
      const panel = openPanel();
      await brief.lookAtScreen(null);

      expect(readPictures()).toMatchObject({ problem });
      // A system prompt takes the focus, and the reason has to outlast it.
      panel.blur();
      expect(panel.isVisible()).toBe(true);
    },
  );

  it('opens the page where macOS is told to allow it', async () => {
    await start().brief.openScreenSettings();
    expect(openExternal).toHaveBeenCalledWith(expect.stringMatching(/Privacy_ScreenCapture$/));
  });
});

describe('Talk', () => {
  /** Presses the Talk shortcut, and begins a conversation as the panel's page does. */
  function talk(platform?: NodeJS.Platform) {
    const started = start(platform);
    const press = shortcuts.register.mock.calls[2][1];
    press();
    const [panel] = panels;
    panel.emit('ready-to-show');
    const ended = vi.fn();
    setTalk(ended);
    return { ...started, press, panel, ended };
  }

  it('opens at the bottom of the screen without taking the keyboard, once it was agreed to', () => {
    saveTalkAccepted();
    const { panel } = talk();
    expect(panel.isVisible()).toBe(true);
    expect(panel.isFocused()).toBe(false);
    expect(panel.loadFile).toHaveBeenCalledWith(expect.any(String), {
      search: 'windowId=brief&view=talk',
    });
    expect(panel.getBounds()).toMatchObject({ x: 490, width: 520, y: 900 - 24 - 240 });
  });

  it('takes the keyboard the first time, when there is something to agree to', () => {
    expect(talk().panel.isFocused()).toBe(true);
  });

  it('stays while the person works elsewhere, and hides once the conversation is over', () => {
    const { panel, ended } = talk();
    panel.blur();
    panel.webContents.ipc.emit('brief:set-pending', {}, true);
    panel.webContents.ipc.emit('brief:set-pending', {}, false);
    expect(panel.isVisible()).toBe(true);
    expect(ended).not.toHaveBeenCalled();
    setTalk(null);
    panel.blur();
    expect(panel.isVisible()).toBe(false);
  });

  it('ends with its shortcut, leaving what finished still new to the brief', () => {
    const { press, panel, ended } = talk();
    press();
    expect(panel.isVisible()).toBe(false);
    expect(ended).toHaveBeenCalledOnce();
    expect(isTalking()).toBe(false);
    expect(readClosedAt()).toBeUndefined();
  });

  it('is what the other shortcuts lead to while it is open', () => {
    saveTalkAccepted();
    const { brief, panel, ended } = talk();
    brief.show();
    expect(panel.isFocused()).toBe(true);
    void brief.lookAtScreen(null);
    expect(getSources).not.toHaveBeenCalled();
    expect(panel.webContents.send).toHaveBeenCalledExactlyOnceWith('brief:shown', { view: 'talk' });
    expect(ended).not.toHaveBeenCalled();
  });

  it('turns from a brief that was being kept open without vanishing', () => {
    saveTalkAccepted();
    const { openPanel } = start();
    const panel = openPanel();
    panel.webContents.ipc.emit('brief:set-pending', {}, true);
    panel.blur();
    shortcuts.register.mock.calls[2][1]();
    // The page tells what it has unfinished before the conversation has begun.
    panel.webContents.ipc.emit('brief:set-pending', {}, false);
    expect(panel.isVisible()).toBe(true);
  });

  it('ends when the system hides it, and does not come back with Frink’s other windows', () => {
    const { brief, panel, ended } = talk();
    const hide = vi.spyOn(panel, 'hide');
    vi.spyOn(panel, 'isVisible').mockReturnValue(false);
    panel.emit('hide');
    expect(ended).toHaveBeenCalledOnce();
    expect(hide).toHaveBeenCalledOnce();

    // A goodbye said to a panel that is already out of sight still ends it.
    const ending = vi.fn();
    setTalk(ending);
    brief.hideTalk();
    expect(ending).toHaveBeenCalledOnce();
  });

  it.each(['suspend', 'lock-screen'])('ends and goes away on %s', (event) => {
    const { panel, ended, power } = talk();
    power.emit(event);
    expect(ended).toHaveBeenCalledOnce();
    expect(panel.isVisible()).toBe(false);
  });

  it('ends when its page dies', () => {
    const { panel, ended } = talk();
    panel.webContents.emit('render-process-gone');
    expect(ended).toHaveBeenCalledOnce();
  });

  it('ends on Linux once the screen is found locked', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    onTestFinished(() => void vi.useRealTimers());
    const { panel, ended, power } = talk('linux');
    vi.advanceTimersByTime(3_000);
    expect(ended).not.toHaveBeenCalled();
    power.getSystemIdleState.mockReturnValue('locked');
    vi.advanceTimersByTime(3_000);
    expect(ended).toHaveBeenCalledOnce();
    expect(panel.isVisible()).toBe(false);
  });

  it('turns the open panel to the brief and back', () => {
    const { brief, openPanel } = start();
    const panel = openPanel();
    panel.webContents.ipc.emit('brief:show', {}, 'talk');
    expect(panel.getBounds().width).toBe(520);
    // An answer refused now would be shown to nobody in the brief.
    expect([brief.isVisible(), brief.isTalkVisible()]).toEqual([false, true]);
    expect(panel.webContents.send).toHaveBeenLastCalledWith('brief:shown', { view: 'talk' });
    panel.webContents.ipc.emit('brief:show', {}, 'brief');
    expect(panel.getBounds().width).toBe(680);
    expect([brief.isVisible(), brief.isTalkVisible()]).toEqual([true, false]);
    expect(panels).toHaveLength(1);
  });
});

describe('the shortcut', () => {
  it.each<[NodeJS.Platform, string]>([
    ['darwin', 'Ctrl+Alt+V'],
    ['win32', 'Ctrl+Alt+Enter'],
    ['linux', 'Ctrl+Alt+Enter'],
  ])('defaults to keys that are free on %s', (platform, talk) => {
    const { brief } = start(platform);
    const [open, look] = ['Ctrl+Alt+Space', 'Ctrl+Alt+Shift+Space'];
    expect(shortcuts.register.mock.calls.map(([accelerator]) => accelerator)).toEqual([
      open,
      look,
      talk,
    ]);
    expect(brief.getShortcut('open')).toEqual({ shortcut: open, taken: false });
    expect(brief.getShortcut('look')).toEqual({ shortcut: look, taken: false });
    expect(brief.getShortcut('talk')).toEqual({ shortcut: talk, taken: false });
  });

  it('is off in a separate copy, such as the QA app, until someone chooses one', () => {
    vi.stubEnv('FRINK_CDP_PORT', '9333');
    const { brief } = start();
    expect(shortcuts.register).not.toHaveBeenCalled();
    expect(brief.getShortcut('open')).toEqual({ shortcut: null, taken: false });
    expect(brief.getShortcut('look')).toEqual({ shortcut: null, taken: false });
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
    expect(brief.saveShortcut('open', 'Ctrl+Shift+B').shortcut).toBe('Ctrl+Shift+B');
    expect(shortcuts.unregister).toHaveBeenCalledWith('Ctrl+Alt+Space');
    expect(shortcuts.setSuspended).toHaveBeenCalledWith(false);
    expect(shortcuts.setSuspended.mock.invocationCallOrder[0]).toBeLessThan(
      shortcuts.register.mock.invocationCallOrder[3],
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
    expect(brief.saveShortcut('open', 'Alt+K')).toEqual({ shortcut: 'Alt+K', taken: true });
    shortcuts.register.mockImplementationOnce(() => {
      throw new TypeError('conversion failure');
    });
    expect(brief.saveShortcut('open', 'Alt+é')).toEqual({ shortcut: 'Alt+é', taken: true });
  });

  it('stays off once turned off', () => {
    const { brief } = start();
    shortcuts.register.mockClear();
    expect(brief.saveShortcut('open', null)).toEqual({ shortcut: null, taken: false });
    expect(shortcuts.register).not.toHaveBeenCalled();
  });

  it('gives the other shortcut a key as soon as the first one lets go of it', () => {
    const { brief } = start();
    shortcuts.register.mockReturnValueOnce(false);
    expect(brief.saveShortcut('talk', 'Ctrl+Alt+Space').taken).toBe(true);
    brief.saveShortcut('open', 'Alt+K');
    expect(brief.getShortcut('talk')).toEqual({ shortcut: 'Ctrl+Alt+Space', taken: false });
  });
});
