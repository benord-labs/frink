import type { Session } from 'electron';
import { toOrigin } from '../../../../shared/lib/browser/origin';

/** Sites whose service worker ran since Frink started, by browser profile: it may answer from pages
 * any script of the site can change. Asked of the browser, because such a page can hide its worker. */
const sitesOf = new WeakMap<Session, Set<string>>();

export function watchOfflineCopies(profile: Session): void {
  if (sitesOf.has(profile)) return;
  const sites = new Set<string>();
  sitesOf.set(profile, sites);
  const note = () => {
    for (const { scope } of Object.values(profile.serviceWorkers.getAllRunning())) {
      const origin = toOrigin(scope);
      if (origin) sites.add(origin);
    }
  };
  note();
  profile.serviceWorkers.on('running-status-changed', note);
}

/** Whether what a page of this site shows may come from a stored copy. */
export const mayBeOfflineCopy = (profile: Session, origin: string): boolean =>
  sitesOf.get(profile)?.has(origin) ?? false;
