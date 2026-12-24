import type { BrowserWindow, BrowserWindowConstructorOptions, Screen } from 'electron';
import {
  BRIEF_CHANGED,
  BRIEF_HIDDEN,
  BRIEF_PANEL_CHANNELS,
  BRIEF_SHOWN,
} from '../../../shared/types/brief';
import { dropPictures, isLooking, showPicture, showProblem } from '../../lib/brief/look/pictures';
import { saveClosedAt } from '../../lib/brief/store';
import { loadRendererPage, RENDERER_WEB_PREFERENCES } from '../renderer-window';
import { revealWhenReady } from '../reveal';
import { getPersistedZoomFactor } from '../window-settings';
import { briefBounds } from './bounds';
import { type CaptureHost, captureScreen } from './capture';

const FIRST_HEIGHT = 240;
/** Long enough for a hidden panel to have left the screen. */
const GONE_MS = 200;

export type AttachPanel = (panel: BrowserWindow) => void;

type PanelScreen = Pick<
  Screen,
  'getCursorScreenPoint' | 'getDisplayNearestPoint' | 'getDisplayMatching' | 'getPrimaryDisplay'
>;
/** The Electron side the panel drives; tests pass a fake. */
export type PanelHost = Omit<CaptureHost, 'screen'> & {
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

/** The one floating panel, built on first use. */
export function createBriefPanel(host: PanelHost) {
  const { createWindow, screen } = host;
  let panel: BrowserWindow | null = null;
  let capturing = false;
  let attachPanel: AttachPanel = () => undefined;
  const destroy = () => panel?.destroy();

  /** Hides the panel; what finishes from now on is new the next time it opens. A picture nobody
   * sent goes with it. */
  function hide(window: BrowserWindow): void {
    if (capturing || !window.isVisible()) return;
    window.hide();
    window.webContents.send(BRIEF_HIDDEN);
    saveClosedAt(Date.now());
    if (dropPictures()) window.webContents.send(BRIEF_CHANGED, {});
  }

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
      if (pending && !next && !isLooking() && !window.isFocused()) hide(window);
      pending = next;
    });
    ipc.on(BRIEF_PANEL_CHANNELS.hide, () => hide(window));
    ipc.on(BRIEF_PANEL_CHANNELS.resize, (_event, height: number) => {
      const { workArea } = screen().getDisplayMatching(window.getBounds());
      window.setBounds(briefBounds(workArea, height * window.webContents.getZoomFactor()));
    });
    window.on('blur', () => {
      // A picture stays through a system prompt, or a look back at what it shows.
      if (!pending && !isLooking()) hide(window);
    });
    window.on('closed', () => {
      panel = null;
      dropPictures();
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

  /** Opens the panel with a picture of the display under the cursor, taken without the panel in it.
   * `picked` is the chat tab the person had chosen, if any. */
  async function lookAtScreen(picked: string | null): Promise<void> {
    if (capturing) return;
    capturing = true;
    const open = panel?.isVisible() ? panel : null;
    try {
      if (open) {
        open.hide();
        open.webContents.send(BRIEF_HIDDEN);
        await new Promise((resolve) => setTimeout(resolve, GONE_MS));
      }
      const { image, problem } = await captureScreen(host);
      if (image) showPicture(image, picked);
      else showProblem(problem);
    } finally {
      capturing = false;
    }
    if (!open || open !== panel) return show();
    // Shown as it was left: the person never closed it.
    open.show();
    open.webContents.send(BRIEF_CHANGED, {});
  }

  return {
    show,
    destroy,
    lookAtScreen,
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
