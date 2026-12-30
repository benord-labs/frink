import {
  app,
  BrowserWindow,
  Notification,
  type NotificationConstructorOptions,
  screen,
} from 'electron';
import log from 'electron-log';
import type { Notice } from '../../../shared/types/notice';
import { getDatabase } from '../../lib/db';
import { getPreference, setPreference } from '../../lib/db/repos/composer-settings';
import { captureMainMessage } from '../../lib/sentry/init';
import { type CardsHost, createCards } from './cards';

const TOLD_KEY = 'notices.told';
/** How long Frink's own cards stand in before the system is tried again. */
const RETRY_MS = 5 * 60_000;
const HELD = 20;

type NoticeHost = CardsHost & {
  isSupported: () => boolean;
  createNotification: (options: NotificationConstructorOptions) => Notification;
  isPackaged: () => boolean;
};

type Words = NotificationConstructorOptions & { title: string; body: string };

/** Why the system shows nothing, and what the person can do about it. */
function helpFor(platform: NodeJS.Platform, isPackaged: boolean): string {
  if (platform === 'darwin' && !isPackaged)
    return "Your Mac can't show notifications from a Frink that runs from source, so Frink shows them itself.";
  if (platform === 'darwin')
    return "Your Mac is not showing Frink's notifications, so Frink shows them itself. To allow them, open System Settings, Notifications, Frink.";
  const where =
    platform === 'win32'
      ? 'To allow them, open Settings, System, Notifications.'
      : "To allow them, check your desktop's notification settings.";
  return `Your computer is not showing Frink's notifications, so Frink shows them itself. ${where}`;
}

/** Notifications from the system, or in Frink's own card when the system refuses to show them. */
export function createNotices(host: NoticeHost) {
  /** When the system last refused. Forgotten on a restart, so the system is then tried at once. */
  let refusedAt: number | null = null;
  let isReported = false;
  /** Held on to, because a notification nothing refers to can lose its click. */
  let held: Notification[] = [];

  /** Null while the system shows Frink's notifications, as far as Frink can tell. */
  const refusalHelp = (): string | null =>
    refusedAt === null ? null : helpFor(process.platform, host.isPackaged());

  const isTold = () => getPreference<boolean>(getDatabase(), TOLD_KEY) ?? false;
  const cards = createCards(host, {
    read: () => (isTold() ? undefined : (refusalHelp() ?? undefined)),
    /** After this it is said only in the settings. */
    told: () => {
      if (!isTold()) setPreference(getDatabase(), TOLD_KEY, true);
    },
  });

  /** `sound` is what Frink's own card plays: false when the caller has already played one. */
  function notify(
    words: Words,
    onClick: () => void,
    { sound = 'turnComplete' }: Partial<Pick<Notice, 'sound'>> = {},
  ): void {
    const { title, body } = words;
    const showCard = () => cards.add({ title, body, sound }, onClick);
    const refuse = (reason: string) => {
      log.warn('[Notice] The system did not show a notification:', reason);
      // Once a session, since someone who said no is refused again and again.
      if (!isReported) captureMainMessage('system refused a notification', 'warning', { reason });
      isReported = true;
      refusedAt = Date.now();
      showCard();
    };

    if (refusedAt !== null && Date.now() - refusedAt < RETRY_MS) return showCard();
    if (!host.isSupported()) return refuse('this system has no notifications');
    const notification = host.createNotification(words);
    held = [...held, notification].slice(-HELD);
    notification.on('click', () => onClick());
    notification.on('show', () => {
      refusedAt = null;
    });
    // A Mac that refuses permission emits this too (UNErrorCodeNotificationsNotAllowed), not `show`.
    // Linux can emit it inside `show()`.
    notification.once('failed', (_event, reason) => refuse(reason));
    notification.show();
  }

  return { notify, refusalHelp };
}

export const { notify, refusalHelp } = createNotices({
  isSupported: () => Notification.isSupported(),
  createNotification: (options) => new Notification(options),
  isPackaged: () => app.isPackaged,
  createWindow: (options) => new BrowserWindow(options),
  screen: () => screen,
  app: () => app,
  windows: () => BrowserWindow.getAllWindows(),
});
