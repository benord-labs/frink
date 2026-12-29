import type { BotItem } from '../../../types/bot';

type Job = Pick<BotItem, 'id' | 'state' | 'title'> & { app: { name: string } | null };

const isQueued = ({ state }: Pick<Job, 'state'>): boolean => state === 'queued';

/** A job the bot has yet to start, and the words for it in the queue on its message box. */
export type QueuedJob = { id: string; words: string };

/** What the bot has yet to start, the next one first. */
export function queueOf(items: Job[] = []): QueuedJob[] {
  return items.filter(isQueued).map(({ id, app, title }) => {
    const words = app ? `${app.name}: ${title}` : title;
    return { id, words };
  });
}

/** The line above a queue. `owner` is whose it is, when it is not the person's own messages. */
export function queueTitle(count: number, owner?: string): string {
  const title = `${count} in queue`;
  return owner ? `${title} for ${owner}` : title;
}

/** What stands in the chat: all but the queue, unless the person was brought there to see that job. */
export function outsideQueue<T extends Pick<Job, 'id' | 'state'>>(
  items: T[],
  shownId: string | null,
): T[] {
  return items.filter((item) => !isQueued(item) || item.id === shownId);
}
