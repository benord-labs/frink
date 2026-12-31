import { createHash } from 'node:crypto';
import type { Cookie, Session, WebContents } from 'electron';
import log from 'electron-log';

/** Every chat's browser shares this one profile, kept on disk, so a site signed in to once stays
 * signed in across chats, projects and restarts. */
export const BROWSER_PARTITION = 'persist:frink-browser';

/** A profile that is signed in nowhere and forgets everything when Frink closes. For work on words
 * that strangers may have written, which then has no account of the owner's to look into. */
export const SIGNED_OUT_PARTITION = 'frink-signed-out';

/**
 * Storage for an installed app's page, kept across restarts. The origin is part of the name: an app
 * that later claims the same id from another address must not inherit the first one's sign-in.
 */
export function appPartition(id: string, origin: string): string {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new Error(`Unexpected app id: ${id}`);
  const site = createHash('sha256').update(origin).digest('hex').slice(0, 12);
  return `persist:frink-app-${id}-${site}`;
}

/** Chrome's own user agent, from the one Electron makes by adding its name and the app's to it. */
export function chromeUserAgent(electronUserAgent: string): string {
  return electronUserAgent.replace(
    /(like Gecko\)).* Chrome\/(\d+).* Safari\//,
    '$1 Chrome/$2.0.0.0 Safari/',
  );
}

/** Some sites turn away a browser they do not know. The session's user agent reaches only the pages
 * made after it is set, so this page needs its own. */
export function browseAsChrome(page: Pick<WebContents, 'session' | 'setUserAgent'>): void {
  const userAgent = chromeUserAgent(page.session.getUserAgent());
  page.session.setUserAgent(userAgent);
  page.setUserAgent(userAgent);
}

export const KEEP_SIGNED_IN_S = 30 * 24 * 60 * 60;

function withExpiry(cookie: Cookie, expirationDate: number): Electron.CookiesSetDetails {
  const { name, value, path = '/', secure, httpOnly, sameSite, hostOnly, domain = '' } = cookie;
  const host = domain.replace(/^\./, '');
  const details: Electron.CookiesSetDetails = {
    url: `${secure ? 'https' : 'http'}://${host}${path}`,
    name,
    value,
    path,
    secure,
    httpOnly,
    sameSite,
    expirationDate,
  };
  // Naming the domain would widen a cookie meant for one host to its subdomains.
  if (!hostOnly) details.domain = domain;
  return details;
}

/** Chromium drops cookies that have no expiry when the app quits, and many sites keep a sign-in in
 * one. Giving them an expiry as Frink quits keeps the user signed in. */
export async function keepSignedIn(profile: Pick<Session, 'cookies'>): Promise<void> {
  const cookies = await profile.cookies.get({ session: true });
  const expirationDate = Date.now() / 1000 + KEEP_SIGNED_IN_S;
  const kept = await Promise.allSettled(
    cookies.map((cookie) => profile.cookies.set(withExpiry(cookie, expirationDate))),
  );
  const failed = kept.filter((result) => result.status === 'rejected').length;
  if (failed > 0) log.warn(`[browser] ${failed} of ${kept.length} session cookies not kept`);
  await profile.cookies.flushStore();
}
