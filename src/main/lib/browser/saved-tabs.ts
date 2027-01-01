import type { NavigationEntry, WebContents } from 'electron';
import type { getDatabase } from '../db';
import { deletePreference, getPreference, setPreference } from '../db/repos/composer-settings';
import { scrubAll } from './logins/scrub';

/** How far back a tab can go after a restart. */
const HISTORY_KEPT = 10;
/** A restored address that never answers must not hold up whoever woke the page. */
const RESTORE_WAIT_MS = 5_000;

export type TabHistory = { entries: NavigationEntry[]; index: number };

export type SavedTab = TabHistory & { id: string; ownerSubChatId: string | null };

/** A chat's open tabs, kept so they come back after Frink restarts. */
export type SavedTabs = { tabs: SavedTab[]; activePageId: string | null };

export type SavedTabsStore = {
  read: (chatId: string) => SavedTabs | null;
  /** null forgets the chat's tabs. */
  write: (chatId: string, saved: SavedTabs | null) => void;
};

/** The page's history now, or `fallback` once its contents are gone. */
export function readHistory(wc: WebContents, fallback: TabHistory): TabHistory {
  try {
    const history = wc.navigationHistory;
    return { entries: history.getAllEntries(), index: history.getActiveIndex() };
  } catch {
    return fallback;
  }
}

/** Loads the page's current address again, with its way back. With `blank`, an empty page stands in
 * for that address, which is not loaded, until the next navigation. */
export async function restoreHistory(
  wc: WebContents,
  { entries, index }: TabHistory,
  blank: boolean,
): Promise<void> {
  if (entries.length === 0) return;
  const at = blank ? index + 1 : index;
  const kept = blank ? [...entries.slice(0, at), { url: 'about:blank', title: '' }] : entries;
  const restored = wc.navigationHistory.restore({ entries: kept, index: at });
  const waited = new Promise((resolve) => setTimeout(resolve, RESTORE_WAIT_MS));
  await Promise.race([restored.catch(() => undefined), waited]);
  if (blank) wc.once('did-navigate', () => wc.navigationHistory.removeEntryAtIndex(at));
}

/** The part of a tab's history worth keeping: addresses and titles, never what was typed into a
 * page. null for a tab that shows no website. */
export function historyToSave({ entries, index }: TabHistory): TabHistory | null {
  const current = entries[index];
  const web = entries.filter((entry) => /^https?:/i.test(entry.url));
  const at = web.indexOf(current);
  if (at < 0) return null;
  const from = Math.max(0, at + 1 - HISTORY_KEPT);
  const kept = web.slice(from, from + HISTORY_KEPT);
  return { entries: scrubAll(kept.map(({ url, title }) => ({ url, title }))), index: at - from };
}

const keyFor = (chatId: string) => `browser.tabs.${chatId}`;

export function savedTabsStore(db: typeof getDatabase): SavedTabsStore {
  return {
    read: (chatId) => getPreference<SavedTabs>(db(), keyFor(chatId)) ?? null,
    write: (chatId, saved) => {
      if (saved) setPreference(db(), keyFor(chatId), saved);
      else deletePreference(db(), keyFor(chatId));
    },
  };
}
