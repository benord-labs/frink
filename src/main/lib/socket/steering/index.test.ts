import { createMessageProvenance } from '../execution/message-provenance';
import { takeComposerNotes } from '../execution/message-provenance/claude';
import type { Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CodexAppServerClient } from '../../agent-runner/codex/app-server-client';
import {
  __resetCodexLiveTurnsForTest,
  setCodexLiveTurn,
} from '../../agent-runner/codex/codex-live-turn';
import { beginAgentAction, takeOver } from '../../browser/control';
import { stub } from '../../browser/test-stub';
import type { BrowserPage } from '../../browser/types';
import { pendingToolApprovals } from '../../claude/ask-user-question-approval';
import type { UIMessageChunk } from '../../claude/types';
import { __resetSessionsForTest, createSession, getSession } from '../claude-session-registry';
import { createClaudeTurnContext } from '../claude-turn-context';
import { runTurn } from '../execution/claude-session-loop';
import { onLiveChatEvent, OWNER_WROTE, TURN_STEERED } from '../streaming/live-stream/events';
import * as imageParts from '../streaming/image-parts';
import { steerActiveTurn } from './index';

/** The part of a Codex `turn/steer` request these tests read. */
type SteerRequest = {
  input: { type: string; text: string }[];
  additionalContext?: Record<string, { kind: string; value: string }>;
};

const emitted: Array<{ msgId: string }> = [];
const markers: UIMessageChunk[] = [];
vi.mock('./emitter', () => ({
  emitSteerMarker: (
    turn: { msgId: string },
    _chatId: string,
    _subChatId: string,
    chunk: UIMessageChunk,
  ) => {
    emitted.push({ msgId: turn.msgId });
    markers.push(chunk);
  },
}));
vi.mock('../../db', () => ({ getDatabase: () => ({}) }));
vi.mock('../../db/repos/sub-chats', () => ({
  readSubChatRow: () => ({ chatId: 'chat-1' }),
}));

const asQuery = (gen: AsyncGenerator<SDKMessage, void>): Query =>
  Object.assign(gen, {
    interrupt: async () => {},
    setPermissionMode: async () => {},
  }) as unknown as Query;

/** A query that stays mid-turn until `finish()` — models an agent actively working. */
function heldQuery(): { query: Query; finish: () => void } {
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  async function* gen(): AsyncGenerator<SDKMessage, void> {
    yield { type: 'assistant' } as unknown as SDKMessage;
    await gate;
    yield { type: 'result', subtype: 'success' } as unknown as SDKMessage;
  }
  return { query: asQuery(gen()), finish: () => release() };
}

/** Start a turn and leave it in flight. Resolves once the session is actually busy. */
async function startBusyTurn(
  subChatId: string,
): Promise<{ finish: () => void; done: Promise<void> }> {
  const { query, finish } = heldQuery();
  const session = createSession(subChatId, () => query);
  const done = runTurn(session, {} as SDKUserMessage, () => {});
  // Let runTurn set `busy` and pull the first frame before the test steers.
  await vi.waitFor(() => expect(session.busy).toBe(true));
  return { finish, done };
}

type PageState = ReturnType<BrowserPage['state']>;

/** A browser page this sub-chat's agent was using when the user took it over. */
function takenPage(subChatId: string): () => PageState['controller']['kind'] {
  let state = stub<PageState>({ controller: { kind: 'none' }, url: 'http://localhost:3000/' });
  const page = stub<BrowserPage>({
    state: () => state,
    update: (patch) => {
      state = { ...state, ...stub<PageState>({ controller: patch.controller }) };
    },
  });
  const action = beginAgentAction(page, subChatId);
  if ('end' in action) action.end();
  takeOver(page);
  return () => state.controller.kind;
}

/** The tabs Frink was told of a steer in, while `work` ran. */
async function steersHeard(work: () => Promise<void>): Promise<Array<string | null>> {
  const heard: Array<string | null> = [];
  const stop = onLiveChatEvent(({ channel, subChatId }) => {
    if (channel === TURN_STEERED) heard.push(subChatId);
  });
  await work().finally(stop);
  return heard;
}

describe('steerActiveTurn', () => {
  beforeEach(() => {
    __resetSessionsForTest();
    __resetCodexLiveTurnsForTest();
    pendingToolApprovals.clear();
  });
  afterEach(() => {
    pendingToolApprovals.clear();
  });

  it('registers a Flow steer separately and clears pending metadata when the turn ends', async () => {
    const { finish, done } = await startBusyTurn('flow-provenance');
    const live = getSession('flow-provenance')!;
    const turn = createClaudeTurnContext();
    turn.messageProvenance = createMessageProvenance({ source: 'flow', kind: 'message' });
    live.currentTurn = turn;
    expect(await steerActiveTurn('flow-provenance', { text: 'person note' })).toBe('delivered');
    expect(live.pendingDeliveries).toHaveLength(1);
    expect(live.pendingDeliveries[0]?.record).toMatchObject({ source: 'person', kind: 'steer' });
    expect(live.pendingDeliveries[0]?.record.delivery_id).not.toBe(
      turn.messageProvenance.delivery_id,
    );
    finish();
    await done;
    expect(live.pendingDeliveries).toEqual([]);
  });

  it('pushes into the live Claude session without starting a turn', async () => {
    const { finish, done } = await startBusyTurn('c1');
    const session = getSession('c1');
    if (!session) throw new Error('expected a live session for c1');
    const pushSpy = vi.spyOn(session.queue, 'push');

    await expect(steerActiveTurn('c1', { text: 'use the other file' })).resolves.toBe('delivered');

    expect(pushSpy).toHaveBeenCalledTimes(1);
    const pushed = pushSpy.mock.calls[0]?.[0] as SDKUserMessage & { priority?: string };
    // `priority: 'next'` is what makes the CLI splice this into the RUNNING turn rather than
    // interrupt it; `uuid` is the handle cancel_async_message needs to withdraw it.
    expect(pushed.priority).toBe('next');
    expect(pushed.uuid).toBeTruthy();
    expect(pushed.message.content).toBe('use the other file');

    // The turn it steered into is still the same one — steering must never end a turn.
    expect(session.busy).toBe(true);
    finish();
    await done;
  });

  it('queues what a Claude steer’s context tokens mean for the prompt hook', async () => {
    const { finish, done } = await startBusyTurn('c-context');
    const session = getSession('c-context');
    if (!session) throw new Error('expected a live session for c-context');
    const pushSpy = vi.spyOn(session.queue, 'push');

    await steerActiveTurn('c-context', { text: '@[file:editor:a.ts] use this' });

    expect(pushSpy.mock.calls[0]?.[0].message.content).toBe('use this');
    expect(takeComposerNotes(session)).toEqual([
      'The user opened the file a.ts in the IDE. This may or may not be related to the current task.',
    ]);
    finish();
    await done;
  });

  it('steers Codex with the typed text and its notes as host context, and a raw-text marker', async () => {
    const sent: SteerRequest[] = [];
    const markers: UIMessageChunk[] = [];
    const sendRequest = async (_method: string, params: SteerRequest) => sent.push(params);
    // SAFETY: a steer reads only sendRequest from the app-server client.
    const client = { sendRequest } as CodexAppServerClient;
    setCodexLiveTurn('codex-context', {
      client,
      threadId: 'th',
      turnId: 'tn',
      pushChunk: (chunk) => markers.push(chunk),
      hasOpenApproval: () => false,
      commandOutputs: new Map(),
    });

    const holder = takenPage('codex-context');
    const raw = 'read @[file:local:src/a.ts] next';
    await expect(steerActiveTurn('codex-context', { text: raw })).resolves.toBe('delivered');

    expect(sent).toEqual([
      expect.objectContaining({
        input: [{ type: 'text', text: 'read src/a.ts next' }],
        additionalContext: {
          frink_mentioned_paths_1: {
            kind: 'application',
            value: expect.stringMatching(/^The user @-mentioned src\/a\.ts\. /),
          },
        },
      }),
    ]);
    expect(markers).toMatchObject([{ input: { text: raw } }]);
    expect(holder()).toBe('none');
  });

  it('marks the turn it joined as steered, so that turn’s CLI is not kept idle', async () => {
    const { finish, done } = await startBusyTurn('c7');
    const session = getSession('c7');
    if (!session) throw new Error('expected a live session for c7');
    const turn = createClaudeTurnContext();
    session.currentTurn = turn;

    await expect(steerActiveTurn('c7', { text: 'hi' })).resolves.toBe('delivered');

    expect(turn.steered).toBe(true);
    finish();
    await done;
  });

  it('refuses when the session is idle, so the caller queues instead', async () => {
    createSession('c2', () => asQuery((async function* () {})()));
    await expect(steerActiveTurn('c2', { text: 'hi' })).resolves.toBe('not-steerable');
  });

  it('gives the agent back a page the user took only once the message is with it', async () => {
    const { finish, done } = await startBusyTurn('c-page');
    const holder = takenPage('c-page');
    pendingToolApprovals.set('tool-page', { subChatId: 'c-page', resolve: () => {} });
    await expect(steerActiveTurn('c-page', { text: 'go on' })).resolves.toBe('not-steerable');
    expect(holder()).toBe('human');

    pendingToolApprovals.clear();
    await expect(steerActiveTurn('c-page', { text: 'go on' })).resolves.toBe('delivered');
    expect(holder()).toBe('none');
    finish();
    await done;
  });

  it('tells the rest of Frink once the words are with the agent, and only then', async () => {
    const { finish, done } = await startBusyTurn('c-heard');
    const client = stub<CodexAppServerClient>({ sendRequest: vi.fn().mockResolvedValue({}) });
    setCodexLiveTurn('codex-heard', {
      client,
      threadId: 'th',
      turnId: 'tn',
      pushChunk: () => undefined,
      hasOpenApproval: () => false,
      commandOutputs: new Map(),
    });
    const heard = await steersHeard(async () => {
      await steerActiveTurn('ghost', { text: 'hi' });
      await steerActiveTurn('c-heard', { text: 'hi' });
      await steerActiveTurn('codex-heard', { text: 'hi' });
    });
    expect(heard).toEqual(['c-heard', 'codex-heard']);
    finish();
    await done;
  });

  it('says what the owner wrote even when the agent cannot take it', async () => {
    const heard: unknown[] = [];
    const stop = onLiveChatEvent(({ channel, subChatId, wrote }) => {
      if (channel === OWNER_WROTE) heard.push([subChatId, wrote]);
    });
    await steerActiveTurn('ghost', { text: 'No, wait' });
    stop();
    expect(heard).toEqual([['ghost', 'No, wait']]);
  });

  it('refuses when no session exists at all', async () => {
    await expect(steerActiveTurn('ghost', { text: 'hi' })).resolves.toBe('not-steerable');
  });

  it('refuses while a permission prompt is open on that sub-chat', async () => {
    const { finish, done } = await startBusyTurn('c3');
    // A CLI blocked in canUseTool reaches no next model invocation, so a steer could never be read.
    pendingToolApprovals.set('tool-1', { subChatId: 'c3', resolve: () => {} });

    await expect(steerActiveTurn('c3', { text: 'hi' })).resolves.toBe('not-steerable');

    finish();
    await done;
  });

  it('an approval open on a DIFFERENT sub-chat does not block this one', async () => {
    const { finish, done } = await startBusyTurn('c4');
    pendingToolApprovals.set('tool-2', { subChatId: 'someone-else', resolve: () => {} });

    await expect(steerActiveTurn('c4', { text: 'hi' })).resolves.toBe('delivered');

    finish();
    await done;
  });

  // A dropped marker is cosmetic; one attached to a turn the user never steered misreports what the
  // agent was told. The chat lookup is async, so the turn must be pinned before that await.
  it('attributes the marker to the turn that was live when the steer was pushed', async () => {
    emitted.length = 0;
    const { finish, done } = await startBusyTurn('c6');
    const session = getSession('c6');
    if (!session) throw new Error('expected a live session');
    const steeredTurn = { msgId: 'turn-A' } as never;
    session.currentTurn = steeredTurn;

    await expect(steerActiveTurn('c6', { text: 'hi' })).resolves.toBe('delivered');

    expect(emitted).toEqual([{ msgId: 'turn-A' }]);
    finish();
    await done;
  });

  it('keeps the pictures of a steer in the transcript by where they are saved', async () => {
    const saved = vi.spyOn(imageParts, 'savePictures').mockReturnValue(['/chat/one.png']);
    const { finish, done } = await startBusyTurn('c9');
    const session = getSession('c9');
    if (!session) throw new Error('expected a live session');
    session.currentTurn = createClaudeTurnContext();

    const pictures = [{ mediaType: 'image/png', base64Data: 'AAAA' }];
    await steerActiveTurn('c9', { text: 'see here', imageParts: pictures });

    expect(markers.at(-1)).toMatchObject({
      input: { text: 'see here', pictures: ['/chat/one.png'] },
    });
    // Named as the chat's only copy, which the disk sweep does not delete first.
    expect(saved).toHaveBeenCalledWith('c9', pictures, 'steered');
    saved.mockRestore();
    finish();
    await done;
  });

  it('drops the marker when the steered turn is replaced during the chat lookup', async () => {
    emitted.length = 0;
    const { finish, done } = await startBusyTurn('c7');
    const session = getSession('c7');
    if (!session) throw new Error('expected a live session');
    session.currentTurn = { msgId: 'turn-A' } as never;

    const pending = steerActiveTurn('c7', { text: 'hi' });
    // The turn ends and the next one starts while the chat lookup is still resolving.
    session.currentTurn = { msgId: 'turn-B' } as never;
    await expect(pending).resolves.toBe('delivered');

    expect(emitted).toEqual([]);
    finish();
    await done;
  });

  // A turn's end clears `busy` but leaves `currentTurn` set, so an identity-only guard would
  // still match the turn that just ended and append the marker to a finalized message.
  it('drops the marker when the steered turn finished during the chat lookup', async () => {
    emitted.length = 0;
    const { finish, done } = await startBusyTurn('c8');
    const session = getSession('c8');
    if (!session) throw new Error('expected a live session');
    const steeredTurn = { msgId: 'turn-A' } as never;
    session.currentTurn = steeredTurn;

    const pending = steerActiveTurn('c8', { text: 'hi' });
    // Turn ends: busy clears, but currentTurn deliberately still points at it.
    session.busy = false;
    await expect(pending).resolves.toBe('delivered');

    expect(emitted).toEqual([]);
    finish();
    await done;
  });

  // A claimed idle session is busy while its permission-mode reconcile awaits, before its prompt is
  // pushed; a steer in that gap would reach the CLI ahead of the prompt it refers to.
  it('refuses while the turn it would join has not pushed its prompt yet', async () => {
    const { query, finish } = heldQuery();
    const session = createSession('c9', () => query);
    const pushSpy = vi.spyOn(session.queue, 'push');
    let reconcile!: (ok: boolean) => void;
    const reconciled = new Promise<boolean>((r) => {
      reconcile = r;
    });
    const prompt = {} as SDKUserMessage;
    const done = runTurn(
      session,
      prompt,
      () => {},
      () => reconciled,
    );

    expect(session.busy).toBe(true);
    await expect(steerActiveTurn('c9', { text: 'hi' })).resolves.toBe('not-steerable');

    reconcile(true);
    await vi.waitFor(() => expect(pushSpy).toHaveBeenCalledTimes(1));
    expect(pushSpy.mock.calls[0]?.[0]).toBe(prompt);
    finish();
    await done;
  });
});
