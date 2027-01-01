/** Frink's bot: jobs that added apps and routines wake, run out of sight, with their result told to the owner. */

export type BotMode = 'off' | 'ask' | 'auto';

/** `waiting`: the app's mode is 'ask' and the owner has not said yes. */
export type BotJobState =
  | 'waiting'
  | 'queued'
  | 'running'
  | 'needs_you'
  | 'done'
  | 'failed'
  | 'cancelled';

/** Why the bot stopped to ask. All but a question are settled on the page itself. */
export const BOT_ASK_KINDS = ['question', 'sign_in', 'human_check', 'warning'] as const;
export type BotAskKind = (typeof BOT_ASK_KINDS)[number];

/** From Sunday, as a `Date` counts them. */
export const BOT_DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** Every so many weeks, counted from the week of a day like 2030-01-31, and never before that day. */
export type BotWeeks = { every: number; from: string };

/** `time` is local, 'HH:MM'; `weekdays` is Monday to Friday; `day` is of the month, or its last one if
 * that comes first, and `months` count from 1, all of them when left out; `at` is epoch ms; `event` is
 * each time the app tells that news. */
export type BotRoutineWhen =
  | { kind: 'daily'; time: string }
  | { kind: 'weekdays'; time: string }
  | { kind: 'weekly'; days: (typeof BOT_DAYS)[number][]; time: string; weeks?: BotWeeks }
  | { kind: 'monthly'; day: number; time: string; months?: number[] }
  | { kind: 'every'; minutes: number }
  | { kind: 'once'; at: number }
  | BotNewsWhen;

/** A piece of news of an app: `event` is an id from its `tells`, and `words` what it said there when
 * the owner agreed. Null once the app says it otherwise or was removed: only the owner sets it anew. */
export type BotNewsWhen = { kind: 'event'; appId: string; event: string; words: string | null };

/** The sites a job may use, or 'any' to read any of them and change nothing. */
export type BotSites = string[] | 'any';

/** What sets up a task; no `id` makes a new one. */
export type BotRoutineInput = {
  id?: string;
  name: string;
  /** What to do; for a reminder, the words the owner is told. */
  instructions: string;
  when: BotRoutineWhen;
  sites: BotSites;
  appIds: string[];
  /** A plain reminder: the owner is told the words, and nothing is looked up or done. */
  isReminder: boolean;
};

/** What an app's file asks of the bot: to work on these sites, to pass on its news, and to have it
 * read pages itself. */
export type AppBotRequest = {
  /** Empty when the app gives the bot no work. */
  sites: string[];
  why: string;
  /** Each kind of news by its id, in the words the owner is shown: "You bought a phone". */
  tells?: Record<string, string>;
  /** Which of that news is the owner giving the bot something to do, by id. */
  gives?: string[];
  /** Sites whose pages the app may read with a script of its own, signed in as the owner. */
  reads?: string[];
};

export const BOT_MEMORY_MAX = 4_000;

export * from './home';
