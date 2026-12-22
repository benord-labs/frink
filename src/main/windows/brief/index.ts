import { app, BrowserWindow, globalShortcut, ipcMain, screen } from 'electron';
import { BRIEF_PANEL_CHANNELS } from '../../../shared/types/brief';
import { type AttachPanel, createBriefPanel, type PanelHost } from './panel';
import { createBriefShortcut, type ShortcutHost } from './shortcut';

/** The brief's panel and the shortcut that opens it. */
export function createBrief(host: PanelHost & ShortcutHost) {
  const panel = createBriefPanel(host);
  const shortcut = createBriefShortcut(host, panel.toggle);
  return {
    show: panel.show,
    isVisible: panel.isVisible,
    getShortcut: shortcut.get,
    saveShortcut: shortcut.save,
    /** Readies the brief alongside each main window; `attach` joins a panel to its tRPC handler. */
    start(mainWindow: BrowserWindow, attach: AttachPanel): void {
      panel.setAttach(attach);
      shortcut.start();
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
  getShortcut: getBriefShortcut,
  saveShortcut: saveBriefShortcut,
} = createBrief({
  createWindow: (options) => new BrowserWindow(options),
  screen: () => screen,
  shortcuts: () => globalShortcut,
  onRecording: (listener) =>
    ipcMain.on(BRIEF_PANEL_CHANNELS.recordShortcut, (_event, recording: boolean) =>
      listener(recording),
    ),
  onQuit: (listener) => app.once('will-quit', listener),
});
