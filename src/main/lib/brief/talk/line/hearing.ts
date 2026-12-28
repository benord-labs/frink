import type { TalkProblem } from '../../../../../shared/types/talk';
import type { Heard } from '../../../../../shared/types/voice/listening';
import type { TurnEvent } from '../turn';

export const again = (text: string): TalkProblem => ({ text, fix: 'retry' });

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
export function createHearing(hearing: Hearing): (heard: Heard) => void {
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
