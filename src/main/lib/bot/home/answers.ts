import { TRPCError } from '@trpc/server';
import { alwaysSend, SEND_IT } from '../../../../shared/lib/bot/queue';
import type { AppBotRequest, BotDecision } from '../../../../shared/types/bot';
import { BROWSER_GRANT_TOOLS } from '../../../../shared/types/browser';
import { setAppBotMode } from '../../apps';
import { findApp } from '../../apps/installed';
import { addUserRule } from '../../permissions/v2/store-local';
import { captureContained } from '../../sentry';
import { botHost } from '../host';
import { allowJob, cancelJob, giveAnswer, MOVED_ON } from '../runner';
import { siteOfHeld } from '../sends';
import { type BotJobRow, getJob, jobsIn } from '../store';
import { isOnlyYes, noteShown } from './consent';

/** Matches the order of asks in the chat on the computer and phone. */
export const pendingJobs = (): BotJobRow[] =>
  jobsIn(botHost.getDatabase(), ['waiting', 'needs_you']).sort(
    (a, b) => (a.startedAt ?? a.createdAt) - (b.startedAt ?? b.createdAt),
  );

/** One time a job needs the owner; it can ask again in its next turn. */
export const askKey = ({ id, state, startedAt }: BotJobRow): string =>
  `job:${id}:${state === 'waiting' ? state : startedAt}`;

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
  answerAsk(job.id, SEND_IT, words);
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
  if (decision.say === 'no') return cancelJob(job.id, 'no');
  if (decision.say === 'always') return allowAlways(job, decision);
  allowJob(job.id, 'yes');
}

/** A yes is for one thing: to the messages that wait beside it the owner has to say it again. After one
 * to a message they say it again to everything. Without a job it was a yes to something else. */
export function usedUp(job?: BotJobRow): void {
  for (const other of pendingJobs())
    if (other.id !== job?.id && (job?.preview || other.preview)) noteShown(askKey(other));
}

/** The owner answers what a task asked, with its button or in their own words. */
export function answerAsk(id: string, text: string, shown?: string): void {
  const job = getJob(botHost.getDatabase(), id);
  giveAnswer(id, text, shown);
  if (job && isOnlyYes(text)) usedUp(job);
}

/** Passes on what the owner said in the chat; returns what is wrong with it, if anything. */
export async function answerFor(job: BotJobRow, reply: string): Promise<string | null> {
  const { id } = job;
  const say = reply.trim().toLowerCase();
  if (job.state === 'needs_you') {
    if (say === 'no' && job.ask !== 'question') cancelJob(id, 'no');
    else answerAsk(id, reply);
    return null;
  }
  if (say === 'yes' || say === 'no') {
    await decide({ id, say });
    if (say === 'yes') usedUp(job);
  } else if (say === 'always') {
    const shown = requestOf(job);
    if (!shown) return 'This app is gone.';
    await decide({ id, say, shown });
  } else return "Say 'yes', 'always' or 'no'.";
  return null;
}
