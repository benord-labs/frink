import type {
  SDKAssistantMessageError,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type BrainProblem, createBrain, type Guard, NoLogin, type OpenSession } from './brain';

const text = (words: string) =>
  // SAFETY: only the fields the brain reads are filled in.
  ({
    type: 'stream_event',
    event: { type: 'content_block_delta', delta: { type: 'text_delta', text: words } },
  }) as SDKMessage;
// SAFETY: only the fields the brain reads are filled in.
const failure = (error: SDKAssistantMessageError) => ({ type: 'assistant', error }) as SDKMessage;
// SAFETY: only the fields the brain reads are filled in.
const result = (isError = false) => ({ type: 'result', is_error: isError }) as SDKMessage;

/** One Claude that never starts: a test plays its messages. */
function fakeSession(messages: AsyncIterable<SDKUserMessage>, guard: Guard) {
  const heard: string[] = [];
  const waiting: SDKMessage[] = [];
  let wake = () => {};
  let isOver = false;
  void (async () => {
    for await (const { message } of messages) heard.push(String(message.content));
  })();
  return {
    heard,
    guard,
    interrupt: vi.fn(async () => undefined),
    close: vi.fn(),
    async play(...frames: SDKMessage[]) {
      waiting.push(...frames);
      wake();
      await vi.advanceTimersByTimeAsync(0);
    },
    async crash() {
      isOver = true;
      wake();
      await vi.advanceTimersByTimeAsync(0);
    },
    async *[Symbol.asyncIterator]() {
      while (!isOver) {
        const next = waiting.shift();
        if (next) yield next;
        else await new Promise<void>((resolve) => (wake = resolve));
      }
    },
  };
}

function setup() {
  const sessions: Array<ReturnType<typeof fakeSession>> = [];
  const open: OpenSession = async (messages, guard) => {
    const session = fakeSession(messages, guard);
    sessions.push(session);
    return session;
  };
  const events = { sentence: vi.fn(), replied: vi.fn(), problem: vi.fn() };
  const brain = createBrain(open, events);
  return {
    brain,
    events,
    sessions,
    async ask(words: string) {
      brain.ask(async (isFresh) => `${isFresh ? 'list ' : ''}${words}`);
      await vi.advanceTimersByTimeAsync(0);
    },
    said: () => events.sentence.mock.calls.flat(),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

describe('an answer', () => {
  it('is given sentence by sentence, on one session, with the list only once', async () => {
    const { brain, events, sessions, ask, said } = setup();
    brain.warm();
    await ask('What needs me?');
    await sessions[0].play(text('Two chats need you. Payments asks'));
    expect(said()).toEqual(['Two chats need you.']);
    await sessions[0].play(text(' which database.'), result());
    expect(said()).toEqual(['Two chats need you.', 'Payments asks which database.']);
    expect(events.replied).toHaveBeenCalledOnce();
    await ask('And docs?');
    expect(sessions).toHaveLength(1);
    expect(sessions[0].heard).toEqual(['list What needs me?', 'And docs?']);
  });

  it('is dropped when the person moves on: late words and late tool calls count for nothing', async () => {
    const { brain, events, sessions, ask, said } = setup();
    await ask('Tell payments yes.');
    const act = vi.fn(() => 'done');
    expect(await sessions[0].guard(act)).toBe('done');
    brain.interrupt();
    expect(sessions[0].interrupt).toHaveBeenCalledOnce();
    await sessions[0].play(text('I sent it. '));
    expect(await sessions[0].guard(act)).toMatch(/moved on/);
    expect(act).toHaveBeenCalledOnce();
    await sessions[0].play(result(true));
    expect(said()).toEqual([]);
    expect(events.replied).not.toHaveBeenCalled();
    expect(events.problem).not.toHaveBeenCalled();
  });

  it('waits for the interrupted one to end before the next is asked', async () => {
    const { sessions, ask, said } = setup();
    await ask('First.');
    await ask('Second.');
    expect(sessions[0].heard).toEqual(['list First.']);
    await sessions[0].play(text('About the first. '), result(true), text('About the second. '));
    expect(sessions[0].heard).toEqual(['list First.', 'Second.']);
    expect(said()).toEqual(['About the second.']);
  });

  it('opens a new session, told what was said before, when an interrupted one never ends', async () => {
    const { brain, sessions, ask } = setup();
    await ask('What needs me?');
    await sessions[0].play(text('Payments does.'), result());
    await ask('First.');
    await ask('Second.');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(sessions[0].close).toHaveBeenCalledOnce();
    expect(sessions[1].heard).toEqual([
      '<earlier>\nlist What needs me?\n<you_said>Payments does.</you_said>\n</earlier>\nlist Second.',
    ]);
    brain.close();
    expect(sessions[1].close).toHaveBeenCalledOnce();
  });

  it('never tells Claude something they moved on from before it was sent', async () => {
    const { brain, sessions, ask } = setup();
    brain.warm();
    let chatsRead = (_text: string) => {};
    brain.ask(() => new Promise((resolve) => (chatsRead = resolve)));
    brain.interrupt();
    chatsRead('Never mind this.');
    await vi.advanceTimersByTimeAsync(3_000);
    await ask('What needs me?');
    expect(sessions[0].heard).toEqual(['list What needs me?']);
  });

  it('stops a Claude that keeps calling tools', async () => {
    const { sessions, ask } = setup();
    await ask('Do everything.');
    const act = vi.fn(() => 'done');
    for (let call = 0; call < 8; call += 1) await sessions[0].guard(act);
    expect(await sessions[0].guard(act)).toMatch(/Too many steps/);
    expect(act).toHaveBeenCalledTimes(8);
  });
});

describe('a failure', () => {
  it.each<[SDKAssistantMessageError, BrainProblem]>([
    ['authentication_failed', 'login'],
    ['rate_limit', 'limit'],
    ['billing_error', 'limit'],
  ])('%s is reported as %s at once', async (error, problem) => {
    const { events, sessions, ask } = setup();
    await ask('What needs me?');
    await sessions[0].play(failure(error));
    expect(events.problem).toHaveBeenCalledExactlyOnceWith(problem);
  });

  it('asks them to sign in when the login has gone', async () => {
    const problem = vi.fn();
    const open: OpenSession = () => Promise.reject(new NoLogin());
    const brain = createBrain(open, { sentence: vi.fn(), replied: vi.fn(), problem });
    brain.ask(async () => 'What needs me?');
    await vi.advanceTimersByTimeAsync(0);
    expect(problem).toHaveBeenCalledExactlyOnceWith('login');
  });

  it('is tried once more when nothing had been said yet, then reported', async () => {
    const { events, sessions, ask } = setup();
    await ask('What needs me?');
    await sessions[0].crash();
    expect(events.problem).not.toHaveBeenCalled();
    expect(sessions[1].heard).toEqual(['list What needs me?']);
    await sessions[1].crash();
    expect(events.problem).toHaveBeenCalledExactlyOnceWith('offline');
    expect(sessions).toHaveLength(2);
  });

  it('is never tried again once something was done', async () => {
    const { events, sessions, ask } = setup();
    await ask('Tell payments yes.');
    await sessions[0].guard(() => 'done');
    await sessions[0].crash();
    expect(events.problem).toHaveBeenCalledOnce();
    expect(sessions).toHaveLength(1);
  });
});
