import { desc, eq, inArray, lt } from 'drizzle-orm';
import { toOrigin } from '../../../../shared/lib/browser/origin';
import type { BotTrail } from '../../../../shared/types/bot';
import { botJobs } from '../../db/schema/bot-jobs';
import { botPages } from '../../db/schema/bot-pages';
import { botHost } from '../host';

const KEPT_MS = 30 * 24 * 60 * 60_000;
const TRAILS_SHOWN = 50;

/** The site and path, or null for what is no website. */
function placeOf(url: string): string | null {
  const origin = toOrigin(url);
  return origin && origin + new URL(url).pathname;
}

/** Notes each page the bot gets to in this chat's browser, by itself or by a press, until it is
 * stopped. Pages that were open already do not count again. */
export function notePages({ jobId, chatId }: { jobId: string; chatId: string }): () => void {
  const db = botHost.getDatabase();
  const places = new Map<string, string>();
  let current: number | null = null;
  let isFirst = true;
  const leave = (): void => {
    if (current === null) return;
    db.update(botPages).set({ leftAt: botHost.now() }).where(eq(botPages.id, current)).run();
    current = null;
  };
  const stop = botHost.onPages(chatId, (tabs) => {
    for (const { pageId, url } of tabs) {
      const place = placeOf(url);
      if (!place || places.get(pageId) === place) continue;
      places.set(pageId, place);
      if (isFirst) continue;
      leave();
      const row = { jobId, url: place, openedAt: botHost.now() };
      current = db.insert(botPages).values(row).returning().get().id;
    }
    isFirst = false;
    if (tabs.length === 0) leave();
  });
  return () => {
    stop();
    leave();
  };
}

/** Forgets the pages of a month ago. */
export function dropOldPages(): void {
  const before = botHost.now() - KEPT_MS;
  botHost.getDatabase().delete(botPages).where(lt(botPages.openedAt, before)).run();
}

/** The last jobs that opened a page, newest first, also those that found nothing to tell. */
export function readTrails(): BotTrail[] {
  const db = botHost.getDatabase();
  const jobs = db
    .select()
    .from(botJobs)
    .where(inArray(botJobs.id, db.select({ id: botPages.jobId }).from(botPages)))
    .orderBy(desc(botJobs.startedAt))
    .limit(TRAILS_SHOWN)
    .all();
  const ids = jobs.map(({ id }) => id);
  const pages = db
    .select()
    .from(botPages)
    .where(inArray(botPages.jobId, ids))
    .orderBy(botPages.id)
    .all();
  return jobs.map(({ id, title, sourceKind, sourceName }) => {
    const own = pages.filter(({ jobId }) => jobId === id);
    return {
      id,
      title,
      app: sourceKind === 'app' ? sourceName : null,
      at: own[0].openedAt,
      pages: own.map(({ url, openedAt, leftAt }) => ({
        url,
        ms: leftAt === null ? null : leftAt - openedAt,
      })),
    };
  });
}
