import {
  app,
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  nativeImage,
  type PowerMonitor,
  powerMonitor,
  screen,
  shell,
  systemPreferences,
} from 'electron';
import { BRIEF_PANEL_CHANNELS } from '../../../shared/types/brief';
import { isTalking } from '../../lib/brief/talk/current';
import { type AttachPanel, createBriefPanel, type PanelHost } from './panel';
import { createBriefShortcuts, type ShortcutHost } from './shortcut';

const SCREEN_SETTINGS =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';

const LOCK_LOOK_MS = 3_000;

type BriefHost = PanelHost &
  ShortcutHost & {
    openExternal: (url: string) => Promise<void>;
    power: () => Pick<PowerMonitor, 'on' | 'getSystemIdleState'>;
  };

/** Runs `listener` when the screen locks or the computer goes to sleep. */
function onAway(power: ReturnType<BriefHost['power']>, listener: () => void): void {
  power.on('suspend', listener);
  if (process.platform !== 'linux') return void power.on('lock-screen', listener);
  // Electron never reports a lock on Linux, so it is looked for while it matters.
  setInterval(() => {
    if (isTalking() && power.getSystemIdleState(60) === 'locked') listener();
  }, LOCK_LOOK_MS);
}

/** The brief's panel and the shortcuts that open it. */
export function createBrief(host: BriefHost) {
  const panel = createBriefPanel(host);
  const shortcuts = createBriefShortcuts(host, {
    open: panel.toggle,
    look: () => void panel.lookAtScreen(null),
    talk: panel.toggleTalk,
  });
  let isWatching = false;
  return {
    show: panel.show,
    /** The person can see the brief itself, not Talk in its place. */
    isVisible: () => panel.isShowing('brief'),
    isTalkVisible: () => panel.isShowing('talk'),
    hideTalk: panel.hideTalk,
    lookAtScreen: panel.lookAtScreen,
    /** The macOS page where Frink is allowed to see the screen. */
    openScreenSettings: () => host.openExternal(SCREEN_SETTINGS),
    getShortcut: shortcuts.get,
    saveShortcut: shortcuts.save,
    /** Readies the brief alongside each main window; `attach` joins a panel to its tRPC handler. */
    start(mainWindow: BrowserWindow, attach: AttachPanel): void {
      panel.setAttach(attach);
      shortcuts.start();
      // Nobody means to leave the microphone on at an empty desk.
      if (!isWatching) onAway(host.power(), panel.hideTalk);
      isWatching = true;
      mainWindow.on('closed', () => {
        // Off macOS a hidden panel would keep Frink running with nothing left to open it.
        if (process.platform !== 'darwin') panel.destroy();
      });
    },
  };
}

export const {
  start: startBrief,
  show: showBrief,
  isVisible: isBriefVisible,
  isTalkVisible,
  hideTalk,
  lookAtScreen,
  openScreenSettings,
  getShortcut: getBriefShortcut,
  saveShortcut: saveBriefShortcut,
} = createBrief({
  createWindow: (options) => new BrowserWindow(options),
  screen: () => screen,
  capturer: () => desktopCapturer,
  permissions: () => systemPreferences,
  images: () => nativeImage,
  openExternal: (url) => shell.openExternal(url),
  shortcuts: () => globalShortcut,
  onRecording: (listener) =>
    ipcMain.on(BRIEF_PANEL_CHANNELS.recordShortcut, (_event, recording: boolean) =>
      listener(recording),
    ),
  onQuit: (listener) => app.once('will-quit', listener),
  power: () => powerMonitor,
});
