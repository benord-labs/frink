import type { BrowserWindow, BrowserWindowConstructorOptions, Screen } from 'electron';
import { BRIEF_PANEL_CHANNELS, BRIEF_SHOWN } from '../../../shared/types/brief';
import { saveClosedAt } from '../../lib/brief/store';
import { loadRendererPage, RENDERER_WEB_PREFERENCES } from '../renderer-window';
import { revealWhenReady } from '../reveal';
import { getPersistedZoomFactor } from '../window-settings';
import { briefBounds } from './bounds';

const FIRST_HEIGHT = 240;

export type AttachPanel = (panel: BrowserWindow) => void;

type PanelScreen = Pick<
  Screen,
  'getCursorScreenPoint' | 'getDisplayNearestPoint' | 'getDisplayMatching' | 'getPrimaryDisplay'
>;
/** The Electron side the panel drives; tests pass a fake. */
export type PanelHost = {
  createWindow: (options: BrowserWindowConstructorOptions) => BrowserWindow;
  screen: () => PanelScreen;
};

function reveal(window: BrowserWindow, screen: PanelScreen): void {
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  window.setBounds(briefBounds(workArea, window.getBounds().height));
  // The main window's zoom may have changed since, and Chromium keeps one per page address.
  window.webContents.setZoomFactor(getPersistedZoomFactor());
  window.show();
  window.webContents.send(BRIEF_SHOWN);
}

/** Hides the panel; what finishes from now on is new the next time it opens. */
function hide(window: BrowserWindow): void {
  if (!window.isVisible()) return;
  window.hide();
  saveClosedAt(Date.now());
}

/** The one floating panel, built on first use. */
export function createBriefPanel({ createWindow, screen }: PanelHost) {
  let panel: BrowserWindow | null = null;
  let attachPanel: AttachPanel = () => undefined;
  const destroy = () => panel?.destroy();

  function create(): BrowserWindow {
    const window = createWindow({
      ...briefBounds(screen().getPrimaryDisplay().workArea, FIRST_HEIGHT),
      // A macOS panel opens over full-screen apps and on every space without activating Frink.
      ...(process.platform === 'darwin' && { type: 'panel' }),
      title: 'What needs me?',
      show: false,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      webPreferences: RENDERER_WEB_PREFERENCES,
    });
    if (process.platform === 'linux') window.setVisibleOnAllWorkspaces(true);

    let pending = false;
    const { ipc } = window.webContents;
    ipc.on(BRIEF_PANEL_CHANNELS.setPending, (_event, next: boolean) => {
      // What held the panel open is over; if the person has already moved on, so does the panel.
      if (pending && !next && !window.isFocused()) hide(window);
      pending = next;
    });
    ipc.on(BRIEF_PANEL_CHANNELS.hide, () => hide(window));
    ipc.on(BRIEF_PANEL_CHANNELS.resize, (_event, height: number) => {
      const { workArea } = screen().getDisplayMatching(window.getBounds());
      window.setBounds(briefBounds(workArea, height * window.webContents.getZoomFactor()));
    });
    window.on('blur', () => {
      if (!pending) hide(window);
    });
    window.on('closed', () => {
      panel = null;
    });
    // The next press starts a fresh one.
    window.webContents.on('render-process-gone', destroy);

    attachPanel(window);
    revealWhenReady(window, () => reveal(window, screen()));
    // Its own window id keeps the main window's per-window storage out of reach.
    loadRendererPage(window, 'brief', new URLSearchParams({ windowId: 'brief' }));
    return window;
  }

  /** Opens the panel on the display with the cursor, or focuses it when it is already open. */
  function show(): void {
    if (!panel) panel = create();
    else if (panel.isVisible()) panel.focus();
    else reveal(panel, screen());
  }

  return {
    show,
    destroy,
    toggle(): void {
      if (panel?.isFocused()) hide(panel);
      else show();
    },
    isVisible: (): boolean => panel?.isVisible() ?? false,
    /** How each new panel joins the tRPC handler the main window already uses. */
    setAttach(attach: AttachPanel): void {
      attachPanel = attach;
    },
  };
}
