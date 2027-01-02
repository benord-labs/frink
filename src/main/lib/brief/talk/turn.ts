import type { TalkPhase } from '../../../../shared/types/talk';
import type { Turn, TurnEffect, TurnEvent } from './line/turn-state';
import { mayAnswer, type Sound, soundOf, TAIL_MS } from './sound';
import { isEcho, isEnd, isHush, isNo, isUndo, isYes } from './words';

export { startTurn, type TurnEffect, type TurnEvent } from './line/turn-state';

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

/** One step being worked out: the turn so far and what has to happen. */
type Step = { turn: Turn; effects: TurnEffect[]; now: number };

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
  turn.reading = null;
  turn.next = '';
  if (isSpeaking(turn)) effects.push({ kind: 'hush' });
  drop(step);
  listen(step);
  effects.push({ kind: 'takeBack' });
}

function settleAsk({ turn, effects }: Step, yes: boolean | null): void {
  turn.ask = null;
  turn.reading = null;
  effects.push({ kind: 'answer', yes, lapsed: false });
}

/** Waits for someone to read what they said to the open ask. */
function readAnswer(step: Step, text: string): void {
  const { turn, now, effects } = step;
  turn.reading = { text };
  turn.askedAt = now;
  turn.outputAt = now;
  turn.tool = null;
  turn.slow = false;
  enter(step, 'thinking');
  effects.push({ kind: 'readAnswer', text });
}

/** Acts on what came of it. Words that are no answer pass the ask over, and are answered instead. */
function finishReading(step: Step, yes: boolean | null): void {
  const { turn, effects } = step;
  if (!turn.reading) return;
  const { text } = turn.reading;
  settleAsk(step, yes);
  if (yes !== null) return turn.phase === 'thinking' ? listen(step) : undefined;
  if (isSpeaking(turn)) effects.push({ kind: 'hush' });
  turn.unsure &&= turn.next !== '';
  think(step, `${turn.next}\n${text}`.trim());
}

function onRead(step: Step, { text, yes }: Extract<TurnEvent, { kind: 'read' }>): void {
  const { turn } = step;
  // They have said more since, which is read with it.
  if (turn.reading?.text !== text) return;
  if (turn.person) turn.reading = { text, read: { yes } };
  else finishReading(step, yes);
}

/** What they said to the open ask. False when there is none, or this passes it over. */
function answerAsk(step: Step, text: string, canAnswer: boolean): boolean {
  const { ask, reading } = step.turn;
  if (!ask) return false;
  const isPlainYes = !reading && isYes(text, ask.kind);
  if (isPlainYes || isNo(text)) settleAsk(step, isPlainYes);
  // The question itself, heard late through a slow speaker, reads like a yes.
  else if (canAnswer && !isEcho(text, ask.question))
    readAnswer(step, reading ? `${reading.text}\n${text}` : text);
  else {
    settleAsk(step, null);
    return false;
  }
  return true;
}

/** `over`: said while Frink was speaking, or just after. `canAnswer`: begun after the ask was heard. */
type Told = { over: boolean; unsure: boolean; canAnswer: boolean };

/** A whole thought from the person. One added to another keeps to its own line, so that no order is
 * ever put together from two. */
function onThought(step: Step, text: string, { over, unsure, canAnswer }: Told): void {
  const { turn } = step;
  if (isEnd(text)) return end(step);
  if (answerAsk(step, text, canAnswer)) return;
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
  const { over = null, canAnswer = false } = turn.person ?? {};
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
  if (sound !== 'words') {
    // The sound was nothing, so what they said before it stands.
    if (settled && turn.reading?.read) finishReading(step, turn.reading.read.yes);
    return;
  }
  turn.caption = { who: 'you', text };
  if (settled) onThought(step, text, { over: over !== null, unsure, canAnswer });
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
  turn.reading = null;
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
      if (step.turn.reading) return finishReading(step, null);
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
        turn.reading = null;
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
  turn.reading = null;
  say(step, question);
}

function onSettled(step: Step): void {
  const { turn, effects } = step;
  const wasReading = turn.reading !== null;
  turn.ask = null;
  turn.reading = null;
  if (isSpeaking(turn)) effects.push({ kind: 'hush' });
  else if (!wasReading) return;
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
    case 'read':
      return onRead(step, event);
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
