import type { Where } from './seen';

/** Apps by their identifier, and sites with everything under them. */
export type Blocked = { apps: string[]; sites: string[] };

/** The bare name of a site, from an address or a name in any form; null when it is neither. Without
 * "www.", as a rule for that means the whole site. */
export function siteName(text: string): string | null {
  const address = text.includes('://') ? text : `https://${text}`;
  const name = URL.parse(address)
    ?.hostname.replace(/\.+$/, '')
    .replace(/^\*\./, '')
    .replace(/^www\.(?=.+\.)/, '');
  return name || null;
}

const isUnder = (site: string, blocked: string): boolean =>
  site === blocked || site.endsWith(`.${blocked}`);

export function isBlocked({ app, site }: Where, { apps, sites }: Blocked): boolean {
  const name = site ? siteName(site) : null;
  return apps.includes(app) || (name !== null && sites.some((each) => isUnder(name, each)));
}

/** Whether a window may be read. Not knowing whether it is private, or which site, is a no. */
export function mayRead(where: Where, blocked: Blocked): boolean {
  const isKnown =
    where.site === null || (where.site !== undefined && siteName(where.site) !== null);
  return where.isPrivate === false && isKnown && !isBlocked(where, blocked);
}
