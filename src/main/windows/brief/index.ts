import {
  app,
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  nativeImage,
  screen,
  shell,
  systemPreferences,
} from 'electron';
import { BRIEF_PANEL_CHANNELS } from '../../../shared/types/brief';
import { type AttachPanel, createBriefPanel, type PanelHost } from './panel';
import { createBriefShortcuts, type ShortcutHost } from './shortcut';

const SCREEN_SETTINGS =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';

type BriefHost = PanelHost & ShortcutHost & { openExternal: (url: string) => Promise<void> };

/** The brief's panel and the shortcuts that open it. */
export function createBrief(host: BriefHost) {
  const panel = createBriefPanel(host);
  const shortcuts = createBriefShortcuts(host, {
    open: panel.toggle,
    look: () => void panel.lookAtScreen(null),
  });
  return {
    show: panel.show,
    isVisible: panel.isVisible,
    lookAtScreen: panel.lookAtScreen,
    /** The macOS page where Frink is allowed to see the screen. */
    openScreenSettings: () => host.openExternal(SCREEN_SETTINGS),
    getShortcut: shortcuts.get,
    saveShortcut: shortcuts.save,
    /** Readies the brief alongside each main window; `attach` joins a panel to its tRPC handler. */
    start(mainWindow: BrowserWindow, attach: AttachPanel): void {
      panel.setAttach(attach);
      shortcuts.start();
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
});
