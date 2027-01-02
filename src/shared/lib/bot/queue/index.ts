import { dayAndClock } from '../clock';
import { repliesAt } from '../replies';
import type { AppBotRequest, BotItem } from '../../../types/bot';

type Job = Pick<BotItem, 'id' | 'state' | 'title'> &
  Partial<Pick<BotItem, 'beginsAt' | 'heldUntil'>> & { app: { name: string } | null };

const isQueued = ({ state }: Pick<Job, 'state'>): boolean => state === 'queued';

/** A job the bot has yet to start, and the words for it in the queue on its message box. `when` is
 * for one that waits: for its time, or for Claude's usage limit. */
export type QueuedJob = { id: string; words: string; when?: string };

/** What the bot has yet to start, the next one first. */
export function queueOf(items: Job[] = [], now = new Date()): QueuedJob[] {
  return items.filter(isQueued).map(({ id, app, title, beginsAt, heldUntil }) => {
    const words = app ? `${app.name}: ${title}` : title;
    if (heldUntil)
      return { id, words, when: `Usage limit, next try ${dayAndClock(new Date(heldUntil), now)}` };
    return beginsAt ? { id, words, when: repliesAt(beginsAt) } : { id, words };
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
  const [pinned] = asksOf(items);
  return items.filter((item) => item !== pinned && (!isQueued(item) || item.id === shownId));
}

type Ask = Pick<BotItem, 'state' | 'question' | 'title'>;

/** In the same order on the phone and computer; the first one stands on the message box. */
export function asksOf<T extends Pick<Ask, 'state'>>(items: T[] = []): T[] {
  return items.filter(({ state }) => state === 'waiting' || state === 'needs_you');
}

export function askWords({ state, question, title }: Ask): string {
  return state === 'waiting' ? `${title}. Shall I?` : (question ?? `I need you for “${title}”.`);
}

/** No blank lines: past three lines an older phone app folds it. */
const wordsBelow = (preview: string): string => `\n${preview.replace('\n\n', '\n')}`;

type Asked = Pick<BotItem, 'question' | 'preview'>;

/** A question with what it asks to send below it, for a phone app that shows that nowhere else. */
export const withWords = ({ question, preview }: Asked): string | null =>
  question && preview ? question + wordsBelow(preview) : question;

/** The question by itself again, where what it asks to send has its own box. */
export function withoutWords({ question, preview }: Asked): string | null {
  const below = preview ? wordsBelow(preview) : '';
  return below && question?.endsWith(below) ? question.slice(0, -below.length) : question;
}

/** What stands in place of a question or request the owner put aside. It names what was asked, as one
 * title can cover many things: they may still write about it. */
export const skippedWords = ({ question, title }: Pick<Ask, 'question' | 'title'>): string =>
  question ? `OK, I’ll leave it. I had asked: ${question}` : `OK, skipped: ${title}.`;

/** The button under a message that waits to be sent, and what it answers. */
export const SEND_IT = 'Yes, send it';

/** What "Yes, always" under such a message is a yes to. */
export const alwaysSend = (site: string): AppBotRequest => ({
  sites: [site],
  why: 'after “always”, messages go without showing you first.',
});

/** On a question while the bot reads what the owner wrote after it, which may be its answer. */
export const READING_REPLY = 'Got it, reading your reply…';

/** Longer than a card shows at once, which is about three lines. */
export const isLongAsk = (words: string): boolean =>
  words.length > 150 || words.split('\n').length > 3;
