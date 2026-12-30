import type { getDatabase } from '../../../db';
import { getPreference, setPreference } from '../../../db/repos/composer-settings';
import { botHost } from '../../host';
import { startOfToday } from '../../requests';
import { type BotJobRow, getJob } from '../../store';

type Db = ReturnType<typeof getDatabase>;

const KEY = 'bot.handedOver';

/** What the owner gave the bot to do in their apps, by the ids of the news that told it. */
type Given = {
  /** Not begun yet, oldest first. */
  waiting: string[];
  /** What the bot's own turn is for, and the message that started that turn. */
  now: string[];
  message: string | null;
  /** Those that wait of which the owner was told so. */
  toldWaiting: string[];
  /** How often the work that goes first was begun and came to nothing. */
  tries: number;
  /** The turns since `day` began. */
  day: number;
  turns: number;
};
const NOTHING: Given = {
  waiting: [],
  now: [],
  message: null,
  toldWaiting: [],
  tries: 0,
  day: 0,
  turns: 0,
};

export function readGiven(db: Db): Given {
  const saved = getPreference<Partial<Given>>(db, KEY);
  return { ...NOTHING, ...saved };
}

export function changeGiven(db: Db, change: (given: Given) => Partial<Given>): void {
  const given = readGiven(db);
  setPreference(db, KEY, { ...given, ...change(given) });
}

export function turnsToday(db: Db): number {
  const { day, turns } = readGiven(db);
  return day === startOfToday() ? turns : 0;
}

const jobsOf = (ids: string[]): BotJobRow[] =>
  ids.flatMap((id) => getJob(botHost.getDatabase(), id) ?? []);

/** What the bot's own turn is for. */
export const givenNow = (): BotJobRow[] => jobsOf(readGiven(botHost.getDatabase()).now);
export const givenWaiting = (): BotJobRow[] => jobsOf(readGiven(botHost.getDatabase()).waiting);

/** Whether it has a turn of its own coming, or is in it. No other turn is told of it: that would do it
 * twice, and where the owner wrote, a stranger's words in it would have no limits. */
export function isInLine({ id }: BotJobRow): boolean {
  const { waiting, now } = readGiven(botHost.getDatabase());
  return waiting.includes(id) || now.includes(id);
}
