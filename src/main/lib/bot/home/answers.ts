import { TRPCError } from '@trpc/server';
import { alwaysSend, SEND_IT } from '../../../../shared/lib/bot/queue';
import type { AppBotRequest, BotDecision } from '../../../../shared/types/bot';
import { BROWSER_GRANT_TOOLS } from '../../../../shared/types/browser';
import { setAppBotMode } from '../../apps';
import { findApp } from '../../apps/installed';
import { addUserRule } from '../../permissions/v2/store-local';
import { captureContained } from '../../sentry';
import { botHost } from '../host';
import { allowJob, type Answer, cancelJob, giveAnswer, MOVED_ON } from '../runner';
import { openCards, siteOfHeld } from '../sends';
import { type BotJobRow, getJob, jobsIn } from '../store';
import { newestFromOwner, noteShown, saidSince } from './consent';
import { cardOf, decideOwn, isOwnAsk, keyOfOwn, wordsOnCard } from './own';

/** Matches the order of asks in the chat on the computer and phone. */
export const pendingJobs = (): BotJobRow[] =>
  jobsIn(botHost.getDatabase(), ['waiting', 'needs_you']).sort(
    (a, b) => (a.startedAt ?? a.createdAt) - (b.startedAt ?? b.createdAt),
  );

/** One time a job needs the owner; it can ask again in its next turn. */
export const askKey = (job: BotJobRow): string =>
  isOwnAsk(job)
    ? keyOfOwn(job)
    : `job:${job.id}:${job.state === 'waiting' ? job.state : job.startedAt}`;

/** What a yes to this allows, in Frink's words. */
export function wordsOfAsk(job: BotJobRow): string {
  const { sourceName, title, instructions, sites, state, preview, question } = job;
  const card = cardOf(job);
  if (card) return wordsOnCard(card);
  if (state === 'needs_you')
    return preview ? `Send this message:\n${preview}` : (question ?? title);
  return `Do this for the app ${sourceName}, once: ${title}\n${instructions}\nSites: ${[sites].flat().join(', ')}`;
}

type Waited = { newest?: string; words: string[] };

/** What waited when the owner wrote their newest message: that one may have had its yes already, and
 * their words can still be about it. */
let waited: Waited = { words: [] };

/** What each thing that waits is a yes to, this action too, in the order the owner sees them. */
export function waitingWith(action: string): string[] {
  const newest = newestFromOwner();
  // A yes can also be meant for a message on a card, which takes only the button.
  const cards = openCards().map(({ message }) => `Let this go out:\n${message}`);
  const now = [...pendingJobs().map(wordsOfAsk), ...cards];
  const before = waited.newest === newest ? waited.words : [];
  const words = [...new Set([...before, ...now, action])];
  waited = { newest, words };
  return words;
}

/** Whether the owner saw this when they answered: it stands on the message box, or it came in the chat
 * after their message before. An older one can be far up. */
export function isInSight(key: string): boolean {
  const [top] = pendingJobs();
  return (!!top && askKey(top) === key) || saidSince(key).length <= 1;
}

/** What "always" is a yes to, and the key it is shown under; a changed app has to ask anew. */
export function rulesFor(appId: string, { sites, why }: AppBotRequest) {
  const shown: AppBotRequest = { sites, why };
  return { shown, key: `always:${appId}:${JSON.stringify(shown)}` };
}

/** What the owner sees with a job that waits, and what "always" would then allow. */
export function requestOf({ sourceKind, sourceId, state }: BotJobRow): AppBotRequest | null {
  const bot = sourceKind === 'app' && state === 'waiting' ? findApp(sourceId)?.local?.bot : null;
  return bot ? rulesFor(sourceId, bot).shown : null;
}

/** What "always" allows under a task's message that a page waits to send. */
export function sendRequestOf({ state, subChatId, preview }: BotJobRow): AppBotRequest | null {
  const site = state === 'needs_you' && preview ? siteOfHeld(subChatId, preview) : null;
  return site ? alwaysSend(site) : null;
}

const ONLY_THIS_ONE =
  'This message is on its way, but “always” could not be saved. You will be asked again next time.';

/** Yes to this message, and to every later one on its site. */
async function sendAlways(job: BotJobRow, shown: AppBotRequest, words = ''): Promise<void> {
  const [site] = sendRequestOf(job)?.sites ?? [];
  if (!site || site !== shown.sites[0])
    throw new TRPCError({ code: 'CONFLICT', message: MOVED_ON });
  const rule = `${BROWSER_GRANT_TOOLS.send}(${site})`;
  // First, as it refuses when other words wait by now: then no rule may stay behind.
  answerJob(job.id, SEND_IT, words);
  try {
    await addUserRule(botHost.getDatabase(), rule, 'allow');
  } catch (error) {
    captureContained(error, { surface: 'bot', stage: 'an always for messages' });
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: ONLY_THIS_ONE });
  }
}

type Always = Extract<BotDecision, { say: 'always' }>;

async function allowAlways(job: BotJobRow, { shown, words }: Always): Promise<void> {
  if (job.state === 'needs_you') return sendAlways(job, shown, words);
  await setAppBotMode(job.sourceId, 'auto', shown);
  allowJob(job.id, 'always');
}

/** The owner's yes, always or no to what waits for them. A question takes no yes here: see `answerAsk`. */
export async function decide(decision: BotDecision): Promise<void> {
  const job = getJob(botHost.getDatabase(), decision.id);
  const isAsked =
    job?.state === 'waiting' || (job?.state === 'needs_you' && decision.say !== 'yes');
  if (!job || !isAsked) throw new TRPCError({ code: 'CONFLICT', message: MOVED_ON });
  if (isOwnAsk(job)) return decideOwn(job, decision.say !== 'no');
  if (decision.say === 'no') return cancelJob(job.id, 'no');
  if (decision.say === 'always') return allowAlways(job, decision);
  allowJob(job.id, 'yes');
}

/** A yes is for one thing: to the messages that wait beside it the owner has to say it again. After one
 * to a message they say it again to everything. Without a job it was a yes to something else. */
export function usedUp(job?: BotJobRow): void {
  for (const other of pendingJobs()) {
    // Each of the bot's own cards is read by itself, so "yes, both" is a yes to both.
    if (other.id === job?.id || isOwnAsk(other)) continue;
    if (job?.preview || other.preview) noteShown(askKey(other));
  }
}

/** The owner answers what a task asked. Words for one ask are not for the messages that wait beside it. */
function answerAsk(id: string, reply: Answer): void {
  const job = getJob(botHost.getDatabase(), id);
  giveAnswer(id, reply);
  if (job) usedUp(job);
}

/** The owner answers with the button, which has words of its own, or on a page. */
export const answerJob = (id: string, text: string, shown?: string): void =>
  answerAsk(id, { text, shown, isYes: text === SEND_IT });

export const isPlainNo = (text: string): boolean => text.trim().toLowerCase() === 'no';

/** Passes on what the owner said in the chat. */
export async function answerFor(job: BotJobRow, { text, isYes }: Answer): Promise<void> {
  const { id, state, ask } = job;
  if (isPlainNo(text) && (state === 'waiting' || ask !== 'question'))
    return decide({ id, say: 'no' });
  if (state === 'needs_you') return answerAsk(id, { text, isYes });
  await decide({ id, say: 'yes' });
  usedUp(job);
}
