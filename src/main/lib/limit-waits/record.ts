import log from 'electron-log';
import { aiProvider } from '../../../shared/lib/ai-providers';
import { MAX_AUTO_CARRY_ONS } from '../../../shared/types/limit-wait';
import { getSubAgentByTab } from '../db/repos/sub-agents';
import {
  carryOnEnabled,
  chatOfTab,
  type Db,
  deleteWaitRow,
  getWaitRow,
  type LimitWaitDeps,
  type LimitWaitRow,
  lineUpBehind,
  listWaitRows,
  loginKey,
  putWaitRow,
  RESUME_DELAY_MS,
  saveCarryOnEnabled,
} from './store';
import { answered, checkWait, lastTurnMessages, nudgePrefix, turnAnchor } from './view';

/** The plan a turn ran on, as its adapter knows it. */
export type TurnPlan = {
  /** Who was signed in to the login when the turn started; null when the adapter can't tell. */
  account: string | null;
  /** A read of the plan's reset, for a limit whose stream gave none. */
  reset: () => Promise<number | null>;
};

/** How a turn ended, as the turn pipeline reports it at its one convergence point. */
export type SettledTurn = {
  subChatId: string;
  /** The assistant message the turn streamed under. */
  messageId: string;
  /** Null when the turn ended on anything but a usage limit; `perModel` when one model's own window
   * set the reset. */
  limit: { resetsAt: number | null; perModel?: boolean } | null;
  plan?: TurnPlan;
};

/** The newest settle per tab: a slow record for an older turn never overwrites a newer one. */
const latestSettle = new Map<string, number>();
/** The newest record per tab, which may still be reading the plan for its reset. */
const recording = new Map<string, Promise<void>>();
let settleCount = 0;

/** Called at every turn end; never throws, and the teardown never waits on the returned record.
 * A limit records a wait, anything else means the chat moved on. */
export function settleWait(turn: SettledTurn, deps: LimitWaitDeps): Promise<void> {
  const settle = ++settleCount;
  latestSettle.set(turn.subChatId, settle);
  try {
    const db = deps.db();
    if (!turn.limit) {
      if (deleteWaitRow(db, turn.subChatId)) deps.broadcast({ subChatId: turn.subChatId });
      return Promise.resolve();
    }
    const afterId = turnAnchor(lastTurnMessages(db, turn.subChatId), turn.messageId);
    if (afterId) {
      const record = recordLimitHit(turn, afterId, settle, deps).catch((error) => {
        log.warn('[LimitWaits] record failed', error);
      });
      recording.set(turn.subChatId, record);
      return record;
    }
  } catch (error) {
    log.warn('[LimitWaits] settle failed', error);
  }
  return Promise.resolve();
}

type TabChat = NonNullable<ReturnType<typeof chatOfTab>>;

/** When the limit resets, if the provider's capability row says its reset can be trusted. A reset
 * already due cannot start a retry loop (rule from T3 Code's usage-limit recovery). */
async function trustedReset(turn: SettledTurn, chat: TabChat, deps: LimitWaitDeps) {
  if (aiProvider(chat.provider)?.capabilities.features.limitReset !== true) return null;
  const ahead = (at: number | null | undefined) => (at ?? 0) > deps.now() + RESUME_DELAY_MS;
  const streamed = turn.limit?.resetsAt;
  const reported = ahead(streamed) ? streamed : await turn.plan?.reset();
  return ahead(reported) ? (reported ?? null) : null;
}

/** A stop on the wait's own chain (its prompt again, or its Continue nudge) on the same login. */
export function carriesOn(
  previous: LimitWaitRow | undefined,
  limitKey: string,
  afterId: string,
): previous is LimitWaitRow {
  return (
    previous?.limitKey === limitKey &&
    (afterId === previous.afterId || afterId.startsWith(nudgePrefix(previous.messageId)))
  );
}

/** A chain's tries, which count on only while its turns answer nothing before their limit. Tries
 * used up by Frink closing say nothing about the plan, so a limit starts its own. */
function triesUsed(held: LimitWaitRow, messageId: string, db: Db): number {
  if (held.restart) return 0;
  const newTurn = held.messageId !== messageId;
  return newTurn && answered(lastTurnMessages(db, held.subChatId), messageId) ? 0 : held.attempts;
}

/** The chat of a tab that Frink may carry on by itself. */
export function chatToCarryOn(db: Db, subChatId: string) {
  const chat = chatOfTab(db, subChatId);
  // Flow steps keep their own recovery: the task parks and its step offers Continue.
  if (!chat || chat.taskId) return null;
  // The chat that started a sub-agent hears how it ended, and decides.
  return getSubAgentByTab(db, subChatId) ? null : chat;
}

async function recordLimitHit(
  turn: SettledTurn,
  afterId: string,
  settle: number,
  deps: LimitWaitDeps,
): Promise<void> {
  const db = deps.db();
  const chat = chatToCarryOn(db, turn.subChatId);
  if (!chat) return;
  // Read while the turn still runs: once it ends, a reader may drop this row as stale.
  const previous = getWaitRow(db, turn.subChatId);
  const resetsAt = await trustedReset(turn, chat, deps);
  if (latestSettle.get(turn.subChatId) !== settle) return;
  const limitKey = loginKey(chat);
  const { subChatId, messageId } = turn;
  // Read again: a try claimed, or a cancel made, while the plan was read must not be undone.
  const held = getWaitRow(db, subChatId) ?? previous;
  const sameTurn = held?.messageId === messageId;
  const chained = carriesOn(held, limitKey, afterId);
  const attempts = chained ? triesUsed(held, messageId, db) : 0;
  // Carrying a cancelled chat on by hand leaves it cancelled.
  const cancelled = (sameTurn || chained) && held.resetsAt !== null && held.resumeAt === null;
  const resumeAt = resetsAt === null || cancelled ? null : resetsAt + RESUME_DELAY_MS;
  const armed = resumeAt !== null && attempts < MAX_AUTO_CARRY_ONS && carryOnEnabled(db);
  const login = { limitKey, account: turn.plan?.account ?? null };
  const row = { subChatId, provider: chat.provider, ...login, messageId, afterId };
  const state = { resetsAt, resumeAt, armed, attempts, restart: null };
  putWaitRow(db, { ...row, ...state, updatedAt: deps.now() });
  // Only a window the whole login shares holds its other chats; a plan read may be one model's own.
  const loginWide = resetsAt === turn.limit?.resetsAt && !turn.limit.perModel;
  if (resetsAt !== null && loginWide) lineUpBehind(db, login, resetsAt);
  deps.broadcast({ subChatId });
}

/** Whether the tab's next turn belongs to its wait: to carry on, reset, or have its question answered.
 * A message queued after the wait was last written was sent knowing about it, so it is not held. */
export async function tabAwaitsLimit(
  subChatId: string,
  deps: LimitWaitDeps,
  queuedAt = 0,
): Promise<boolean> {
  await recording.get(subChatId);
  const row = getWaitRow(deps.db(), subChatId);
  if (!row || queuedAt > row.updatedAt) return false;
  // The turn now running settles the wait when it ends.
  if (deps.tabBusy(row)) return true;
  const wait = checkWait(row, deps);
  if (!wait) return false;
  if (row.restart?.asking) return true;
  return wait.ownLogin && (row.armed || (row.resetsAt ?? 0) > deps.now());
}

/** The row armed, no sooner than its reset: a time a fresh limit moved it to is kept. */
function rearmed(row: LimitWaitRow, now: number): LimitWaitRow {
  const resumeAt = Math.max(row.resumeAt ?? 0, (row.resetsAt ?? 0) + RESUME_DELAY_MS);
  return { ...row, armed: true, resumeAt, updatedAt: now };
}

/** "Carry on at reset" arms a wait whose reset is still ahead, as a fresh start of the tries, even
 * with the setting off: it is the person's own choice for this chat. "Don't carry on" disarms it
 * and drops its time, so turning the setting on again leaves it cancelled. */
export function setLimitWaitArmed(subChatId: string, armed: boolean, deps: LimitWaitDeps): void {
  const db = deps.db();
  const row = getWaitRow(db, subChatId);
  // A chat on another login now is the person's to carry on, not Frink's to arm.
  if (!row || !checkWait(row, deps)?.ownLogin) return;
  if (!armed) putWaitRow(db, { ...row, armed: false, resumeAt: null, updatedAt: deps.now() });
  else if ((row.resetsAt ?? 0) > deps.now()) {
    putWaitRow(db, { ...rearmed(row, deps.now()), attempts: 0 });
  } else return;
  deps.broadcast({ subChatId });
}

/** Off disarms every wait; on arms each one whose reset is ahead and whose tries are left, except
 * one the person cancelled (it has no time). */
export function setCarryOnEnabled(enabled: boolean, deps: LimitWaitDeps): void {
  const db = deps.db();
  saveCarryOnEnabled(db, enabled);
  const now = deps.now();
  for (const row of listWaitRows(db)) {
    const due =
      row.resumeAt !== null && (row.resetsAt ?? 0) > now && row.attempts < MAX_AUTO_CARRY_ONS;
    if (!enabled) putWaitRow(db, { ...row, armed: false, updatedAt: now });
    else if (due && !row.armed) putWaitRow(db, rearmed(row, now));
  }
  deps.broadcast({});
}
