import { randomUUID } from 'node:crypto';
import type {
  BrowserWindow,
  BrowserWindowConstructorOptions,
  Point,
  Rectangle,
  Screen,
} from 'electron';
import log from 'electron-log';
import {
  NOTICE_MESSAGE,
  NOTICES,
  type Notice,
  type NoticeMessage,
} from '../../../shared/types/notice';
import { loadRendererPage, RENDERER_WEB_PREFERENCES } from '../renderer-window';
import { windowManager } from '../window-manager';
import { getPersistedZoomFactor } from '../window-settings';
import { type HiddenHost, stayHidden } from './stay-hidden';

const MOST = 3;
const WIDTH = 360;
const FIRST_HEIGHT = 96;
/** How far the cards sit from the corner of the screen. */
const GAP = 12;
const STAY_MS = 12_000;
/** How long a card waits for its page to draw it. */
const LOAD_MS = 60_000;
const LOOK_MS = 500;

/** The Electron side the cards drive; tests pass a fake. */
export type CardsHost = HiddenHost & {
  createWindow: (options: BrowserWindowConstructorOptions) => BrowserWindow;
  screen: () => Pick<
    Screen,
    'getCursorScreenPoint' | 'getDisplayNearestPoint' | 'getDisplayMatching'
  >;
};

/** Why Frink shows these itself, for as long as nobody has been told. */
type Help = { read: () => string | undefined; told: () => void };

type Card = { notice: Notice; onClick: () => void; goesAt: number };

function boundsIn(display: Rectangle, contentHeight: number, zoom: number): Rectangle {
  const width = Math.min(Math.round(WIDTH * zoom), display.width - 2 * GAP);
  return {
    width,
    height: Math.min(Math.ceil(contentHeight * zoom), display.height - 2 * GAP),
    x: display.x + display.width - GAP - width,
    y: display.y + GAP,
  };
}

const isInside = ({ x, y }: Point, area: Rectangle): boolean =>
  x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height;

/** Frink's own notification cards, in one small window that lives only while there is a card. */
export function createCards(host: CardsHost, { read, told }: Help) {
  const { createWindow, screen } = host;
  let window: BrowserWindow | null = null;
  let cards: Card[] = [];
  /** On the newest card, so cards that come after it do not push it out. */
  let help: string | undefined;

  /** A card's time runs from when it can be seen. */
  const goesAt = () => Date.now() + (window?.isVisible() ? STAY_MS : LOAD_MS);
  const restartTime = () => {
    cards = cards.map((card) => ({ ...card, goesAt: goesAt() }));
  };

  /** Lets go of the window first, so a card that comes meanwhile gets a new one. */
  function close(): void {
    const closing = window;
    window = null;
    cards = [];
    closing?.destroy();
  }

  /** Shows `next`. The window goes with its last card. */
  function keep(next: Card[]): void {
    cards = next;
    if (cards.length === 0) return close();
    window?.webContents.send(
      NOTICES,
      cards.map(({ notice }, index) => (index === 0 ? { ...notice, help } : notice)),
    );
  }

  /** The time is kept here because a page in a window without focus may not hear of the mouse. */
  function look(shown: BrowserWindow): void {
    if (shown.isVisible() && isInside(screen().getCursorScreenPoint(), shown.getBounds())) {
      if (help) told();
      return restartTime();
    }
    const left = cards.filter((card) => card.goesAt > Date.now());
    if (left.length < cards.length) keep(left);
  }

  function resize(shown: BrowserWindow, height: number): void {
    const { workArea } = screen().getDisplayMatching(shown.getBounds());
    shown.setBounds(boundsIn(workArea, height, shown.webContents.getZoomFactor()));
    if (shown.isVisible()) return;
    stayHidden(host);
    // Never `show` or `focus`: the person is typing somewhere else.
    shown.showInactive();
    restartTime();
  }

  function hear(shown: BrowserWindow, message: NoticeMessage): void {
    if (message.kind === 'size') return resize(shown, message.height);
    if (message.kind === 'ready') {
      shown.webContents.setZoomFactor(getPersistedZoomFactor());
      return keep(cards);
    }
    const card = cards.find(({ notice }) => notice.id === message.id);
    if (!card) return;
    if (help) told();
    if (card === cards[0]) help = undefined;
    keep(cards.filter((other) => other !== card));
    if (message.kind === 'open') card.onClick();
  }

  function create(): BrowserWindow {
    const { workArea } = screen().getDisplayNearestPoint(screen().getCursorScreenPoint());
    const created = createWindow({
      ...boundsIn(workArea, FIRST_HEIGHT, getPersistedZoomFactor()),
      // A macOS panel shows over full-screen apps and on every space without activating Frink.
      ...(process.platform === 'darwin' && { type: 'panel' }),
      title: 'Frink',
      show: false,
      focusable: false,
      // The first click counts, although Frink is not the active app.
      acceptFirstMouse: true,
      frame: false,
      transparent: true,
      hasShadow: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      webPreferences: RENDERER_WEB_PREFERENCES,
    });
    if (process.platform === 'linux') created.setVisibleOnAllWorkspaces(true);
    // The page is shared with the brief and carries its title.
    created.on('page-title-updated', (event) => event.preventDefault());
    created.webContents.ipc.on(NOTICE_MESSAGE, (_event, message: NoticeMessage) =>
      hear(created, message),
    );
    const looking = setInterval(() => look(created), LOOK_MS);
    // Elsewhere Frink quits with its last window, which a card would hold up.
    if (process.platform !== 'darwin') windowManager.events.on('window-all-closed', close);
    created.on('closed', () => {
      clearInterval(looking);
      windowManager.events.off('window-all-closed', close);
      // Closed by the system, as on quitting; `close` has already let go of any other.
      if (window !== created) return;
      window = null;
      cards = [];
    });
    created.webContents.on('render-process-gone', (_event, { reason }) => {
      log.warn('[Notice] The page that shows notifications stopped:', reason);
      close();
    });
    loadRendererPage(created, 'brief', new URLSearchParams({ windowId: 'notice', view: 'notice' }));
    return created;
  }

  return {
    add(words: Omit<Notice, 'id' | 'help'>, onClick: () => void): void {
      if (!window) help = read();
      window ??= create();
      const card: Card = { notice: { ...words, id: randomUUID() }, onClick, goesAt: goesAt() };
      keep([card, ...cards].slice(0, MOST));
    },
  };
}
