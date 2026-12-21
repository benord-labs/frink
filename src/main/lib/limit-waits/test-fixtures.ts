import { eq } from 'drizzle-orm';
import type { LimitWaitsChangedPayload } from '../../../shared/types/limit-wait';
import { createSubChat, updateSubChatMessages } from '../db/repos/sub-chats';
import * as schema from '../db/schema';
import { freshDb } from '../db/test-utils/fresh-db';
import type { sendMessage } from '../socket/client';
import type { LoopDeps } from './loop';
import type { TurnPlan } from './record';
import type { Db } from './store';

export const NOW = 1_800_000_000_000;
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

type TabOptions = {
  provider?: string;
  taskId?: string;
  sessionId?: string | null;
  /** The failed reply's parts; null when the turn saved no reply. */
  answer?: unknown[] | null;
};

type World = {
  db: Db;
  sent: Array<Parameters<typeof sendMessage>[0]>;
  broadcasts: LimitWaitsChangedPayload[];
  awake: boolean[];
  clock: number;
  /** What the next send throws, as a busy chat or a window not ready would. */
  sendError: Error | null;
  ready: boolean;
  /** Who is signed in to the computer's own login now. */
  account: string | undefined;
  /** The assistant message of a turn running in the tab, if any. */
  running: string | null;
};

/** A world of chat tabs and the effects the limit-wait steps have on it, with a movable clock. */
export function limitWaitWorld() {
  const db: Db = freshDb();
  const sent: Array<Parameters<typeof sendMessage>[0]> = [];
  const broadcasts: LimitWaitsChangedPayload[] = [];
  const awake: boolean[] = [];
  const world: World = {
    db,
    sent,
    broadcasts,
    awake,
    clock: NOW,
    sendError: null,
    ready: true,
    account: 'first',
    running: null,
  };
  const deps: LoopDeps = {
    db: () => db,
    now: () => world.clock,
    broadcast: (payload) => broadcasts.push(payload),
    tabBusy: (row) => world.running !== null && world.running !== row.messageId,
    send: async (payload, options) => {
      if (world.sendError) throw world.sendError;
      await options?.beforeSend?.();
      sent.push(payload);
    },
    report: () => {},
    executionReady: () => world.ready,
    keepAwake: (active) => awake.push(active),
    liveAccount: () => world.account,
    lastStart: new Map(),
  };

  /** A tab whose last turn (prompt `p-<id>`, reply `a-<id>`) is the newest in its transcript. */
  async function tab(id: string, options: TabOptions = {}): Promise<void> {
    const chatId = `chat-${id}`;
    const { provider = 'claude-code', taskId = null, sessionId = 'session', answer = [] } = options;
    await db.insert(schema.chats).values({ id: chatId, provider, taskId });
    const prompt = { id: `p-${id}`, role: 'user', parts: [{ type: 'text', text: 'Write it' }] };
    const reply = { id: `a-${id}`, role: 'assistant', parts: answer };
    const messages = answer === null ? [prompt] : [prompt, reply];
    await createSubChat(db, { id, chatId, sessionId, messages: JSON.stringify(messages) });
  }

  return { world, deps, tab };
}

/** The plan part of a settled turn: its reset read, and who was signed in when it started. */
export const plan = (
  reset: TurnPlan['reset'] = async () => null,
  account: string | null = null,
) => ({
  plan: { account, reset },
});

/** A tab's chat moved to another login, as a header switch to another provider leaves it. */
export function switchLogin(db: Db, id: string, provider = 'codex'): void {
  db.update(schema.chats)
    .set({ provider })
    .where(eq(schema.chats.id, `chat-${id}`))
    .run();
  db.update(schema.subChats).set({ sessionId: null }).where(eq(schema.subChats.id, id)).run();
}

/** A tab rolled back to before its first prompt. */
export async function rollBack(db: Db, id: string): Promise<void> {
  await updateSubChatMessages(db, id, () => []);
}

/** How the view reads: keep-awake on, with a window ready to run a turn. */
export const VIEW = { keepAwake: true, executionReady: true };

/** Parts of a reply that did some work before the limit notice. */
export const WORKED = [
  { type: 'text', text: 'Starting on the release notes.' },
  { type: 'text', text: "You've hit your limit · resets 3pm" },
];
/** A reply that is only the limit notice: the provider never answered the prompt. */
export const NOTICE_ONLY = [{ type: 'text', text: "You've hit your limit · resets 3pm" }];
