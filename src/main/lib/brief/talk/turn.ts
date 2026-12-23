import type { TalkAsk, TalkCaption, TalkPhase } from '../../../../shared/types/talk';
import { type Asking, mayAnswer, type Sound, type Sounding, soundOf, TAIL_MS } from './sound';
import { isEnd, isHush, isNo, isUndo, isYes } from './words';

/** Asks for the words so far, so an interruption is known for what it is sooner. */
const HURRY_MS = 350;
/** A sound with no words in it: Frink carries on with its sentence. */
const NO_WORDS_MS = 1_600;
/** How long nobody has spoken before Frink brings up news. */
const QUIET_MS = 1_500;
const SLOW_MS = 2_500;
const NO_OUTPUT_MS = 20_000;
const TOO_LONG_MS = 45_000;
const ASK_MS = 30_000;
const IDLE_MS = 10 * 60_000;
/** Frink hearing itself this often means headphones are needed. */
const MAX_ECHOES = 2;

export const TOO_LONG = 'That took too long. Say it again.';

/** What the conversation is doing. `asked` is what the brain is answering now. */
export type Turn = {
  phase: TalkPhase;
  since: number;
  /** When the person last spoke, or there was last news. */
  activeAt: number;
  quietAt: number;
  /** Someone is making a sound. `over`: it began while Frink was speaking, or just after. */
  person: Sounding | null;
  caption: TalkCaption | null;
  /** `muted`: it finishes what it is doing, but says no more. */
  brain: 'idle' | 'running' | 'muted';
  asked: string;
  askedAt: number;
  outputAt: number;
  /** The brain has said or done something about `asked`. */
  answered: boolean;
  /** Said while the brain was still busy, to be answered next. */
  next: string;
  /** What is being answered may have been Frink's own voice, so nothing may be sent on it alone. */
  unsure: boolean;
  /** What Frink says and has just said, for telling its own voice from the person's. */
  recent: string[];
  saidAt: number;
  ask: Asking | null;
  /** Something can still be taken back. */
  held: boolean;
  tookBack: boolean;
  news: boolean;
  echoes: number;
  deaf: boolean;
  /** The tool in use, in words such as "Reading payments". */
  tool: string | null;
  slow: boolean;
};

export type TurnEvent =
  | { kind: 'opened' | 'speech' | 'replied' | 'said' | 'news' | 'press' | 'tick' }
  /** The person's words so far. */
  | { kind: 'live'; text: string }
  /** A whole thought; empty when the sound had no words in it. `isOption`: a waiting chat offers
   * exactly this answer. */
  | { kind: 'heard'; text: string; isOption?: boolean }
  /** A sentence of the brain's reply. */
  | { kind: 'sentence'; text: string }
  | { kind: 'tool'; doing: string | null; acted: boolean }
  /** This sentence is being heard now. */
  | { kind: 'saying'; text: string }
  /** A line written by Frink itself. */
  | { kind: 'line'; text: string }
  | { kind: 'ask'; ask: TalkAsk['kind']; question: string }
  /** An ask was answered on the panel. */
  | { kind: 'settled' }
  | { kind: 'held'; held: boolean };

export type TurnEffect =
  | { kind: 'hurry' | 'drop' | 'hush' | 'takeBack' | 'tellNews' | 'deaf' | 'end' }
  | { kind: 'think'; text: string; unsure: boolean }
  | { kind: 'say'; text: string }
  /** Null when the ask was passed over; `lapsed` when nobody answered it. */
  | { kind: 'answer'; yes: boolean | null; lapsed: boolean };

/** One step being worked out: the turn so far and what has to happen. */
type Step = { turn: Turn; effects: TurnEffect[]; now: number };

export const startTurn = (now: number): Turn => ({
  phase: 'starting',
  since: now,
  activeAt: now,
  quietAt: now,
  person: null,
  caption: null,
  brain: 'idle',
  asked: '',
  askedAt: now,
  outputAt: now,
  answered: false,
  next: '',
  unsure: false,
  recent: [],
  saidAt: 0,
  ask: null,
  held: false,
  tookBack: false,
  news: false,
  echoes: 0,
  deaf: false,
  tool: null,
  slow: false,
});

function enter({ turn, now }: Step, phase: TalkPhase): void {
  turn.phase = phase;
  turn.since = now;
}

function listen(step: Step): void {
  step.turn.quietAt = step.now;
  enter(step, 'listening');
}

function end(step: Step): void {
  enter(step, 'ended');
  step.effects.push({ kind: 'end' });
}

function drop({ turn, effects }: Step): void {
  if (turn.brain !== 'idle') effects.push({ kind: 'drop' });
  turn.brain = 'idle';
}

function think(step: Step, text: string): void {
  const { turn, now, effects } = step;
  drop(step);
  turn.brain = 'running';
  turn.asked = text;
  turn.askedAt = now;
  turn.outputAt = now;
  turn.answered = false;
  turn.next = '';
  turn.tool = null;
  turn.slow = false;
  enter(step, 'thinking');
  effects.push({ kind: 'think', text, unsure: turn.unsure });
}

/** Someone is making a sound that may matter: not one Frink has learnt to ignore. */
const isHeard = ({ person, deaf }: Turn) =>
  person !== null && !(person.over === 'speaking' && deaf);

/** Says a sentence, or holds it while the person is making a sound. */
function say(step: Step, text: string): void {
  const { turn, now, effects } = step;
  turn.recent = [...turn.recent, text];
  if (turn.phase !== 'speaking' && turn.phase !== 'paused') {
    turn.caption = { who: 'frink', text };
    enter(step, isHeard(turn) ? 'paused' : 'speaking');
  }
  turn.saidAt = now;
  effects.push({ kind: 'say', text });
}

function resume(step: Step): void {
  if (step.turn.phase === 'paused') enter(step, 'speaking');
}

const isSpeaking = ({ phase }: Turn) => phase === 'speaking' || phase === 'paused';

function onSpeech(step: Step): void {
  const { turn, now } = step;
  if (turn.phase === 'starting') listen(step);
  const isTail = now - turn.saidAt < TAIL_MS;
  const over = isSpeaking(turn) ? 'speaking' : isTail ? 'tail' : null;
  turn.activeAt = now;
  turn.person = { over, hurried: false, canAnswer: turn.ask?.heard === true };
  if (turn.phase === 'speaking' && !turn.deaf) enter(step, 'paused');
}

/** Frink is done with the sentence on the panel. Cut off before that, a question is never heard. */
function finishSentence(turn: Turn): void {
  if (turn.ask && turn.ask.question === turn.caption?.text) turn.ask = { ...turn.ask, heard: true };
}

function takeBack(step: Step, settled: boolean): void {
  const { turn, effects } = step;
  turn.tookBack = !settled;
  turn.next = '';
  if (isSpeaking(turn)) effects.push({ kind: 'hush' });
  drop(step);
  listen(step);
  effects.push({ kind: 'takeBack' });
}

/** A yes or no to the open ask. Anything else passes it over. True when it was an answer. */
function answerAsk({ turn, effects }: Step, text: string): boolean {
  if (!turn.ask) return false;
  const yes = isYes(text, turn.ask.kind);
  const answered = yes || isNo(text);
  turn.ask = null;
  effects.push({ kind: 'answer', yes: answered ? yes : null, lapsed: false });
  return answered;
}

/** `over`: said while Frink was speaking, or just after. */
type Told = { over: boolean; unsure: boolean };

/** A whole thought from the person. One added to another keeps to its own line, so that no order is
 * ever put together from two. */
function onThought(step: Step, text: string, { over, unsure }: Told): void {
  const { turn } = step;
  if (isEnd(text)) return end(step);
  if (answerAsk(step, text)) return;
  if (over && isHush(text)) return;
  turn.unsure = unsure || ((turn.phase === 'thinking' || turn.next !== '') && turn.unsure);
  if (turn.phase !== 'thinking') return think(step, `${turn.next}\n${text}`.trim());
  if (!turn.answered) return think(step, `${turn.asked}\n${text}`);
  // What it is doing for the person is finished first, without a word.
  turn.brain = 'muted';
  turn.next = `${turn.next}\n${text}`.trim();
}

/** Stops talking, and stops whatever else the reply was going to be. */
function giveWay(step: Step): void {
  step.effects.push({ kind: 'hush' });
  drop(step);
  listen(step);
}

/** Frink was speaking, or about to: does it carry on, or give way? True when it gave way. */
function gaveWay(step: Step, sound: Sound, text: string, settled: boolean): boolean {
  const { turn, effects } = step;
  if (sound === 'words') {
    giveWay(step);
    return true;
  }
  if (sound === 'echo' && settled && text.split(' ').length > 2) {
    turn.echoes += 1;
    turn.deaf = turn.echoes >= MAX_ECHOES;
    if (turn.deaf) effects.push({ kind: 'deaf' });
  }
  if (settled || sound === 'echo') resume(step);
  return false;
}

/** Words that take back what is on its way. True when they did, or had already while being said. */
function tookBack(step: Step, sound: Sound, text: string, settled: boolean): boolean {
  const { turn } = step;
  const isAnswer = sound === 'words' && turn.ask !== null && isNo(text);
  const already = turn.tookBack;
  if (settled) turn.tookBack = false;
  // A no to an open question is about that question, not about what is already on its way.
  const undoes = sound !== 'echo' && isUndo(text, settled) && !isAnswer;
  if (!undoes || !(already || turn.held)) return false;
  if (!already) takeBack(step, settled);
  else if (settled) resume(step);
  return true;
}

function onWords(step: Step, text: string, settled: boolean, isOption = false): void {
  const { turn, now } = step;
  const over = turn.person?.over ?? null;
  const heard = soundOf(turn, text);
  const unsure = settled && heard === 'echo' && mayAnswer(turn, isOption);
  const sound = unsure ? 'words' : heard;
  if (settled) {
    turn.person = null;
    turn.quietAt = now;
  }
  if (over === 'speaking' && turn.deaf) return;
  if (sound !== 'none') turn.activeAt = now;
  if (tookBack(step, sound, text, settled)) return;
  if (isSpeaking(turn) && !gaveWay(step, sound, text, settled)) return;
  if (sound !== 'words') return;
  turn.caption = { who: 'you', text };
  if (settled) onThought(step, text, { over: over !== null, unsure });
}

/** The brain has finished with what it was asked. */
function onReplied(step: Step): void {
  const { turn } = step;
  if (turn.brain === 'idle') return;
  turn.brain = 'idle';
  // While Frink asks something, what they added waits until that is settled.
  if (turn.next && !isSpeaking(turn) && !turn.ask) return think(step, turn.next);
  if (turn.phase === 'thinking') listen(step);
}

function onSaying(step: Step, text: string): void {
  const { turn, now } = step;
  if (!isSpeaking(turn)) return;
  turn.saidAt = now;
  // The two before it may still be in the air; those after it are yet to be heard.
  turn.recent = turn.recent.slice(Math.max(0, turn.recent.indexOf(text) - 2));
  if (turn.caption?.text !== text) finishSentence(turn);
  turn.caption = { who: 'frink', text };
}

/** Everything Frink had to say so far has been heard. */
function onSaid(step: Step): void {
  const { turn, now } = step;
  if (!isSpeaking(turn)) return;
  turn.saidAt = now;
  turn.recent = turn.recent.slice(-3);
  finishSentence(turn);
  if (turn.brain === 'running') enter(step, 'thinking');
  else listen(step);
}

function onPress(step: Step): void {
  const { turn } = step;
  turn.next = '';
  if (isSpeaking(turn) || turn.phase === 'thinking') giveWay(step);
}

/** A wait that ends by itself. */
type Wait = { at: number; run: (step: Step) => void };

function thinkingWaits(turn: Turn): Wait[] {
  // Time spent speaking is not time spent waiting.
  const from = (at: number) => Math.max(at, turn.saidAt);
  const late = Math.min(from(turn.outputAt) + NO_OUTPUT_MS, from(turn.askedAt) + TOO_LONG_MS);
  const slow: Wait = { at: turn.since + SLOW_MS, run: (step) => void (step.turn.slow = true) };
  const giveUp: Wait = {
    at: late,
    run(step) {
      if (step.turn.next) return think(step, step.turn.next);
      drop(step);
      say(step, TOO_LONG);
    },
  };
  return turn.slow ? [giveUp] : [slow, giveUp];
}

function speakingWaits(turn: Turn): Wait[] {
  const { phase, person, since, saidAt } = turn;
  if (phase === 'speaking') {
    // The voice has gone quiet without saying so.
    return [{ at: Math.max(since, saidAt) + TOO_LONG_MS, run: giveWay }];
  }
  const waits: Wait[] = [{ at: since + NO_WORDS_MS, run: resume }];
  if (person && !person.hurried)
    waits.push({
      at: since + HURRY_MS,
      run({ turn: now, effects }) {
        now.person = { ...person, hurried: true };
        effects.push({ kind: 'hurry' });
      },
    });
  return waits;
}

function listeningWaits(turn: Turn): Wait[] {
  const { person, ask, next, news, quietAt, activeAt } = turn;
  const waits: Wait[] = [{ at: activeAt + IDLE_MS, run: (step) => end(step) }];
  if (person) return waits;
  if (ask)
    waits.push({
      at: quietAt + ASK_MS,
      run({ turn, effects }) {
        turn.ask = null;
        effects.push({ kind: 'answer', yes: null, lapsed: true });
      },
    });
  else if (next)
    waits.push({
      at: turn.brain === 'idle' ? quietAt + QUIET_MS : turn.outputAt + NO_OUTPUT_MS,
      run: (step) => think(step, next),
    });
  else if (news)
    waits.push({
      at: quietAt + QUIET_MS,
      run({ turn, effects }) {
        turn.news = false;
        effects.push({ kind: 'tellNews' });
      },
    });
  return waits;
}

function waitsOf(turn: Turn): Wait[] {
  switch (turn.phase) {
    case 'listening':
      return listeningWaits(turn);
    case 'thinking':
      return thinkingWaits(turn);
    case 'speaking':
    case 'paused':
      return speakingWaits(turn);
    case 'starting':
    case 'ended':
      return [];
  }
}

const soonest = (turn: Turn): Wait | undefined => waitsOf(turn).sort((a, b) => a.at - b.at)[0];

/** When a tick is next needed. */
export const deadline = (turn: Turn): number | null => soonest(turn)?.at ?? null;

function onTick(step: Step): void {
  const wait = soonest(step.turn);
  if (wait && step.now >= wait.at) wait.run(step);
}

function onReply(step: Step, event: Extract<TurnEvent, { kind: 'sentence' | 'tool' }>): void {
  const { turn, now } = step;
  if (turn.brain === 'idle') return;
  turn.outputAt = now;
  if (event.kind === 'tool') {
    turn.tool = event.doing;
    turn.answered ||= event.acted;
  } else if (turn.brain === 'running') {
    turn.answered = true;
    say(step, event.text);
  }
}

function onAsk(step: Step, { ask, question }: Extract<TurnEvent, { kind: 'ask' }>): void {
  const { turn } = step;
  if (turn.brain === 'running') turn.brain = 'muted';
  turn.answered = true;
  turn.ask = { kind: ask, question, heard: false };
  say(step, question);
}

function onSettled(step: Step): void {
  const { turn, effects } = step;
  turn.ask = null;
  if (!isSpeaking(turn)) return;
  effects.push({ kind: 'hush' });
  listen(step);
}

function handle(step: Step, event: TurnEvent): void {
  const { turn, now } = step;
  switch (event.kind) {
    case 'opened':
      return turn.phase === 'starting' ? listen(step) : undefined;
    case 'speech':
      return onSpeech(step);
    case 'live':
      return onWords(step, event.text, false);
    case 'heard':
      return onWords(step, event.text, true, event.isOption);
    case 'sentence':
    case 'tool':
      return onReply(step, event);
    case 'replied':
      return onReplied(step);
    case 'saying':
      return onSaying(step, event.text);
    case 'said':
      return onSaid(step);
    case 'line':
      return say(step, event.text);
    case 'ask':
      return onAsk(step, event);
    case 'settled':
      return onSettled(step);
    case 'held':
      turn.held = event.held;
      return;
    case 'news':
      turn.news = true;
      turn.activeAt = now;
      return;
    case 'press':
      return onPress(step);
    case 'tick':
      return onTick(step);
  }
}

/** The whole conversation's rules: what happened, and what follows from it. */
export function step(turn: Turn, event: TurnEvent, now: number): Omit<Step, 'now'> {
  if (turn.phase === 'ended') return { turn, effects: [] };
  const next: Step = { turn: { ...turn }, effects: [], now };
  handle(next, event);
  return { turn: next.turn, effects: next.effects };
}
