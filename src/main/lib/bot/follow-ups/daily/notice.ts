import { randomUUID } from 'node:crypto';
import log from 'electron-log';
import { getPreference, setPreference } from '../../../db/repos/composer-settings';
import { readSeenAt } from '../../home/store';
import { botHost } from '../../host';
import { insertJob } from '../../store';
import { DAILY_LOOK, LOOKS_NOW } from '../rules';
import { keptOut, looksIn } from './kept-out';

export const NAME = 'Daily look';
const HOUR_MS = 3_600_000;
const namesOf = new Intl.ListFormat('en', { type: 'conjunction' });

/** Puts words about the look in the bot's chat, without an alert. */
export function sayOfLook(words: string): void {
  const now = botHost.now();
  insertJob(botHost.getDatabase(), {
    sourceKind: 'routine',
    sourceId: DAILY_LOOK,
    sourceName: NAME,
    key: `${LOOKS_NOW}:${randomUUID()}`,
    title: NAME,
    instructions: '',
    data: null,
    apps: [],
    sites: [],
    files: [],
    state: 'done',
    summary: words,
    createdAt: now,
    endedAt: now,
  });
}

const TOLD_KEY = 'bot.dailyLookTold';
/** When the owner was told of each service, and when that was first seen to be in front of them. One they
 * let the bot into themselves was told long ago. */
type Told = Partial<Record<string, { at: number; seen?: number }>>;
const readTold = (): Told | null => getPreference<Told>(botHost.getDatabase(), TOLD_KEY) ?? null;
const saveTold = (told: Told): void => setPreference(botHost.getDatabase(), TOLD_KEY, told);

/** The owner said yes to this service, so they need not be told of it first. */
export const needsNoNotice = (name: string): void => saveTold({ ...readTold(), [name]: { at: 0 } });

function wordsFor(names: string, { length }: string[], isFirst: boolean): string {
  if (!isFirst) {
    return `I now look through your ${names} too, once a day. I can only read there. To keep me out of ${length > 1 ? 'one of them' : 'it'}, tell me.`;
  }
  const orLess = length > 1 ? ', or keep me out of one of them,' : ',';
  return `From now on I look through your ${names} once a day, and tell you only if something needs you. I can only read there, and I stay out of any you told me to leave alone. To stop it${orLess} tell me, or remove ${NAME} under Coming up.`;
}

/** Says once of each service, in the chat, that it looks there now: nobody asked for it, and it reads the
 * owner's mail. One it was kept out of for a while is a new one again. */
export function sayItLooks(services: string[]): void {
  const told = readTold();
  const out = keptOut().map(({ name }) => name);
  const unsaid = services.filter((name) => told?.[name] === undefined);
  if (told && unsaid.length === 0 && !out.some((name) => told[name])) return noteSeen(told);
  const now = botHost.now();
  const still = Object.entries(told ?? {}).filter(([name]) => !out.includes(name));
  botHost.getDatabase().transaction(() => {
    if (unsaid.length > 0) sayOfLook(wordsFor(namesOf.format(unsaid), unsaid, !told));
    saveTold(Object.fromEntries([...still, ...unsaid.map((name) => [name, { at: now }] as const)]));
  });
}

function noteSeen(told: Told): void {
  const seenAt = readSeenAt(botHost.getDatabase());
  const news = Object.entries(told).filter(([, each]) => each && !each.seen && seenAt > each.at);
  if (news.length === 0) return;
  const seen = botHost.now();
  const now = news.map(([name, each]) => [name, { at: 0, ...each, seen }] as const);
  saveTold({ ...told, ...Object.fromEntries(now) });
}

/** Whether the owner had time to say no: an hour with the words in front of them, and else a day. */
function hadTime({ at, seen }: { at: number; seen?: number }): boolean {
  const now = botHost.now();
  return now - at >= 24 * HOUR_MS || (seen !== undefined && now - seen >= HOUR_MS);
}

/** The services the look may read in now: none when they cannot be told. */
export function readsIn(): string[] {
  const told = readTold() ?? {};
  try {
    return looksIn().filter((name) => hadTime(told[name] ?? { at: Infinity }));
  } catch (error) {
    log.warn('[bot] the services for the daily look could not be read', error);
    return [];
  }
}
