import type { EventEmitter } from 'node:events';
import type { WebContents } from 'electron';
import { toOrigin } from '../../../shared/lib/browser/origin';

type AppContents = Pick<WebContents, 'loadURL'> & { on: EventEmitter['on'] };

type AppNavigationReports = {
  /** A web link that leads off the app; the user may open it in their browser. */
  link: (url: string) => void;
  /** The app's very first load was sent elsewhere, so its page has nothing to show. */
  nothingToShow: (url: string) => void;
};

/** Keeps an app's page on its own origin. Returns what a new-tab link does: an app has one page, so
 * its own links load in place. Other schemes stay with the guest policy. */
export function installAppNavigation(
  wc: AppContents,
  origin: string,
  report: AppNavigationReports,
): (url: string) => void {
  let isBlank = true;
  wc.on('did-navigate', () => {
    isBlank = false;
  });
  const leavesApp = (url: string): boolean => {
    const target = toOrigin(url);
    return target !== null && target !== origin;
  };
  const guard = (event: Electron.Event<{ url: string; isMainFrame: boolean }>): void => {
    if (!event.isMainFrame || !leavesApp(event.url)) return;
    event.preventDefault();
    if (isBlank) report.nothingToShow(event.url);
    report.link(event.url);
  };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', guard);
  return (url) => {
    if (leavesApp(url)) report.link(url);
    else wc.loadURL(url).catch(() => undefined);
  };
}
