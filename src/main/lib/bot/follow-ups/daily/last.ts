import { getPreference, setPreference } from '../../../db/repos/composer-settings';
import { botHost } from '../../host';
import type { BotScope } from '../../scope';
import type { Service } from '../../services';
import { type BotJobRow, getJob, OPEN_STATES } from '../../store';
import { PROOF } from '../../tools';
import { localTime } from '../../when';
import { DAILY_LOOK } from '../rules';
import { openGate } from './gate';
import { readsIn, sayOfLook } from './notice';

// A look that finds nothing says nothing, so this is how the bot still knows of it when the owner asks.

const KEY = 'bot.lastLook';
type Last = { job: string; lookedIn: string[]; noAnswer: string[] };

const read = (): Last | null => getPreference<Last>(botHost.getDatabase(), KEY) ?? null;
const save = (last: Last): void => setPreference(botHost.getDatabase(), KEY, last);

const MISSED_KEY = 'bot.dailyLookMissed';
/** Once may be the network. */
const MISSED_TOLD = 3;

/** Counts the looks in a row that could not read a service, and says so once: silence would pass for
 * nothing new. */
function noteMissed(missed: string[]): void {
  const db = botHost.getDatabase();
  const before = getPreference<Partial<Record<string, number>>>(db, MISSED_KEY) ?? {};
  const now = missed.map((name) => [name, (before[name] ?? 0) + 1] as const);
  setPreference(db, MISSED_KEY, Object.fromEntries(now));
  for (const [name, times] of now) {
    if (times !== MISSED_TOLD) continue;
    sayOfLook(
      `I could not read your ${name} the last ${times} times I looked, so I don’t know what is new there. Connecting it again under Settings → Plugins may help. To leave it out, tell me.`,
    );
  }
}

type Reach = Pick<BotScope, 'closed' | 'mayLook'> & { reached?: Service[]; missed: string[] };

/** The services a job may read in, asked now: only the daily look has any. */
export async function servicesFor({ id, sourceId }: BotJobRow): Promise<Reach> {
  if (sourceId !== DAILY_LOOK) return { missed: [] };
  const wanted = readsIn();
  const others = botHost.servicesLookedIn().filter((name) => !wanted.includes(name));
  const { reached, missed } = await botHost.connectedServices(others);
  save({ job: id, lookedIn: [], noAnswer: missed });
  noteMissed(missed);
  const names = [...new Set(reached.map(({ name }) => name))];
  return { reached, missed, ...openGate(names, noteLookedIn) };
}

/** The look that runs reads in this service. */
function noteLookedIn(name: string): void {
  const last = read();
  if (last && !last.lookedIn.includes(name)) save({ ...last, lookedIn: [...last.lookedIn, name] });
}

function foundBy({ state, nothingNew, summary }: BotJobRow): string {
  if (OPEN_STATES.includes(state)) return 'It still looks.';
  const said = summary?.split(PROOF)[0] ?? '';
  if (state !== 'done') return `It did not finish: ${said}`;
  return nothingNew ? 'nothing worth telling' : said;
}

/** What came of the newest look; undefined before the first. What it found may be a stranger's words. */
export function lastLook() {
  const last = read();
  const job = last && getJob(botHost.getDatabase(), last.job);
  if (!job) return undefined;
  const { lookedIn, noAnswer } = last;
  return { at: localTime(job.startedAt ?? job.createdAt), lookedIn, noAnswer, found: foundBy(job) };
}
