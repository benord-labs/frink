import { useAtom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { useEffect } from 'react';
import { toOrigin } from '../../../shared/lib/browser/origin';

const MAX_RECENT_URLS = 5;
const NONE: string[] = [];

/** Per chat folder, so one project's addresses are never offered in another's browser. */
const recentBrowserUrlsAtom = atomWithStorage<Record<string, string[]>>(
  'browser-recent-urls-by-folder',
  {},
);

/** Newest first, without duplicates, at most five. */
function withRecentUrl(recent: readonly string[], url: string): string[] {
  return [url, ...recent.filter((entry) => entry !== url)].slice(0, MAX_RECENT_URLS);
}

/** A web page's address without its query or fragment, which can hold tokens; null otherwise. */
function rememberable(url: string | null): string | null {
  if (!url || !toOrigin(url)) return null;
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname}`;
}

/** The last web pages the user ended up on in this folder's chats, remembering `loadedUrl` once
 * it has loaded. */
export function useRecentBrowserUrls(folder: string | null, loadedUrl: string | null): string[] {
  const key = folder ?? '';
  const [byFolder, setByFolder] = useAtom(recentBrowserUrlsAtom);
  useEffect(() => {
    const url = rememberable(loadedUrl);
    if (!url) return;
    setByFolder((previous) => {
      const recent = previous[key] ?? [];
      return recent[0] === url ? previous : { ...previous, [key]: withRecentUrl(recent, url) };
    });
  }, [key, loadedUrl, setByFolder]);
  return byFolder[key] ?? NONE;
}
