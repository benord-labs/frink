import type { TalkAsk } from '../../../../shared/types/talk';
import { isEcho, isFiller, isNo, isYes } from './words';

/** A sound is reported about 0.3 s after it begins, so only one reported this soon can still be the
 * end of Frink's own sentence. */
export const TAIL_MS = 400;
/** The most words that fit in that time. */
const TAIL_WORDS = 2;

/** `canAnswer`: it began after the open question had been heard, so it may be the answer to it. */
export type Sounding = { over: 'speaking' | 'tail' | null; hurried: boolean; canAnswer: boolean };
/** `heard`: the question has been read out to its end. */
export type Asking = { kind: TalkAsk['kind']; question: string; heard: boolean };

/** What tells one sound from another: what Frink said, what it asked, and who is making a sound. */
type Scene = {
  person: Sounding | null;
  /** What Frink says and has just said, for telling its own voice from the person's. */
  recent: string[];
  ask: Asking | null;
};

const saidQuestion = ({ recent }: Scene) => /\?["'”’)]*$/.test(recent.at(-1) ?? '');

/** The words of Frink's own that the microphone may have picked up. */
function audible({ person, recent }: Scene): string {
  const said = recent.join(' ');
  if (person?.over === 'tail') return said.split(' ').slice(-TAIL_WORDS).join(' ');
  return person?.over ? said : '';
}

/** What a sound turned out to be. */
export type Sound = 'none' | 'echo' | 'filler' | 'words';
export function soundOf(scene: Scene, text: string): Sound {
  if (!text) return 'none';
  // Before anything else: Frink's own "Send it?" must never count as an answer.
  if (isEcho(text, audible(scene))) return 'echo';
  if (!scene.ask) return isFiller(text) && !saidQuestion(scene) ? 'filler' : 'words';
  // Neither a "mm-hm" nor a "yes" to something else may settle a question, or pass it over.
  if (isYes(text, scene.ask.kind) || isNo(text))
    return scene.person?.canAnswer ? 'words' : 'filler';
  return isFiller(text) ? 'filler' : 'words';
}

/** Sounds like Frink, yet may be the person choosing what they have just heard. Never while a yes is
 * waited for: Frink's own "Send it?" must not be its answer. */
export const mayAnswer = (scene: Scene, isOption: boolean) =>
  !scene.ask && (isOption || (scene.person?.over === 'tail' && saidQuestion(scene)));
