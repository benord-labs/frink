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

async function toItem(job: BotJobRow): Promise<BotItem> {
  const { id, title, says, preview, said, state, question, startedAt, createdAt, subChatId } = job;
  return {
    id,
    // One that waits again after an answer began before, but has its turn by when it was asked for.
    at: state === 'queued' ? createdAt : (startedAt ?? createdAt),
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
export async function readItems(): Promise<BotItem[]> {
  // Turned round first, so that jobs of the same moment keep the order they are taken in.
  const jobs = shownJobs(botHost.getDatabase()).toReversed();
  const items = await Promise.all(jobs.map(toItem));
  return items.sort((a, b) => a.at - b.at || Number(b.isNews) - Number(a.isNews));
}
