import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TalkState } from '../../../../shared/types/talk';
import type { VoiceEnd } from '../../../../shared/types/voice';
import type { Heard, ListeningStart } from '../../../../shared/types/voice/listening';
import { BRIEF_UNDO_MS } from '../../../../shared/types/brief';
import { MobileApiError } from '../../mobile/domain/errors';
import type { OpenTab } from '../gather';
import type { Brain, BrainEvents } from './brain';
import { type ConversationDeps, openConversation } from './conversation';
import { createHeld } from './acts';
import { asks, DOCS, fakeChats, LOGIN, PAYMENTS, SEARCH } from './test-utils';
import type { ToolDeps } from './tools';

type Reading = {
  id: string;
  sentences: string[];
  chunk: () => void;
  end: (end: Omit<VoiceEnd, 'id'>) => void;
};
type Tools = Omit<ToolDeps, 'guard'>;

type SetupOptions = {
  hasVoice?: boolean;
  started?: ListeningStart;
  /** The person has yet to allow the microphone. */
  allowed?: Promise<void>;
};

/** A conversation about made-up chats. The test speaks, and answers as Claude would. */
async function setup({ hasVoice = true, started = 'started', allowed }: SetupOptions = {}) {
  const { world, sources, hands } = fakeChats();
  let hear: (heard: Heard) => void = () => {};
  const session = { hurry: vi.fn(), cancel: vi.fn() };
  const ear = {
    start: vi.fn<ConversationDeps['ear']['start']>(async (_request, onHeard) => {
      hear = onHeard;
      await allowed;
      return started;
    }),
    session: () => session,
  };
  const readings: Reading[] = [];
  const released = vi.fn();
  const asked: string[] = [];
  let claude: (BrainEvents & Tools) | undefined;
  const brain = {
    warm: vi.fn(),
    ask: vi.fn<Brain['ask']>((message) => {
      void message(false).then((text) => asked.push(text));
    }),
    interrupt: vi.fn(),
    close: vi.fn(),
  };
  const completions = new Set<(event: { subChatId: string }) => void>();
  const states: TalkState[] = [];
  let failed = false;
  const live: ReturnType<ConversationDeps['news']['live']> = {
    permissions: [],
    questions: [],
    working: [],
  };
  const deps = {
    ear,
    senderId: 1,
    voice: {
      keepWarm: () => released,
      speak: ((id, sentences, listener) => {
        if (!hasVoice) return false;
        const reading: Reading = {
          id,
          sentences: [],
          chunk: () =>
            listener.chunk({ id, index: 0, sampleRate: 1, speed: 1, pcm: new ArrayBuffer(0) }),
          end: ({ error }) => listener.end({ id, error }),
        };
        readings.push(reading);
        void (async () => {
          for await (const sentence of sentences) reading.sentences.push(sentence);
        })();
        return true;
      }) satisfies ConversationDeps['voice']['speak'],
      stop: vi.fn(),
    },
    openBrain: (events: BrainEvents, tools: Tools) => {
      claude = { ...events, ...tools };
      return brain;
    },
    chats: sources,
    hands,
    held: createHeld(hands),
    news: {
      onCompletion(listener: (event: { subChatId: string }) => void) {
        completions.add(listener);
        return () => completions.delete(listener);
      },
      live: () => live,
      isBusy: () => false,
      hasFailed: () => failed,
      waitOf: async (id: string) => world.waits.get(id) ?? null,
    },
    rowOfTab: vi.fn<ConversationDeps['rowOfTab']>(async () => null),
    readAnswer: vi.fn<ConversationDeps['readAnswer']>(async () => null),
    open: vi.fn(),
    isShown: () => true,
    show: (state: TalkState) => states.push(state),
    play: vi.fn(),
    hide: vi.fn(),
    notify: vi.fn(),
  };
  const talk = openConversation(deps);
  if (!claude) throw new Error('The conversation opened no Claude.');
  const { acts, sentence, replied, problem } = claude;
  const soon = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  await soon();
  if (!allowed) talk.hears();
  return {
    talk,
    world,
    hands,
    ear,
    session,
    heard: (event: Heard) => hear(event),
    readings,
    released,
    asked,
    acts,
    sentence,
    replied,
    problem,
    brain,
    deps,
    live,
    states,
    soon,
    last: () => states[states.length - 1],
    /** A chat's turn ends with an error, as one that meets its usage limit does. */
    async fails({ chatId, id: subChatId }: OpenTab) {
      live.working = [{ chatId, subChatId, held: false, activity: '' }];
      await soon(2_000);
      failed = true;
      live.working = [];
      await soon(4_000);
    },
    complete: (subChatId: string) => {
      for (const listener of completions) listener({ subChatId });
    },
    /** Says a whole thought. */
    async says(text: string) {
      hear({ kind: 'speech' });
      hear({ kind: 'final', text, more: false });
      await soon();
    },
    /** Claude's whole answer, one sentence at a time. */
    async replies(...sentences: string[]) {
      for (const text of sentences) sentence(text);
      replied();
      await soon();
    },
    /** The panel has played everything the voice was given. */
    async plays() {
      const reading = readings[readings.length - 1];
      for (const [index] of reading.sentences.entries()) talk.played(reading.id, index);
      await soon();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

describe('a conversation', () => {
  it('sends the chats and the words, and reads the answer out in one request', async () => {
    const talk = await setup();
    await talk.says('What needs me?');
    expect(talk.asked[0]).toMatch(
      /^<chats>\n1\. Payments API.*<\/chats>\n<person>What needs me\?<\/person>$/s,
    );
    expect(talk.last()).toMatchObject({ phase: 'thinking' });
    await talk.replies('Two chats need you.', 'Payments asks which database.');
    expect(talk.readings).toHaveLength(1);
    expect(talk.readings[0].sentences).toHaveLength(2);
    expect(talk.last()).toMatchObject({
      phase: 'speaking',
      speech: talk.readings[0].id,
      caption: { who: 'frink', text: 'Two chats need you.' },
    });
    talk.talk.played(talk.readings[0].id, 0);
    expect(talk.last().caption?.text).toBe('Payments asks which database.');
    talk.talk.played(talk.readings[0].id, 1);
    expect(talk.last().phase).toBe('listening');
  });

  it('says it is still getting ready until the model that hears has opened', async () => {
    const talk = await setup();
    expect(talk.last()).toMatchObject({ phase: 'listening', doing: 'Getting ready' });
    talk.heard({ kind: 'opened' });
    expect(talk.last().doing).toBeNull();
  });

  it('puts a long thought back together from its parts', async () => {
    const talk = await setup();
    talk.heard({ kind: 'speech' });
    talk.heard({ kind: 'final', text: 'Tell payments to use', more: true });
    talk.heard({ kind: 'live', text: 'Postgres' });
    expect(talk.last().caption?.text).toBe('Tell payments to use Postgres');
    talk.heard({ kind: 'final', text: 'Postgres for now.', more: false });
    await talk.soon();
    expect(talk.asked[0]).toContain('<person>Tell payments to use Postgres for now.</person>');
  });

  it('goes quiet at once when interrupted, and tells Claude what was not heard', async () => {
    const talk = await setup();
    await talk.says('What needs me?');
    await talk.replies('Two chats need you.', 'Payments asks which database.');
    talk.talk.played(talk.readings[0].id, 0);
    talk.heard({ kind: 'speech' });
    expect(talk.last().phase).toBe('paused');
    talk.heard({ kind: 'live', text: 'tell payments' });
    expect(talk.deps.voice.stop).toHaveBeenCalledWith(talk.readings[0].id);
    expect(talk.last()).toMatchObject({ phase: 'listening', speech: null });
    talk.heard({ kind: 'final', text: 'Tell payments Postgres.', more: false });
    await talk.soon();
    expect(talk.asked[1]).toContain(
      '<since>\nFrink was cut off after saying: Two chats need you.\n</since>',
    );
  });

  it('shows every answer, for long enough to read, when there is no voice', async () => {
    const talk = await setup({ hasVoice: false });
    await talk.says('What needs me?');
    await talk.replies('Two chats need you.', 'Payments asks which database.');
    expect(talk.last()).toMatchObject({
      phase: 'speaking',
      speech: null,
      notice: expect.stringMatching(/no voice yet/),
    });
    await talk.soon(2_000);
    expect(talk.last().caption?.text).toBe('Payments asks which database.');
    await talk.soon(2_500);
    expect(talk.last().phase).toBe('listening');
  });

  it('carries on in writing when it loses the voice part-way, and speaks the next answer', async () => {
    const talk = await setup();
    await talk.says('What needs me?');
    await talk.replies('Two chats need you.', 'Payments asks which database.');
    // As when the person has something else read aloud: no failure, but the voice is gone.
    talk.readings[0].end({ error: null });
    expect(talk.last()).toMatchObject({ speech: null, notice: expect.stringMatching(/voice/) });
    await talk.soon(5_000);
    expect(talk.last().phase).toBe('listening');
    await talk.says('And docs?');
    await talk.replies('Docs is waiting for you.');
    expect(talk.readings[1].sentences).toEqual(['Docs is waiting for you.']);
    talk.readings[1].chunk();
    expect(talk.last()).toMatchObject({ speech: talk.readings[1].id, notice: null });
  });
});

describe('acting', () => {
  it('asks out loud, and sends on a spoken yes', async () => {
    const talk = await setup();
    await talk.says('Tell payments what you think.');
    await talk.acts.send(1, 'Use SQLite for now');
    await talk.replies();
    expect(talk.last().ask).toMatchObject({ kind: 'send', chat: PAYMENTS.chat });
    await talk.plays();
    await talk.soon(1_000);
    await talk.says('Yes.');
    expect(talk.last().ask).toBeNull();
    expect(talk.last().caption?.text).toBe('Okay.');
    await talk.plays();
    await talk.soon(BRIEF_UNDO_MS);
    expect(talk.hands.answer).toHaveBeenCalledOnce();
  });

  /** Frink has just asked whether it may send this to payments. */
  const asked = async () => {
    const talk = await setup();
    await talk.says('Tell payments what you think.');
    await talk.acts.send(1, 'Use SQLite for now');
    await talk.replies();
    await talk.plays();
    await talk.soon(1_000);
    return talk;
  };
  const works = 'Yes, that works for me.';

  it('sends on a yes in other words, read against what would be sent', async () => {
    const talk = await asked();
    talk.deps.readAnswer.mockResolvedValueOnce(true);
    await talk.says(works);
    expect(talk.deps.readAnswer).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: 'send', chat: PAYMENTS.chat, text: 'Use SQLite for now' }),
      works,
    );
    await talk.plays();
    await talk.soon(BRIEF_UNDO_MS);
    expect(talk.hands.answer).toHaveBeenCalledOnce();
  });

  it('sends nothing when the words could not be read, and answers them', async () => {
    const talk = await asked();
    talk.deps.readAnswer.mockRejectedValueOnce(new Error('offline'));
    await talk.says(works);
    await talk.soon(BRIEF_UNDO_MS + 1_000);
    expect(talk.hands.answer).not.toHaveBeenCalled();
    expect(talk.asked.at(-1)).toContain(`<person>${works}</person>`);
  });

  it('does not take a late reading for an answer to the next question', async () => {
    const talk = await asked();
    await talk.acts.send(2, 'Ship it');
    let finish = (_yes: boolean): void => undefined;
    talk.deps.readAnswer.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await talk.says(works);
    talk.talk.confirm(talk.last().ask?.id ?? '', false);
    await talk.soon();
    await talk.plays();
    await talk.soon(1_000);
    const next = talk.last().ask;
    expect(next).toMatchObject({ text: 'Ship it' });
    talk.deps.readAnswer.mockReturnValueOnce(new Promise(() => undefined));
    await talk.says(works);
    finish(true);
    await talk.soon();
    expect(talk.last().ask).toEqual(next);
  });

  it('asks for no reading of a plain yes, or when nothing is asked', async () => {
    const talk = await asked();
    await talk.says('Yes.');
    await talk.plays();
    await talk.soon(1_000);
    await talk.says(works);
    expect(talk.deps.readAnswer).not.toHaveBeenCalled();
  });

  it('sends nothing on a no, and tells Claude so', async () => {
    const talk = await setup();
    await talk.says('Tell payments what you think.');
    await talk.acts.send(1, 'Use SQLite for now');
    await talk.replies();
    const { ask } = talk.last();
    talk.talk.confirm('another question', true);
    talk.talk.confirm(ask?.id ?? '', false);
    await talk.soon();
    expect(talk.last()).toMatchObject({ ask: null, caption: { text: 'Okay, not sent.' } });
    await talk.plays();
    await talk.soon(BRIEF_UNDO_MS + 1_000);
    expect(talk.hands.answer).not.toHaveBeenCalled();
    await talk.says('What needs me?');
    expect(talk.asked.at(-1)).toContain('They did not say yes, so Payments API got nothing.');
  });

  it('never puts an order together from two thoughts', async () => {
    const talk = await setup();
    await talk.says('Tell payments');
    await talk.says('drop the old table');
    await talk.acts.send(1, 'drop the old table');
    expect(talk.last().ask).toMatchObject({ chat: PAYMENTS.chat, text: 'drop the old table' });
  });

  it('takes a message back on "no wait"', async () => {
    const talk = await setup();
    await talk.says('Tell payments Postgres.');
    await talk.acts.send(1, 'Postgres');
    await talk.replies('Going in a moment.');
    talk.heard({ kind: 'speech' });
    talk.heard({ kind: 'live', text: 'no wait' });
    expect(talk.last().lines).toMatchObject([{ state: 'undone' }]);
    expect(talk.last().caption?.text).toBe('Taken back.');
    talk.heard({ kind: 'final', text: 'No, wait.', more: false });
    await talk.soon(BRIEF_UNDO_MS);
    expect(talk.hands.answer).not.toHaveBeenCalled();
  });

  it('keeps a message back while Claude is still answering what may change it', async () => {
    const talk = await setup();
    await talk.says('Tell payments Postgres.');
    await talk.acts.send(1, 'Postgres');
    await talk.replies('Going in a moment.');
    await talk.plays();
    await talk.soon(3_000);
    await talk.says('Actually, make that SQLite.');
    await talk.soon(BRIEF_UNDO_MS);
    talk.sentence('Okay, I will change that.');
    await talk.soon(1_000);
    expect(talk.last().phase).toBe('speaking');
    expect(talk.acts.retract(1)).toBe('Taken back: 1.');
    talk.replied();
    await talk.soon(BRIEF_UNDO_MS + 1_000);
    expect(talk.hands.answer).not.toHaveBeenCalled();
  });

  it('tells Claude what was undone by hand', async () => {
    const talk = await setup();
    await talk.says('Tell payments Postgres.');
    await talk.acts.send(1, 'Postgres');
    await talk.replies('Going in a moment.');
    talk.talk.undo(talk.last().lines[0].id);
    await talk.plays();
    await talk.soon(1_000);
    await talk.says('Did you tell payments?');
    expect(talk.asked.at(-1)).toContain('They took back the message to Payments API.');
  });

  it('tells Claude again what it may not have heard before they spoke on', async () => {
    const talk = await setup();
    await talk.says('Tell payments Postgres.');
    await talk.acts.send(1, 'Postgres');
    await talk.replies('Going in a moment.');
    talk.talk.undo(talk.last().lines[0].id);
    await talk.plays();
    await talk.soon(1_000);
    await talk.says('Did you tell');
    await talk.says('payments?');
    expect(talk.asked.at(-1)).toContain('They took back the message');
    await talk.replies('No.');
    await talk.plays();
    await talk.soon(1_000);
    await talk.says('What needs me?');
    expect(talk.asked.at(-1)).not.toContain('They took back the message');
  });

  it('still shows what becomes of a message after it ended on a problem', async () => {
    const talk = await setup();
    await talk.says('Tell payments Postgres.');
    await talk.acts.send(1, 'Postgres');
    talk.problem('offline');
    expect(talk.last()).toMatchObject({ phase: 'ended', lines: [{ state: 'held' }] });
    await talk.soon(BRIEF_UNDO_MS);
    expect(talk.last()).toMatchObject({ phase: 'ended', lines: [{ state: 'sent' }] });
  });

  it('sends nothing that was still being checked when they quiet it', async () => {
    const talk = await setup();
    let look = () => {};
    talk.hands.check.mockImplementationOnce(
      () => new Promise((resolve) => (look = () => resolve(null))),
    );
    await talk.says('Tell search to use the cache.');
    const sending = talk.acts.send(3, 'use the cache');
    talk.sentence('I will tell search.');
    talk.talk.press();
    look();
    expect(await sending).toMatch(/moved on/);
    expect(talk.last().lines).toEqual([]);
  });

  it('says when an undo comes too late', async () => {
    const talk = await setup();
    talk.hands.message.mockReturnValue(new Promise(() => {}));
    await talk.says('Tell search to use the cache.');
    await talk.acts.send(3, 'use the cache');
    await talk.replies('Going in a moment.');
    await talk.plays();
    await talk.soon(BRIEF_UNDO_MS + 1_000);
    await talk.says('Undo that.');
    expect(talk.last().caption?.text).toBe('Too late, it has gone.');
  });

  it('asks before it sends an option it may have heard itself say', async () => {
    const talk = await setup();
    await talk.says('What needs me?');
    await talk.replies('Payments asks Postgres or SQLite?');
    await talk.says('Postgres.');
    expect(talk.asked).toHaveLength(2);
    await talk.acts.send(1, 'Postgres');
    expect(talk.last().ask).toMatchObject({ chat: PAYMENTS.chat, text: 'Postgres' });
  });

  it('says why a message did not arrive, and still sends one after the panel closed', async () => {
    const talk = await setup();
    talk.hands.message.mockRejectedValue(new MobileApiError(409, 'It is busy.'));
    await talk.says('Tell search to use the cache.');
    await talk.acts.send(3, 'use the cache');
    await talk.replies('Going in a moment.');
    await talk.plays();
    await talk.soon(BRIEF_UNDO_MS + 2_000);
    expect(talk.last().caption?.text).toBe('Search ranking did not get that. It is busy.');
    await talk.plays();
    await talk.soon(1_000);

    await talk.says('Tell search to use the cache.');
    await talk.acts.send(3, 'use the cache');
    talk.talk.close();
    await talk.soon(BRIEF_UNDO_MS);
    expect(talk.hands.message).toHaveBeenCalledTimes(2);
    expect(talk.deps.notify).toHaveBeenCalledWith('Not sent to Search ranking', 'It is busy.');
  });
});

describe('news', () => {
  it('is told once it is quiet, by Frink itself, and Claude hears of it with the next words', async () => {
    const talk = await setup();
    talk.deps.rowOfTab.mockImplementation(async ({ id }) =>
      id === DOCS.id ? asks(DOCS, 'Publish it?') : null,
    );
    talk.complete(SEARCH.id);
    talk.complete(DOCS.id);
    await talk.soon(6_000);
    expect(talk.last().caption?.text).toBe(
      'Search ranking finished. Docs refresh needs you: Publish it?',
    );
    expect(talk.brain.ask).not.toHaveBeenCalled();
    await talk.plays();
    await talk.soon(1_000);
    await talk.says('Yes, publish it.');
    expect(talk.asked[0]).toContain('Frink told them: Search ranking finished.');
  });

  it('waits when they begin to speak before it is told', async () => {
    const talk = await setup();
    let look = () => {};
    talk.deps.rowOfTab.mockImplementationOnce(
      () => new Promise((resolve) => (look = () => resolve(null))),
    );
    talk.complete(SEARCH.id);
    await talk.soon(6_000);
    talk.heard({ kind: 'speech' });
    look();
    await talk.soon();
    expect(talk.last().caption).toBeNull();
    talk.heard({ kind: 'final', text: '', more: false });
    await talk.soon(2_000);
    expect(talk.last().caption?.text).toBe('Search ranking finished.');
  });

  it('says a chat waits for its usage limit, not that it broke or finished', async () => {
    const line = 'Claude usage limit reached. Carries on by itself at 3:05 PM.';
    const broken = await setup();
    await broken.fails(SEARCH);
    expect(broken.last().caption?.text).toBe('Search ranking stopped with an error.');
    const failed = await setup();
    failed.world.waits.set(SEARCH.id, line);
    await failed.fails(SEARCH);
    expect(failed.last().caption?.text).toBe(`Search ranking: ${line}`);
    const completed = await setup();
    completed.world.waits.set(SEARCH.id, line);
    completed.complete(SEARCH.id);
    await completed.soon(6_000);
    expect(completed.last().caption?.text).toBe(`Search ranking: ${line}`);
  });

  it('tells of a chat that asks several questions, unless it was answered meanwhile', async () => {
    const talk = await setup();
    talk.live.questions = [{ chatId: LOGIN.chatId, subChatId: LOGIN.id }];
    await talk.soon(4_000);
    expect(talk.last().caption?.text).toMatch(/^Login page has several questions/);
  });

  it('never makes the chat it told of the one that the next words are for', async () => {
    const talk = await setup();
    talk.complete(SEARCH.id);
    await talk.soon(6_000);
    await talk.plays();
    await talk.soon(1_000);
    await talk.says('Tell it yes.');
    await talk.acts.send(3, 'yes');
    expect(talk.last().ask).toMatchObject({ chat: SEARCH.chat });
  });
});

describe('ending', () => {
  it.each([
    ['login', /login has expired/, 'accounts'],
    ['limit', /reached its limit/, 'brief'],
    ['offline', /could not reach Claude/, 'retry'],
  ] as const)('stops on a %s problem and says what to do', async (problem, text, fix) => {
    const talk = await setup();
    await talk.says('What needs me?');
    talk.problem(problem);
    expect(talk.last()).toMatchObject({
      phase: 'ended',
      microphone: null,
      problem: { text: expect.stringMatching(text), fix },
    });
    expect(talk.brain.close).toHaveBeenCalledOnce();
    expect(talk.session.cancel).toHaveBeenCalledOnce();
    expect(talk.released).toHaveBeenCalledOnce();
  });

  it('stops when the microphone is lost, refused or stops listening', async () => {
    const lost = await setup();
    lost.talk.lostMicrophone();
    expect(lost.last().problem?.text).toMatch(/disconnected/);
    const closed = await setup();
    closed.heard({ kind: 'closed' });
    expect(closed.last().problem?.fix).toBe('retry');
    const failed = await setup();
    failed.heard({ kind: 'failed', reason: 'Frink could not listen.' });
    expect(failed.last().problem?.text).toBe('Frink could not listen.');
    const blocked = await setup({ started: 'blocked' });
    expect(blocked.last().problem?.fix).toBe('microphone');
  });

  it('gives up on the microphone only once the person has allowed it', async () => {
    let allow = () => {};
    const talk = await setup({ allowed: new Promise((resolve) => (allow = resolve)) });
    await talk.soon(60_000);
    expect(talk.talk.state().problem).toBeNull();
    allow();
    await talk.soon(19_000);
    expect(talk.last()).toMatchObject({ phase: 'starting', problem: null });
    await talk.soon(1_000);
    expect(talk.last().problem?.text).toMatch(/could not open the microphone/);
  });

  it('puts the panel away on a goodbye', async () => {
    const talk = await setup();
    await talk.says('That’s all, thanks.');
    expect(talk.deps.hide).toHaveBeenCalledOnce();
  });
});
