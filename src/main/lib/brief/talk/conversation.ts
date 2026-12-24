import { randomUUID } from 'node:crypto';
import log from 'electron-log';
import type { TalkAsk, TalkProblem, TalkState } from '../../../../shared/types/talk';
import type { TrayTarget } from '../../../../shared/types/tray';
import type { VoiceChunk } from '../../../../shared/types/voice';
import type { Heard } from '../../../../shared/types/voice/listening';
import type { getListeningService } from '../../voice/listen';
import type { Session } from '../../voice/listen/engine';
import type { GatheredRow, OpenTab } from '../gather';
import { type Acts, createActs, type Held } from './acts';
import type { Brain, BrainEvents, BrainProblem } from './brain';
import { type ChatSources, createTalkChats, inert } from './chats';
import type { Hands } from './live/hands';
import { createTeller, type NewsSources, watchNews } from './news';
import { createSpeech, type VoiceHeard } from './speech';
import type { ToolDeps } from './tools';
import { deadline, startTurn, step, type TurnEffect, type TurnEvent } from './turn';
import { isOneOf } from './words';

/** How long the panel may take to open the microphone, once it has been told to. */
const OPEN_MS = 20_000;
const PROBLEMS: Record<BrainProblem, TalkProblem> = {
  login: { text: 'Your Claude login has expired. Sign in again to talk.', fix: 'accounts' },
  limit: {
    text: 'Your Claude login has reached its limit. You can still answer from the brief.',
    fix: 'brief',
  },
  offline: { text: 'Frink could not reach Claude. Try again.', fix: 'retry' },
};
const BLOCKED: TalkProblem = {
  text: 'Frink is not allowed to use the microphone.',
  fix: 'microphone',
};
const again = (text: string): TalkProblem => ({ text, fix: 'retry' });
const HEARS_ITSELF = 'Frink can hear itself. Use headphones, or click the line to interrupt.';
const VOICE_NOTICES: Record<VoiceHeard, string | null> = {
  heard: null,
  stopped: 'The voice stopped. You can read the answers here.',
  none: 'Frink has no voice yet, so you read the answers. Add one in Settings, under Voice.',
};

type Listening = ReturnType<typeof getListeningService>;
/** The computer's hearing. Every `speech` is settled by a `final` without `more`, or `quiet`. */
type Ear = Pick<Listening, 'start'> & {
  session: (id: string) => Pick<Session, 'hurry' | 'cancel'> | null;
};

export type ConversationDeps = {
  ear: Ear;
  /** The window whose microphone is heard. */
  senderId: number | undefined;
  voice: {
    keepWarm: () => () => void;
    speak: Parameters<typeof createSpeech>[0]['speak'];
    stop: (id: string) => void;
  };
  openBrain: (events: BrainEvents, tools: Omit<ToolDeps, 'guard'>) => Brain;
  chats: ChatSources;
  hands: Hands;
  /** Messages on their way, which may be from the conversation before. */
  held: Held;
  news: NewsSources;
  rowOfTab: (tab: OpenTab) => Promise<GatheredRow | null>;
  /** Shows a chat in Frink's own window. */
  open: (target: TrayTarget) => void;
  isShown: () => boolean;
  show: (state: TalkState) => void;
  play: (chunk: VoiceChunk) => void;
  /** Puts the panel away: the person is done. */
  hide: () => void;
  notify: (title: string, body: string) => void;
};

/** One message to Claude: the chats when they changed, what it missed, and the person's words. */
function messageOf(chats: string | null, since: string[], said: string): string {
  const parts = [
    chats && `<chats>\n${chats}\n</chats>`,
    since.length > 0 && `<since>\n${inert(since.join('\n'))}\n</since>`,
    `<person>${said}</person>`,
  ];
  return parts.filter(Boolean).join('\n');
}

type Hearing = {
  dispatch: (event: TurnEvent) => void;
  /** The model is ready. What was said before is kept, and heard now. */
  onOpened: () => void;
  /** They have begun to speak. */
  onSpeech: () => void;
  /** A waiting chat offers exactly this answer. */
  isOption: (text: string) => boolean;
  stop: (why: TalkProblem) => void;
};

/** Turns what the microphone hears into whole thoughts, joining one that came in parts. */
function createHearing(hearing: Hearing): (heard: Heard) => void {
  const { dispatch, onOpened, onSpeech, isOption, stop } = hearing;
  /** The parts of a long thought already settled, while the rest of it goes on. */
  let begun = '';
  const joined = (text: string) => `${begun} ${text}`.trim();
  function settle(): void {
    const text = begun;
    begun = '';
    dispatch({ kind: 'heard', text, isOption: isOption(text) });
  }
  return (heard) => {
    switch (heard.kind) {
      case 'opened':
        return onOpened();
      case 'speech':
        onSpeech();
        return dispatch({ kind: 'speech' });
      case 'live':
        return dispatch({ kind: 'live', text: joined(heard.text) });
      case 'final':
        begun = joined(heard.text);
        return heard.more ? dispatch({ kind: 'live', text: begun }) : settle();
      case 'quiet':
        return settle();
      case 'closed':
        return stop(again('Frink stopped listening. Start again to carry on.'));
      case 'failed':
        return stop(again(heard.reason));
    }
  };
}

/** Works events through the rules one at a time, and ticks whenever a wait is over. */
function createTurns(run: (effect: TurnEffect) => void, onStepped: () => void) {
  let turn = startTurn(Date.now());
  let timer: NodeJS.Timeout | undefined;
  let isStepping = false;
  let isOver = false;
  const events: TurnEvent[] = [];

  function wait(): void {
    clearTimeout(timer);
    const at = deadline(turn);
    if (isOver || at === null) return;
    timer = setTimeout(() => dispatch({ kind: 'tick' }), Math.max(0, at - Date.now()));
  }

  function dispatch(event: TurnEvent): void {
    if (isOver) return;
    events.push(event);
    // An effect may cause the next event; it has its turn after this one.
    if (isStepping) return;
    isStepping = true;
    for (let next = events.shift(); next && !isOver; next = events.shift()) {
      const stepped = step(turn, next, Date.now());
      turn = stepped.turn;
      for (const effect of stepped.effects) run(effect);
    }
    isStepping = false;
    wait();
    onStepped();
  }

  wait();
  return {
    now: () => turn,
    dispatch,
    end(): void {
      isOver = true;
      clearTimeout(timer);
    },
  };
}

const LET_GO: Record<TalkAsk['kind'], string> = {
  send: 'Okay, not sent.',
  start: 'Okay, not started.',
  stop: 'Okay, it carries on.',
};

function onStepFailed(error: Error) {
  log.warn('[talk] A confirmed step failed:', error);
  return { told: '', reason: 'Something went wrong. Try again.' };
}

type Tell = { claude: (note: string) => void; person: (text: string) => void };

/** Carries out the open ask, or lets it go, then reads out the next one. */
async function answerAsk(
  acts: Acts,
  { yes, lapsed }: { yes: boolean | null; lapsed: boolean },
  tell: Tell,
): Promise<void> {
  const asked = acts.asking();
  // Words that are no answer pass over everything that waits for one.
  const none = yes === null ? 'nothing that waits for one was done' : `${asked?.chat} got nothing`;
  if (asked && !yes) tell.claude(`They did not say yes, so ${none}.`);
  const outcome = await acts.confirm(yes).catch(onStepFailed);
  if (outcome) {
    tell.claude(outcome.told);
    tell.person(outcome.reason ?? 'Okay.');
  } else if (asked && (yes === false || lapsed)) tell.person(LET_GO[asked.kind]);
  acts.askNext();
}

const NO_MICROPHONE = again('Frink could not open the microphone. Try again.');

const tookBack = (chats: string[]) =>
  `They took back the message to ${chats.join(' and to ')}. It was not sent.`;

const cutOff = (heard: string) =>
  `Frink was cut off ${heard ? `after saying: ${heard}` : 'before it was heard, so they missed your last answer.'}`;

function takeBack(acts: Acts, tell: Tell): void {
  const from = acts.takeBack();
  const isLate = from.length === 0;
  tell.claude(isLate ? 'They tried to take a message back, too late.' : tookBack(from));
  tell.person(isLate ? 'Too late, it has gone.' : 'Taken back.');
}

/** What Claude has not been told yet. A note is let go only once Claude has begun to answer the
 * words it went with, since those may be replaced before it hears them. */
function createNotes() {
  let notes: string[] = [];
  let given = 0;
  return {
    add: (note: string): void => void notes.push(note),
    give(): string[] {
      given = notes.length;
      return [...notes];
    },
    taken(): void {
      notes = notes.slice(given);
      given = 0;
    },
  };
}

/** Tells the panel only what changed, and only while it is up. */
function createShow(
  { isShown, show }: Pick<ConversationDeps, 'isShown' | 'show'>,
  stateNow: () => TalkState,
) {
  let shown = '';
  return (): void => {
    const state = stateNow();
    const next = JSON.stringify(state);
    if (next === shown || !isShown()) return;
    shown = next;
    show(state);
  };
}

/** One spoken conversation, from the panel opening to the last word. */
export function openConversation(deps: ConversationDeps) {
  const id = randomUUID();
  let isClosed = false;
  let isListening = false;
  let canHear = false;
  let hearsItself = false;
  let voiceNotice: string | null = null;
  let problem: TalkProblem | null = null;
  const notes = createNotes();

  const turns = createTurns(run, () => {
    if (turns.now().phase === 'paused') speech.pause();
    if (turns.now().phase === 'speaking') speech.resume();
    publish();
  });
  const { dispatch } = turns;
  const tell: Tell = {
    claude: notes.add,
    person: (text) => dispatch({ kind: 'line', text }),
  };
  const chats = createTalkChats(deps.chats);
  const speech = createSpeech({
    ...deps.voice,
    isOpen: deps.isShown,
    play: deps.play,
    onSaying: (text) => dispatch({ kind: 'saying', text }),
    onSaid: () => dispatch({ kind: 'said' }),
    onVoice(voice) {
      voiceNotice = VOICE_NOTICES[voice];
      publish();
    },
  });
  const acts: Acts = createActs({
    ...deps,
    chats,
    changed() {
      dispatch({ kind: 'held', held: acts.isHeld() });
      // A panel left open on a problem still shows what becomes of a message.
      if (isClosed) publish();
    },
    asked: (ask, question) => dispatch({ kind: 'ask', ask, question }),
    notSent(chat, reason) {
      if (isClosed) return deps.notify(`Not sent to ${chat}`, reason);
      notes.add(`A message to ${chat} was not sent: ${reason}`);
      teller.addLine(`${chat} did not get that. ${reason}`);
    },
    // A person still speaking, or not answered yet, may be taking it back.
    mayLeave: () => isClosed || (!turns.now().person && turns.now().brain === 'idle'),
  });
  /** Claude has begun to answer, so it has heard what it was told. */
  const onAnswer = (event: TurnEvent) => {
    notes.taken();
    dispatch(event);
  };
  const brain = deps.openBrain(
    {
      sentence: (text) => onAnswer({ kind: 'sentence', text }),
      replied: () => onAnswer({ kind: 'replied' }),
      problem: (kind) => stop(PROBLEMS[kind]),
    },
    { chats, acts, using: (doing, acted) => onAnswer({ kind: 'tool', doing, acted }) },
  );

  const teller = createTeller({
    chats,
    rowOfTab: deps.rowOfTab,
    waitOf: deps.news.waitOf,
    isQuiet: () => turns.now().phase === 'listening' && !turns.now().person,
    isAsking: (id) => deps.news.live().questions.some(({ subChatId }) => subChatId === id),
    dispatch,
    onTold: (line) => notes.add(`Frink told them: ${line}`),
  });

  function run(effect: TurnEffect): void {
    switch (effect.kind) {
      case 'hurry':
        return deps.ear.session(id)?.hurry();
      case 'think':
        return think(effect);
      case 'drop':
        acts.moveOn();
        return brain.interrupt();
      case 'hush':
        return hush();
      case 'say':
        return speech.say(effect.text);
      case 'takeBack':
        return takeBack(acts, tell);
      case 'answer':
        return void answerAsk(acts, effect, tell);
      case 'tellNews':
        return void teller.tell();
      case 'deaf':
        return void (hearsItself = true);
      case 'end':
        return deps.hide();
    }
  }

  function think({ text, unsure }: { text: string; unsure: boolean }): void {
    acts.heard(text, unsure);
    brain.ask(async (isFresh) => messageOf(await chats.text(isFresh), notes.give(), text));
  }

  function hush(): void {
    const heard = speech.hush();
    if (heard !== null) notes.add(cutOff(heard));
  }

  function stateNow(): TalkState {
    const { phase, caption, slow, tool } = turns.now();
    const using = phase === 'thinking' && slow ? (tool ?? 'Looking') : null;
    return {
      phase: isClosed ? 'ended' : phase,
      caption,
      doing: phase === 'listening' && !canHear ? 'Getting ready' : using,
      ask: acts.asking(),
      lines: acts.lines(),
      notice: hearsItself ? HEARS_ITSELF : voiceNotice,
      problem,
      microphone: isListening && !isClosed ? id : null,
      speech: speech.id(),
    };
  }

  const publish = createShow(deps, stateNow);

  /** Lets everything go. What is still held is sent all the same. */
  function close(): void {
    if (isClosed) return;
    isClosed = true;
    turns.end();
    stopNews();
    speech.hush();
    release();
    brain.close();
    deps.ear.session(id)?.cancel();
    // The panel lets its microphone go on hearing of the end.
    publish();
  }

  /** Ends the conversation on a problem, which stays on the panel with its way out. */
  function stop(why: TalkProblem): void {
    if (isClosed) return;
    problem = why;
    close();
  }

  // Read as they begin to speak, so the list is fresh by the time they have finished.
  const refresh = () =>
    void chats.refresh().catch((error: Error) => log.warn('[talk] Chats not read:', error));
  const onOpened = () => {
    canHear = true;
    publish();
  };
  const isOption = (text: string) =>
    chats.waiting().some(({ row }) => isOneOf(text, row?.options ?? []));
  const onHeard = createHearing({ dispatch, onOpened, onSpeech: refresh, isOption, stop });

  async function listen(): Promise<void> {
    const started = await deps.ear.start({ id, senderId: deps.senderId, quick: true }, onHeard);
    if (started === 'blocked') return stop(BLOCKED);
    if (started === 'download') return stop(again('Frink needs its download before it can hear.'));
    if (isClosed) return deps.ear.session(id)?.cancel();
    isListening = true;
    publish();
    // Only from here: before it, the system may be asking the person to allow the microphone.
    setTimeout(() => turns.now().phase === 'starting' && stop(NO_MICROPHONE), OPEN_MS);
  }

  const release = deps.voice.keepWarm();
  const stopNews = watchNews(deps.news, teller.add);
  brain.warm();
  dispatch({ kind: 'held', held: acts.isHeld() });
  refresh();
  listen().catch((error: Error) => {
    log.warn('[talk] Listening did not start:', error);
    stop(NO_MICROPHONE);
  });

  return {
    state: stateNow,
    close,
    /** The panel's microphone is open: they can speak from here. */
    hears: () => dispatch({ kind: 'opened' }),
    lostMicrophone: () => stop(again('The microphone was disconnected.')),
    stop,
    press: () => dispatch({ kind: 'press' }),
    played: speech.played,
    undo(lineId: string): void {
      const from = acts.undo(lineId);
      if (from) notes.add(tookBack([from]));
    },
    confirm(askId: TalkAsk['id'], yes: boolean): void {
      if (acts.asking()?.id !== askId) return;
      dispatch({ kind: 'settled' });
      void answerAsk(acts, { yes, lapsed: false }, tell);
    },
  };
}

export type Conversation = ReturnType<typeof openConversation>;
