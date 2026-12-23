import type {
  Query,
  SDKAssistantMessageError,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import log from 'electron-log';
import { spokenText } from '../../../../shared/lib/voice/spoken-text';
import { claudeErrorText } from '../../claude/stream-classifiers';
import { createStreamingInputQueue } from '../../socket/streaming-input-queue';

/** How long an interrupted answer may take to end before its session is given up. */
const LET_GO_MS = 3_000;
const MAX_TOOL_CALLS = 8;
const KEPT_EXCHANGES = 6;

/** Opening a session throws this when nobody is signed in. */
export class NoLogin extends Error {}
/** Why Claude cannot answer. */
export type BrainProblem = 'login' | 'limit' | 'offline';

export type BrainEvents = {
  /** One more whole sentence of the answer. */
  sentence: (text: string) => void;
  /** The answer is complete. */
  replied: () => void;
  problem: (problem: BrainProblem) => void;
};

/** Runs a tool only for the answer being given now, so a late call cannot act after a "stop". */
export type Guard = (run: () => string | Promise<string>) => Promise<string>;
export type OpenSession = (
  messages: AsyncIterable<SDKUserMessage>,
  guard: Guard,
) => Promise<AsyncIterable<SDKMessage> & Pick<Query, 'interrupt' | 'close'>>;

/** Writes the next message; `isFresh` when the session has heard nothing yet. */
type Message = (isFresh: boolean) => Promise<string>;
type Exchange = { asked: string; replied: string };

/** One answer being given. */
type Answer = Exchange & {
  message: Message;
  given: number;
  toolCalls: number;
  retried: boolean;
  /** False once it was interrupted: nothing it says or does counts any more. */
  live: boolean;
};

const PROBLEMS = new Map<SDKAssistantMessageError, BrainProblem>([
  ['authentication_failed', 'login'],
  ['oauth_org_not_allowed', 'login'],
  ['verification_required', 'login'],
  ['account_on_hold', 'limit'],
  ['billing_error', 'limit'],
  ['rate_limit', 'limit'],
]);

type Session = {
  send: (text: string) => void;
  interrupt: () => void;
  close: () => void;
  isFresh: boolean;
};

/** Text of an answer as it arrives. A finished block ends its last sentence. */
function textIn(message: SDKMessage): string {
  if (message.type !== 'stream_event') return '';
  const { event } = message;
  if (event.type === 'content_block_stop') return '\n';
  return event.type === 'content_block_delta' && event.delta.type === 'text_delta'
    ? event.delta.text
    : '';
}

/** Claude, kept ready between answers. It runs only when `ask` is called. */
export function createBrain(open: OpenSession, events: BrainEvents) {
  let session: Session | null = null;
  /** The answer the session is working on, wanted or not. */
  let answer: Answer | null = null;
  let waiting: Message | null = null;
  let givingUp: NodeJS.Timeout | undefined;
  let closed = false;
  const history: Exchange[] = [];

  async function guarded(isOpen: boolean, run: Parameters<Guard>[0]): Promise<string> {
    const current = answer;
    if (!isOpen || !current?.live) return 'Not done: the person has moved on.';
    current.toolCalls += 1;
    if (current.toolCalls > MAX_TOOL_CALLS) return 'Too many steps. Answer with what you know.';
    return run();
  }

  function remember({ asked, replied, given }: Answer): void {
    if (given || replied) history.push({ asked, replied: replied.trim() });
    if (history.length > KEPT_EXCHANGES) history.shift();
  }

  function sayNew(current: Answer, complete: boolean): void {
    const { sentences } = spokenText(current.replied, complete);
    for (const sentence of sentences.slice(current.given)) events.sentence(sentence);
    current.given = sentences.length;
  }

  function fail(problem: BrainProblem): void {
    const failed = answer;
    drop();
    if (!failed?.live) return sendWaiting();
    const untouched = failed.given === 0 && failed.toolCalls === 0;
    if (problem === 'offline' && untouched && !failed.retried) return start(failed.message, true);
    events.problem(problem);
  }

  function onMessage(message: SDKMessage): void {
    if (!answer) return;
    if (message.type === 'assistant' && message.error)
      return fail(PROBLEMS.get(message.error) ?? 'offline');
    if (message.type === 'result') return onResult(message.is_error);
    if (!answer.live || message.type !== 'stream_event') return;
    answer.replied += textIn(message);
    sayNew(answer, false);
  }

  function onResult(isError: boolean): void {
    if (!answer) return;
    if (isError && answer.live) return fail('offline');
    clearTimeout(givingUp);
    const done = answer;
    if (done.live) sayNew(done, true);
    remember(done);
    answer = null;
    if (waiting) sendWaiting();
    else if (done.live) events.replied();
  }

  function sendWaiting(): void {
    const message = waiting;
    waiting = null;
    if (message) start(message, false);
  }

  /** They moved on before Claude was told anything: the next message tells it everything. */
  function unsent(to: Session): void {
    clearTimeout(givingUp);
    answer = null;
    to.isFresh = true;
    sendWaiting();
  }

  /** Ends the session. The next message opens another. */
  function drop(): void {
    clearTimeout(givingUp);
    session?.close();
    session = null;
    answer = null;
  }

  function openSession(): Session {
    const inbox = createStreamingInputQueue();
    let isOpen = true;
    let close = () => {};
    let interrupt = () => {};
    const opened: Session = {
      send: (content) =>
        inbox.push({
          type: 'user',
          message: { role: 'user', content },
          parent_tool_use_id: null,
        }),
      interrupt: () => interrupt(),
      isFresh: true,
      close() {
        isOpen = false;
        inbox.close();
        close();
      },
    };
    async function listen(): Promise<void> {
      const stream = await open(inbox.stream, (run) => guarded(isOpen, run));
      close = () => stream.close();
      interrupt = () => void stream.interrupt().catch(() => undefined);
      if (!isOpen) return close();
      for await (const message of stream) if (isOpen) onMessage(message);
    }
    let why: BrainProblem = 'offline';
    void listen()
      .catch((error: Error) => {
        if (error instanceof NoLogin) why = 'login';
        log.warn('[talk] Claude stopped:', claudeErrorText(error));
      })
      .finally(() => {
        if (!isOpen) return;
        if (answer) fail(why);
        else drop();
      });
    return opened;
  }

  function start(message: Message, retried: boolean): void {
    if (closed) return;
    const to = (session ??= openSession());
    const next: Answer = {
      message,
      asked: '',
      replied: '',
      given: 0,
      toolCalls: 0,
      retried,
      live: true,
    };
    answer = next;
    const { isFresh } = to;
    to.isFresh = false;
    void message(isFresh)
      .then((asked) => {
        if (answer !== next) return;
        if (!next.live) return unsent(to);
        next.asked = asked;
        to.send((isFresh ? earlierText(history) : '') + asked);
      })
      .catch((error: Error) => {
        log.warn('[talk] The chats could not be read:', error);
        if (answer === next) fail('offline');
      });
  }

  function interrupt(): void {
    waiting = null;
    if (!answer?.live) return;
    answer.live = false;
    session?.interrupt();
    givingUp = setTimeout(() => {
      drop();
      sendWaiting();
    }, LET_GO_MS);
  }

  return {
    /** Starts Claude before the first words, so they do not wait for it. Costs nothing. */
    warm(): void {
      session ??= openSession();
    },
    /** Asks, in place of anything still being answered. */
    ask(message: Message): void {
      interrupt();
      if (answer) waiting = message;
      else start(message, false);
    },
    interrupt,
    close(): void {
      closed = true;
      waiting = null;
      drop();
    },
  };
}

/** What a new session missed. */
function earlierText(history: Exchange[]): string {
  if (history.length === 0) return '';
  const lines = history.map(({ asked, replied }) => `${asked}\n<you_said>${replied}</you_said>`);
  return `<earlier>\n${lines.join('\n')}\n</earlier>\n`;
}

export type Brain = ReturnType<typeof createBrain>;
