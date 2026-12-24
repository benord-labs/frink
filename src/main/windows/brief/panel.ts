import type { BrowserWindow, BrowserWindowConstructorOptions, Screen } from 'electron';
import {
  BRIEF_CHANGED,
  BRIEF_HIDDEN,
  BRIEF_PANEL_CHANNELS,
  BRIEF_SHOWN,
  type BriefShown,
  type BriefView,
} from '../../../shared/types/brief';
import { dropPictures, isLooking, showPicture, showProblem } from '../../lib/brief/look/pictures';
import { readTalkAccepted, saveClosedAt } from '../../lib/brief/store';
import { endTalk, isTalking } from '../../lib/brief/talk/current';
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

/** `focus` false leaves the keyboard with whatever app the person is in. */
type Showing = { view: BriefView; focus: boolean };

function reveal(window: BrowserWindow, screen: PanelScreen, { view, focus }: Showing): void {
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  window.setBounds(briefBounds(workArea, window.getBounds().height, view));
  // The main window's zoom may have changed since, and Chromium keeps one per page address.
  window.webContents.setZoomFactor(getPersistedZoomFactor());
  if (focus) window.show();
  else window.showInactive();
  const shown: BriefShown = { view };
  window.webContents.send(BRIEF_SHOWN, shown);
}

/** The one floating panel, built on first use. */
export function createBriefPanel(host: PanelHost) {
  const { createWindow, screen } = host;
  let panel: BrowserWindow | null = null;
  let view: BriefView = 'brief';
  let capturing = false;
  /** Something is unfinished, so clicking away leaves the panel open. */
  let pending = false;
  let attachPanel: AttachPanel = () => undefined;
  const destroy = () => panel?.destroy();
  /** Talk stays while the person works elsewhere; a picture stays through a system prompt, or a look
   * back at what it shows. */
  const isKept = () => isTalking() || isLooking();

  /** Hides the panel, and ends Talk. What finishes from now on is new the next time the brief opens.
   * A picture nobody sent goes with it. */
  function hide(window: BrowserWindow): void {
    // First, since a panel the system has already hidden may still be listening.
    endTalk();
    if (capturing || !window.isVisible()) return;
    window.hide();
    window.webContents.send(BRIEF_HIDDEN);
    // Talk does not list what finished, so closing it leaves all of that unseen.
    if (view === 'brief') saveClosedAt(Date.now());
    if (dropPictures()) window.webContents.send(BRIEF_CHANGED, {});
  }

  function create(showing: Showing): BrowserWindow {
    const window = createWindow({
      ...briefBounds(screen().getPrimaryDisplay().workArea, FIRST_HEIGHT, showing.view),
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

    const { ipc } = window.webContents;
    ipc.on(BRIEF_PANEL_CHANNELS.setPending, (_event, next: boolean) => {
      // What held the panel open is over; if the person has already moved on, so does the panel.
      if (pending && !next && !isKept() && !window.isFocused()) hide(window);
      pending = next;
    });
    ipc.on(BRIEF_PANEL_CHANNELS.show, (_event, next: BriefView) =>
      show({ view: next, focus: true }),
    );
    ipc.on(BRIEF_PANEL_CHANNELS.hide, () => hide(window));
    ipc.on(BRIEF_PANEL_CHANNELS.resize, (_event, height: number) => {
      const { workArea } = screen().getDisplayMatching(window.getBounds());
      window.setBounds(briefBounds(workArea, height * window.webContents.getZoomFactor(), view));
    });
    window.on('blur', () => {
      if (!pending && !isKept()) hide(window);
    });
    window.on('hide', () => {
      if (!isTalking()) return;
      // The system hid it, as ⌘H does. Kept hidden, or it would come back with Frink's other windows.
      endTalk();
      window.hide();
    });
    window.on('closed', () => {
      panel = null;
      pending = false;
      endTalk();
      dropPictures();
    });
    // The next press starts a fresh one.
    window.webContents.on('render-process-gone', destroy);

    attachPanel(window);
    revealWhenReady(window, () => reveal(window, screen(), showing));
    // Its own window id keeps the main window's per-window storage out of reach.
    const address = new URLSearchParams({ windowId: 'brief' });
    // In the address, so the first thing drawn is never the other view.
    if (showing.view === 'talk') address.set('view', 'talk');
    loadRendererPage(window, 'brief', address);
    return window;
  }

  /** Opens the panel on the display with the cursor, or focuses it when it is already open. An open
   * conversation is never replaced: the brief's own ways in lead to it instead. */
  function show(asked: Showing): void {
    const showing = isTalking() ? { ...asked, view: 'talk' as const } : asked;
    const isSame = view === showing.view;
    view = showing.view;
    // What the other view left unfinished does not hold this one open.
    if (!isSame) pending = false;
    if (!panel) panel = create(showing);
    else if (panel.isVisible() && isSame) panel.focus();
    else reveal(panel, screen(), showing);
  }
  const showBrief = () => show({ view: 'brief', focus: true });

  /** Opens the panel with a picture of the display under the cursor, taken without the panel in it.
   * `picked` is the chat tab the person had chosen, if any. */
  async function lookAtScreen(picked: string | null): Promise<void> {
    if (capturing) return;
    // The microphone is on and the words so far are on screen; a picture would hide both.
    if (isTalking()) return showBrief();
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
    if (!open || open !== panel) return showBrief();
    // Shown as it was left: the person never closed it.
    open.show();
    open.webContents.send(BRIEF_CHANGED, {});
  }

  return {
    show: showBrief,
    destroy,
    lookAtScreen,
    toggle(): void {
      if (panel?.isFocused()) hide(panel);
      else showBrief();
    },
    /** Starts Talk without taking the keyboard, unless it has something to be read and agreed to. */
    toggleTalk(): void {
      if (view === 'talk' && panel?.isVisible()) hide(panel);
      else show({ view: 'talk', focus: !readTalkAccepted() });
    },
    /** Ends Talk and puts the panel away. */
    hideTalk(): void {
      if (view === 'talk' && panel) hide(panel);
    },
    isShowing: (asked: BriefView): boolean => view === asked && (panel?.isVisible() ?? false),
    /** How each new panel joins the tRPC handler the main window already uses. */
    setAttach(attach: AttachPanel): void {
      attachPanel = attach;
    },
  };
}
