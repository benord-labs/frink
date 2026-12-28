import { randomUUID } from 'node:crypto';
import log from 'electron-log';
import type { TalkProblem, TalkState } from '../../../../../shared/types/talk';
import type { VoiceChunk } from '../../../../../shared/types/voice';
import type { getListeningService } from '../../../voice/listen';
import type { Session } from '../../../voice/listen/engine';
import { createSpeech, type VoiceHeard } from '../speech';
import type { TurnEffect } from '../turn';
import { again, createHearing } from './hearing';
import { createTurns } from './turns';

/** How long the window may take to open the microphone, once it has been told to. */
const OPEN_MS = 20_000;
const BLOCKED: TalkProblem = {
  text: 'Frink is not allowed to use the microphone.',
  fix: 'microphone',
};
const NO_MICROPHONE = again('Frink could not open the microphone. Try again.');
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

/** What a conversation has to work with, whoever is on the other end. */
export type LineHost = {
  ear: Ear;
  /** The window whose microphone is heard. */
  senderId: number | undefined;
  voice: {
    keepWarm: () => () => void;
    speak: Parameters<typeof createSpeech>[0]['speak'];
    stop: (id: string) => void;
  };
  isShown: () => boolean;
  show: (state: TalkState) => void;
  play: (chunk: VoiceChunk) => void;
};

/** Everything the line does not carry out by itself. */
export type LineEffect = Exclude<TurnEffect, { kind: 'hurry' | 'hush' | 'say' | 'deaf' }>;

/** What this conversation makes of it. */
type LineUse = {
  run: (effect: LineEffect) => void;
  /** They have begun to speak. */
  onSpeech: () => void;
  /** A waiting chat offers exactly this answer. */
  isOption: (text: string) => boolean;
  /** Cut off after this had been heard. */
  onCutOff: (heard: string) => void;
  /** Called once, before the window hears of the end. */
  onClose: () => void;
  /** What the window shows beside the talking itself. */
  extras: () => Pick<TalkState, 'ask' | 'lines'>;
};

/** Tells the window only what changed, and only while it is up. */
function createShow({ isShown, show }: LineHost, stateNow: () => TalkState) {
  let shown = '';
  return (): void => {
    const state = stateNow();
    const next = JSON.stringify(state);
    if (next === shown || !isShown()) return;
    shown = next;
    show(state);
  };
}

/** A microphone, the rules of taking turns, and a voice. Who answers is up to its user. */
export function openLine(host: LineHost, use: LineUse) {
  const id = randomUUID();
  let isClosed = false;
  let isListening = false;
  let canHear = false;
  let hearsItself = false;
  let voiceNotice: string | null = null;
  let problem: TalkProblem | null = null;

  const turns = createTurns(run, () => {
    if (turns.now().phase === 'paused') speech.pause();
    if (turns.now().phase === 'speaking') speech.resume();
    publish();
  });
  const { dispatch } = turns;
  const speech = createSpeech({
    ...host.voice,
    isOpen: host.isShown,
    play: host.play,
    onSaying: (text) => dispatch({ kind: 'saying', text }),
    onSaid: () => dispatch({ kind: 'said' }),
    onVoice(voice) {
      voiceNotice = VOICE_NOTICES[voice];
      publish();
    },
  });

  function run(effect: TurnEffect): void {
    switch (effect.kind) {
      case 'hurry':
        return host.ear.session(id)?.hurry();
      case 'hush':
        return hush();
      case 'say':
        return speech.say(effect.text);
      case 'deaf':
        return void (hearsItself = true);
      default:
        return use.run(effect);
    }
  }

  function hush(): void {
    const heard = speech.hush();
    if (heard !== null) use.onCutOff(heard);
  }

  function state(): TalkState {
    const { phase, caption, slow, tool } = turns.now();
    const using = phase === 'thinking' && slow ? (tool ?? 'Looking') : null;
    return {
      phase: isClosed ? 'ended' : phase,
      caption,
      doing: phase === 'listening' && !canHear ? 'Getting ready' : using,
      ...use.extras(),
      notice: hearsItself ? HEARS_ITSELF : voiceNotice,
      problem,
      microphone: isListening && !isClosed ? id : null,
      speech: speech.id(),
    };
  }

  const publish = createShow(host, state);
  const release = host.voice.keepWarm();

  function close(): void {
    if (isClosed) return;
    isClosed = true;
    turns.end();
    speech.hush();
    release();
    use.onClose();
    host.ear.session(id)?.cancel();
    // The window lets its microphone go on hearing of the end.
    publish();
  }

  /** Ends the conversation on a problem, which stays on screen with its way out. */
  function stop(why: TalkProblem): void {
    if (isClosed) return;
    problem = why;
    close();
  }

  const onHeard = createHearing({
    dispatch,
    onOpened() {
      canHear = true;
      publish();
    },
    onSpeech: use.onSpeech,
    isOption: use.isOption,
    stop,
  });

  async function begin(): Promise<void> {
    const started = await host.ear.start({ id, senderId: host.senderId, quick: true }, onHeard);
    if (started === 'blocked') return stop(BLOCKED);
    if (started === 'download') return stop(again('Frink needs its download before it can hear.'));
    if (isClosed) return host.ear.session(id)?.cancel();
    isListening = true;
    publish();
    // Only from here: before it, the system may be asking the person to allow the microphone.
    setTimeout(() => turns.now().phase === 'starting' && stop(NO_MICROPHONE), OPEN_MS);
  }

  return {
    dispatch,
    publish,
    state,
    close,
    stop,
    isClosed: () => isClosed,
    turn: turns.now,
    listen: (): void =>
      void begin().catch((error: Error) => {
        log.warn('[talk] Listening did not start:', error);
        stop(NO_MICROPHONE);
      }),
    /** What the window tells of itself: its microphone, what it has played, and a press. */
    window: {
      hears: () => dispatch({ kind: 'opened' }),
      lostMicrophone: () => stop(again('The microphone was disconnected.')),
      press: () => dispatch({ kind: 'press' }),
      played: speech.played,
    },
  };
}
