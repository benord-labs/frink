import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TALK_STATE, type TalkSetup } from '../../../../shared/types/talk';
import type { DownloadState, VoiceEngine } from '../../../../shared/types/voice';
import * as database from '../../db';
import { freshDb } from '../../db/test-utils/fresh-db';
import { createTalk } from '.';
import type { BrainEvents } from './brain';
import { endTalk, isTalking } from './current';
import type { ConversationDeps } from './conversation';
import { fakeChats } from './test-utils';
import type { ToolDeps } from './tools';

const missing: DownloadState = { kind: 'missing', size: 200 };
const ready: DownloadState = { kind: 'ready', size: 200 };

type World = {
  hearing: DownloadState;
  hasLogin: boolean;
  isShown: boolean;
  engine: VoiceEngine | null;
};

function setup() {
  const { sources, hands } = fakeChats();
  const world: World = { hearing: ready, hasLogin: true, isShown: true, engine: null };
  const ear = {
    install: { state: () => world.hearing },
    start: vi.fn<ConversationDeps['ear']['start']>(async () => 'started'),
    session: () => null,
  };
  const opened: Array<BrainEvents & Pick<ToolDeps, 'acts'>> = [];
  const close = vi.fn();
  const started = vi.fn();
  const window = { isOpen: () => true, send: vi.fn() };
  const talk = createTalk({
    ear: () => ear,
    voice: {
      keepWarm: () => () => undefined,
      speak: () => false,
      stop: () => undefined,
      state: () => missing,
      engine: () => world.engine,
    },
    hasLogin: async () => world.hasLogin,
    openBrain(events, { acts }) {
      opened.push({ ...events, acts });
      return { warm: () => undefined, ask: () => undefined, interrupt: () => undefined, close };
    },
    chats: sources,
    hands,
    news: {
      onCompletion: () => () => undefined,
      live: () => ({ permissions: [], questions: [], working: [] }),
      isBusy: () => false,
      hasFailed: () => false,
      waitOf: async () => null,
    },
    rowOfTab: async () => null,
    readAnswer: async () => null,
    open: () => undefined,
    isPanelShown: () => world.isShown,
    hide: () => undefined,
    started,
    notify: () => undefined,
  });
  return { talk, world, hands, ear, opened, close, started, window };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(database, 'getDatabase').mockReturnValue(freshDb());
});
afterEach(() => {
  endTalk();
  vi.restoreAllMocks();
});

it('starts nothing before the person has agreed and everything is there', async () => {
  const { talk, world, opened, window } = setup();
  expect(await talk.setup()).toEqual({
    accepted: false,
    hearing: ready,
    voice: missing,
    hasLogin: true,
  } satisfies TalkSetup);
  expect(await talk.start(1, window)).toBe(false);
  talk.accept();
  world.hearing = missing;
  expect(await talk.start(1, window)).toBe(false);
  Object.assign(world, { hearing: ready, hasLogin: false });
  expect(await talk.start(1, window)).toBe(false);
  // The panel was closed while Frink was still looking.
  Object.assign(world, { hasLogin: true, isShown: false });
  expect(await talk.start(1, window)).toBe(false);
  expect(opened).toHaveLength(0);
  expect(window.send).not.toHaveBeenCalled();
  expect(isTalking()).toBe(false);
});

it('has one conversation at a time, until the panel goes away', async () => {
  const { talk, world, ear, opened, close, started, window } = setup();
  talk.accept();
  expect(await talk.start(1, window)).toBe(true);
  // Told over the one channel, so nothing older can arrive after it.
  const opening = expect.objectContaining({ phase: 'starting', microphone: null });
  expect(window.send.mock.calls[0]).toEqual([TALK_STATE, opening]);
  await vi.advanceTimersByTimeAsync(0);
  world.hasLogin = false;
  expect(await talk.start(1, window)).toBe(true);
  world.hasLogin = true;
  expect(window.send).toHaveBeenLastCalledWith(
    TALK_STATE,
    expect.objectContaining({ microphone: expect.any(String) }),
  );
  expect(ear.start).toHaveBeenCalledExactlyOnceWith(
    { id: expect.any(String), senderId: 1, quick: true },
    expect.any(Function),
  );
  expect(isTalking()).toBe(true);
  // Once, and not again for a conversation that goes on: it silences what is being read aloud.
  expect(started).toHaveBeenCalledOnce();
  endTalk();
  expect(close).toHaveBeenCalledOnce();
  expect(isTalking()).toBe(false);
  await talk.start(1, window);
  expect(opened).toHaveLength(2);
});

it('lets the panel close by itself after a problem, and starts again on request', async () => {
  const { talk, opened, window } = setup();
  talk.accept();
  await talk.start(1, window);
  opened[0].problem('offline');
  expect(isTalking()).toBe(false);
  expect(window.send).toHaveBeenLastCalledWith(
    TALK_STATE,
    expect.objectContaining({ phase: 'ended', problem: expect.objectContaining({ fix: 'retry' }) }),
  );
  expect(await talk.start(1, window)).toBe(true);
  expect(window.send).toHaveBeenLastCalledWith(
    TALK_STATE,
    expect.objectContaining({ phase: 'starting', problem: null }),
  );
});

it('shows the new conversation, not what is still sent for the one before', async () => {
  const { talk, opened, window } = setup();
  talk.accept();
  await talk.start(1, window);
  await vi.advanceTimersByTimeAsync(0);
  opened[0].acts.heard('Tell payments Postgres.');
  await opened[0].acts.send(1, 'Postgres');
  opened[0].problem('offline');
  await talk.start(1, window);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(window.send).not.toHaveBeenLastCalledWith(
    TALK_STATE,
    expect.objectContaining({ phase: 'ended' }),
  );
});

it.each(['the button', 'the voice'])(
  'takes back by %s what still waits from the conversation before',
  async (how) => {
    const { talk, hands, ear, opened, window } = setup();
    talk.accept();
    await talk.start(1, window);
    await vi.advanceTimersByTimeAsync(0);
    opened[0].acts.heard('Tell payments Postgres.');
    await opened[0].acts.send(1, 'Postgres');
    opened[0].problem('offline');
    await talk.start(1, window);
    await vi.advanceTimersByTimeAsync(0);
    const [line] = talk.current()?.state().lines ?? [];
    expect(line).toMatchObject({ text: 'Postgres', state: 'held' });

    if (how === 'the button') talk.current()?.undo(line.id);
    else {
      talk.current()?.hears();
      ear.start.mock.calls[1][1]({ kind: 'speech' });
      ear.start.mock.calls[1][1]({ kind: 'live', text: 'no wait' });
    }
    expect(window.send).toHaveBeenLastCalledWith(
      TALK_STATE,
      expect.objectContaining({ lines: [expect.objectContaining({ state: 'undone' })] }),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(hands.answer).not.toHaveBeenCalled();
    // What is over by then stays with the conversation it was said in.
    endTalk();
    await talk.start(1, window);
    expect(talk.current()?.state().lines).toEqual([]);
  },
);

it('lets the microphone go for something being read aloud, and says why', async () => {
  const { talk, window } = setup();
  talk.accept();
  await talk.start(1, window);
  await vi.advanceTimersByTimeAsync(0);
  expect(talk.current()?.state().microphone).not.toBeNull();
  talk.giveWay();
  expect(isTalking()).toBe(false);
  expect(window.send).toHaveBeenLastCalledWith(
    TALK_STATE,
    expect.objectContaining({
      phase: 'ended',
      microphone: null,
      problem: { text: expect.stringMatching(/read aloud/), fix: 'retry' },
    }),
  );
});

it('says when what Frink says goes to ElevenLabs, whatever has been downloaded', async () => {
  const { talk, world } = setup();
  world.engine = 'elevenlabs';
  expect((await talk.setup()).voice).toEqual({ kind: 'elevenlabs' });
});
