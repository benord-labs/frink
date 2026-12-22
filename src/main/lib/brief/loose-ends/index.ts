import log from 'electron-log';
import { getDatabase } from '../../db';
import { type GatheredRow, listOpenTabs, rowOf, withReplies } from '../gather';
import { readNotNeeded, replyKey, saveNotNeeded } from '../store';
import { type LooseEnd, quietTabs, scanLooseEnds } from './scan';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const MAX_SHOWN = 3;
const FINISH =
  'Say what is left to do, then finish it. Stop before you open, reopen or merge a pull request.';

function daysAgo(since: number, now: number): string {
  const days = Math.max(1, Math.floor((now - since) / DAY_MS));
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

/** Keeps the last scan's findings, so the brief never waits for git. */
export function createLooseEnds(changed: () => void, scan = () => scanLooseEnds()) {
  let found: LooseEnd[] = [];
  let scannedAt = 0;
  let scanning = false;

  async function refresh(): Promise<void> {
    if (scanning || Date.now() - scannedAt < HOUR_MS) return;
    scanning = true;
    scannedAt = Date.now();
    try {
      found = await scan();
      changed();
    } catch (error) {
      log.warn('[brief] could not look for unfinished work', error);
    } finally {
      scanning = false;
    }
  }

  return {
    start: () => void setInterval(() => void refresh(), HOUR_MS).unref(),
    /** What to show now, one row per chat, leaving out chats the brief already lists as asking
     * or working. */
    read(listed: Set<string | null>): GatheredRow[] {
      void refresh();
      if (found.length === 0) return [];
      const db = getDatabase();
      const now = Date.now();
      const quiet = quietTabs(listOpenTabs(db), now);
      const notNeeded = readNotNeeded();
      const rows = new Map<string, GatheredRow>();
      for (const end of found) {
        if (rows.size === MAX_SHOWN) break;
        const tab = quiet.get(end.chatId);
        if (!tab || listed.has(end.chatId) || rows.has(end.chatId)) continue;
        if (notNeeded[end.key] === end.state) continue;
        const [read] = withReplies(db, [tab]);
        if (!read) continue;
        rows.set(end.chatId, {
          row: {
            ...rowOf(tab),
            key: end.key,
            kind: 'unfinished',
            title: end.title(daysAgo(end.since, now)),
            why: null,
            options: [`${end.toChat} ${FINISH}`],
            since: end.since,
            reply: replyKey(read.reply),
          },
          action: { kind: 'send' },
          taskId: tab.taskId,
        });
      }
      return [...rows.values()];
    },
    /** True when `key` is unfinished work, now hidden until that work changes. */
    dismiss(key: string): boolean {
      const end = found.find((one) => one.key === key);
      if (end) saveNotNeeded(key, end.state);
      return end !== undefined;
    },
  };
}
