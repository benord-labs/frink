import { and, between, eq, isNotNull } from 'drizzle-orm';
import { TERMINAL_TOOL_PART_STATES } from '../../../shared/types/assistant-message';
import { MAX_AUTO_CARRY_ONS } from '../../../shared/types/limit-wait';
import { limitWaits, openTurns } from '../db/schema/limit-waits';
import { carriesOn, chatToCarryOn } from './record';
import {
  carryOnEnabled,
  chatOfTab,
  type Db,
  getWaitRow,
  type LimitWaitDeps,
  type LimitWaitRow,
  loginKey,
  MAX_OVERDUE_MS,
  putWaitRow,
} from './store';
import { lastTurnMessages, turnAnchor } from './view';

/** Just under the loop's first pass, a minute after launch: time to cancel. A crash can leave a
 * command running for longer than that, so the prompt has the agent look before it repeats one. */
const RESTART_DELAY_MS = 55_000;
/** A try that ran longer than this did not crash Frink, so its tries start over. */
const QUICK_DEATH_MS = 5 * 60_000;

/** Parts that never get a result: a thought, and a message the person added while the turn ran. */
const NOT_ACTIONS: ReadonlySet<string> = new Set(['tool-Thinking', 'tool-Steer']);

/** Whether the reply holds an action with no result: work a chat woke up to was cut off in it. */
function cutDuringAction(messages: ReturnType<typeof lastTurnMessages>, messageId: string) {
  // SAFETY: persisted parts are UI message parts, and a tool part's `state` says how far it got.
  const parts = (messages.find(({ id }) => id === messageId)?.parts ?? []) as Array<{
    type: string;
    state?: string;
  }>;
  return parts.some(
    ({ type, state }) =>
      type.startsWith('tool-') &&
      !NOT_ACTIONS.has(type) &&
      !TERMINAL_TOOL_PART_STATES.has(state ?? ''),
  );
}

type OpenTurnRow = typeof openTurns.$inferSelect;

/** The tries already used on a chat that keeps closing Frink soon after it is carried on. */
function quickDeaths(
  turn: OpenTurnRow,
  held: LimitWaitRow | undefined,
  limitKey: string,
  afterId: string,
) {
  const diedQuickly = turn.seenAt - turn.startedAt < QUICK_DEATH_MS;
  return held?.restart && diedQuickly && carriesOn(held, limitKey, afterId) ? held.attempts : 0;
}

/** The wait a chat cut off by Frink closing starts with, or null when it is not Frink's to carry
 * on: gone, archived, moved on, run by a task or another chat, or waiting for its usage limit. */
function cutOffWait(db: Db, turn: OpenTurnRow, now: number): LimitWaitRow | null {
  const { subChatId, messageId, asking } = turn;
  const chat = chatToCarryOn(db, subChatId);
  if (!chat || chat.archivedAt) return null;
  const messages = lastTurnMessages(db, subChatId);
  const afterId = turnAnchor(messages, messageId);
  const held = getWaitRow(db, subChatId);
  if (!afterId || (held?.messageId === messageId && !held.restart)) return null;
  const limitKey = loginKey(chat);
  const attempts = quickDeaths(turn, held, limitKey, afterId);
  // A question waits for the person: the agent must not be sent past it unanswered.
  const armed =
    !asking &&
    now - turn.seenAt <= MAX_OVERDUE_MS &&
    attempts < MAX_AUTO_CARRY_ONS &&
    carryOnEnabled(db);
  const midTurn = turn.running || cutDuringAction(messages, messageId);
  return {
    subChatId,
    provider: chat.provider,
    limitKey,
    account: null,
    messageId,
    afterId,
    resetsAt: null,
    resumeAt: armed ? now + RESTART_DELAY_MS : null,
    armed,
    attempts,
    updatedAt: now,
    restart: { midTurn, asking, background: turn.background ?? [] },
  };
}

/** Turns what the last close cut off into waits that carry on in about a minute. Runs once, before
 * any turn can start. Chats an earlier launch had no time to start get their minute again. */
export function restoreCutOffChats(deps: Pick<LimitWaitDeps, 'db' | 'now'>): void {
  const db = deps.db();
  const now = deps.now();
  const resumeAt = now + RESTART_DELAY_MS;
  db.transaction(() => {
    const due = between(limitWaits.resumeAt, now - MAX_OVERDUE_MS, resumeAt);
    db.update(limitWaits)
      .set({ resumeAt })
      .where(and(isNotNull(limitWaits.restart), eq(limitWaits.armed, true), due))
      .run();
    for (const turn of db.select().from(openTurns).all()) {
      const wait = cutOffWait(db, turn, now);
      if (wait) putWaitRow(db, wait);
    }
    db.delete(openTurns).run();
  });
}
