import type { TalkAsk, TalkCaption, TalkPhase } from '../../../../../shared/types/talk';
import type { Asking, Sounding } from '../sound';

/** `read` is what came of it, kept while the person makes a sound: that may take it back. */
type Reading = { text: string; read?: { yes: boolean | null } };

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
  /** What they said to the open ask that is no plain yes or no, while it is being read. */
  reading: Reading | null;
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
  /** What these words say to the open ask; null when they are no answer, or nobody could tell. */
  | { kind: 'read'; text: string; yes: boolean | null }
  /** An ask was answered on the panel. */
  | { kind: 'settled' }
  | { kind: 'held'; held: boolean };

export type TurnEffect =
  | { kind: 'hurry' | 'drop' | 'hush' | 'takeBack' | 'tellNews' | 'deaf' | 'end' }
  | { kind: 'think'; text: string; unsure: boolean }
  | { kind: 'say'; text: string }
  /** Find out what these words say to the open ask. */
  | { kind: 'readAnswer'; text: string }
  /** Null when the ask was passed over; `lapsed` when nobody answered it. */
  | { kind: 'answer'; yes: boolean | null; lapsed: boolean };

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
  reading: null,
  held: false,
  tookBack: false,
  news: false,
  echoes: 0,
  deaf: false,
  tool: null,
  slow: false,
});
