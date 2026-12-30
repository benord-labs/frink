import { toOrigin } from '../../../../shared/lib/browser/origin';
import type { BotItem } from '../../../../shared/types/bot';
import { findApp } from '../../apps/installed';
import { botHost } from '../host';
import { beginsAt } from '../replies';
import { type BotJobRow, isNews, shownJobs } from '../store';
import { PROOF } from '../tools';
import { requestOf } from './answers';
import { pictureOf } from './files';
import { homeHost } from './host';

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

async function toItem(job: BotJobRow): Promise<BotItem> {
  const { id, title, says, preview, said, state, question, subChatId } = job;
  return {
    id,
    at: shownAt(job),
    app: appOf(job),
    title,
    isNews: isNews(job),
    says,
    preview,
    state,
    beginsAt: state === 'queued' ? beginsAt(job) : null,
    ...saidIn(job),
    picture: await pictureOf(job),
    ask: state === 'waiting' ? 'permission' : job.ask,
    question,
    always: requestOf(job),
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
