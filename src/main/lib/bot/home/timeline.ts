import { toOrigin } from '../../../../shared/lib/browser/origin';
import type { BotItem } from '../../../../shared/types/bot';
import { findApp } from '../../apps/installed';
import { botHost } from '../host';
import { heldUntil } from '../limit';
import { foundBefore } from '../news/known';
import { beginsAt } from '../replies';
import { type BotJobRow, isNews, shownJobs } from '../store';
import { PROOF } from '../tools';
import { askKey, requestOf, sendRequestOf } from './answers';
import { saidSince } from './consent';
import { photosOf, pictureOf } from './files';
import { homeHost } from './host';
import { readHome } from './store';

/** The page a proof names, when it is on one of the job's sites. */
function linkIn(proof: string, sites: BotJobRow['sites']): string | null {
  for (const word of proof.split(/\s+/)) {
    const address = word.replace(/^[("'<[]+|[)"'>\],.;:!?]+$/g, '');
    const isFull = /^https?:\/\//i.test(address);
    const url = isFull ? address : `https://${address}`;
    const origin = address.includes('.') ? toOrigin(url) : null;
    if (origin && (sites === 'any' ? isFull : sites.includes(origin))) return url;
  }
  return null;
}

/** The summary as the bot gave it ends with its proof. */
function saidIn({ summary, sites }: BotJobRow): Pick<BotItem, 'summary' | 'proofLink'> {
  const [said, proof = null] = summary?.split(PROOF) ?? [];
  return { summary: said ?? null, proofLink: proof && linkIn(proof, sites) };
}

function appOf({ sourceKind, sourceId: id, sourceName: name }: BotJobRow): BotItem['app'] {
  return sourceKind === 'app' ? { id, name, icon: findApp(id)?.icon ?? null } : null;
}

async function liveOf({ state, chatId, subChatId }: BotJobRow): Promise<BotItem['live']> {
  if (state !== 'running') return null;
  const chat = chatId && subChatId ? { chatId, subChatId } : null;
  const doing = (chat && homeHost.doing(chat)) ?? 'Working on it';
  return { doing, picture: chat && (await homeHost.look(chat)) };
}

/** When the chat has it. One that waits again after an answer began before, but has its turn by when
 * it was asked for. */
export const shownAt = ({ state, startedAt, createdAt }: BotJobRow): number =>
  state === 'queued' ? createdAt : (startedAt ?? createdAt);

/** Whether the owner wrote after this was asked and the bot is still at it. Without a sign of that they
 * press "Not now" to be rid of a question they just answered. */
function isReading(job: BotJobRow): boolean {
  if (job.state !== 'waiting' && job.state !== 'needs_you') return false;
  const home = readHome(botHost.getDatabase());
  return !!home && botHost.isTurnRunning(home.subChatId) && saidSince(askKey(job)).length > 0;
}

async function toItem(job: BotJobRow): Promise<BotItem> {
  const { id, title, says, preview, said, state, question, subChatId } = job;
  return {
    id,
    at: shownAt(job),
    app: appOf(job),
    title,
    isNews: isNews(job),
    found: foundBefore(job),
    says,
    preview,
    state,
    beginsAt: state === 'queued' ? beginsAt(job) : null,
    heldUntil: (state === 'queued' && heldUntil()) || undefined,
    ...saidIn(job),
    picture: await pictureOf(job),
    ...(isNews(job) && { photos: photosOf(job) }),
    ask: state === 'waiting' ? 'permission' : job.ask,
    question,
    isReading: isReading(job),
    always: requestOf(job) ?? sendRequestOf(job),
    said,
    live: await liveOf(job),
    subChatId,
  };
}

/** The bot's background work, oldest first. News stands above the work that starts on it. */
export const jobsInOrder = (): BotJobRow[] =>
  // Turned round first, so that jobs of the same moment keep the order they are taken in.
  shownJobs(botHost.getDatabase())
    .toReversed()
    .sort((a, b) => shownAt(a) - shownAt(b) || Number(isNews(b)) - Number(isNews(a)));

export const readItems = (): Promise<BotItem[]> => Promise.all(jobsInOrder().map(toItem));
