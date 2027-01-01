import { TRPCError } from '@trpc/server';
import type { AppBotRequest, BotDecision } from '../../../../shared/types/bot';
import { setAppBotMode } from '../../apps';
import { findApp } from '../../apps/installed';
import { botHost } from '../host';
import { allowJob, cancelJob, giveAnswer, MOVED_ON } from '../runner';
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

/** The owner's yes, always or no to what waits for them; a no also to a question. */
export async function decide(decision: BotDecision): Promise<void> {
  const job = getJob(botHost.getDatabase(), decision.id);
  const isAsked = job?.state === 'waiting' || (job?.state === 'needs_you' && decision.say === 'no');
  if (!job || !isAsked) throw new TRPCError({ code: 'CONFLICT', message: MOVED_ON });
  if (decision.say === 'no') return cancelJob(job.id, 'no');
  if (decision.say === 'always') await setAppBotMode(job.sourceId, 'auto', decision.shown);
  allowJob(job.id, decision.say);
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
