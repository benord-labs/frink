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

export type BotJob = {
  id: string;
  from:
    | { kind: 'app'; appId: string; name: string }
    | { kind: 'routine'; routineId: string; name: string };
  title: string;
  state: BotJobState;
  summary: string | null;
  question: string | null;
  /** Set with `question`. */
  ask: BotAskKind | null;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  /** The chat it ran in, for "See what it did". */
  subChatId: string | null;
};

/** `time` is local, 'HH:MM'. */
export type BotRoutineWhen = { kind: 'daily'; time: string } | { kind: 'every'; minutes: number };

export type BotRoutine = {
  id: string;
  name: string;
  instructions: string;
  when: BotRoutineWhen;
  sites: string[];
  appIds: string[];
  enabled: boolean;
  lastRunAt: number | null;
  /** The last run looked and there was nothing to do; such runs are not in the list of jobs. */
  nothingNew: boolean;
  /** The last due time that was let go, since `lastRunAt`, because an earlier job was not over. */
  skippedAt: number | null;
  /** After several failures in a row, when it may run again. */
  retryAt: number | null;
};

/** What `saveRoutine` takes; no `id` makes a new one. */
export type BotRoutineInput = Pick<
  BotRoutine,
  'name' | 'instructions' | 'when' | 'sites' | 'appIds' | 'enabled'
> & { id?: string };

export type BotAppRule = {
  appId: string;
  name: string;
  mode: BotMode;
  sites: string[];
  why: string;
};

export type BotState = {
  paused: boolean;
  /** The owner's standing instructions, added to every job. */
  memory: string;
  /** Newest first, at most 50. */
  jobs: BotJob[];
  routines: BotRoutine[];
  apps: BotAppRule[];
};

/** What an app's file asks of the bot. */
export type AppBotRequest = { sites: string[]; why: string };

export const BOT_MEMORY_MAX = 4_000;
