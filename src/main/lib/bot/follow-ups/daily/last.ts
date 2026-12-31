import { getPreference, setPreference } from '../../../db/repos/composer-settings';
import { botHost } from '../../host';
import type { Service } from '../../services';
import { type BotJobRow, getJob, OPEN_STATES } from '../../store';
import { PROOF } from '../../tools';
import { localTime } from '../../when';
import { DAILY_LOOK } from '../rules';

// A look that finds nothing says nothing, so this is how the bot still knows of it when the owner asks.

const KEY = 'bot.lastLook';
type Last = { job: string; lookedIn: string[]; noAnswer: string[] };

const read = (): Last | null => getPreference<Last>(botHost.getDatabase(), KEY) ?? null;
const save = (last: Last): void => setPreference(botHost.getDatabase(), KEY, last);

/** The services a job may read in, asked now: only the daily look has any. */
export async function servicesFor({
  id,
  sourceId,
}: BotJobRow): Promise<{ reached?: Service[]; missed: string[] }> {
  if (sourceId !== DAILY_LOOK) return { missed: [] };
  const services = await botHost.connectedServices();
  save({ job: id, lookedIn: [], noAnswer: services.missed });
  return services;
}

/** The look that runs reads in this service. */
export function noteLookedIn(name: string): void {
  const last = read();
  if (last && !last.lookedIn.includes(name)) save({ ...last, lookedIn: [...last.lookedIn, name] });
}

function foundBy({ state, nothingNew, summary }: BotJobRow): string {
  if (OPEN_STATES.includes(state)) return 'It still looks.';
  const said = summary?.split(PROOF)[0] ?? '';
  if (state !== 'done') return `It did not finish: ${said}`;
  return nothingNew ? 'nothing worth telling' : said;
}

/** What came of the newest look; undefined before the first. */
export function lastLook() {
  const last = read();
  const job = last && getJob(botHost.getDatabase(), last.job);
  if (!job) return undefined;
  const { lookedIn, noAnswer } = last;
  return { at: localTime(job.startedAt ?? job.createdAt), lookedIn, noAnswer, found: foundBy(job) };
}
