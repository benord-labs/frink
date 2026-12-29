import { isAppAddress } from '@frink/shared/lib/mobile-app-link';

type Load = { url: string; navigationType: string; isTopFrame: boolean };

/** What to do with a load the web view is about to start: let it go on, ask to open it outside, or
 * stop it because it would send a form a second time. */
export function whereTo({ url, navigationType, isTopFrame }: Load, origin: string) {
  if (navigationType === 'formresubmit') return 'again';
  const inside = url === origin || url.startsWith(`${origin}/`) || /^(about|blob|data):/.test(url);
  return inside || !isTopFrame ? 'here' : 'outside';
}

/** Where the phone serves a page that the app linked to by its own full address; null for another
 * site's page. */
export function servedAt(url: string, app: string, origin: string): string | null {
  if (!URL.canParse(url) || !isAppAddress(new URL(url), app)) return null;
  const { pathname, search, hash } = new URL(url);
  return origin + pathname + search + hash;
}
