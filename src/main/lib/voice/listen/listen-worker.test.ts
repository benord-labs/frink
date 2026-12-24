import { describe, expect, it } from 'vitest';
import { LISTENING_RATE } from '../../../../shared/types/voice/listening';
import type { FromListener } from './engine';
import type { Activity, Ears } from './hearing';
import { followSessions } from './listen-worker';

const seconds = (length: number) => new Float32Array(length * LISTENING_RATE);

/** One session, `a`, of someone who starts to speak at once. */
function setup(quick: boolean) {
  const sent: FromListener[] = [];
  let activity: Activity[] = [{ kind: 'start', at: 0 }];
  const ears: Ears = {
    activity: () => activity.splice(0),
    transcribe: () => 'Tell docs yes.',
    isFinished: () => true,
    now: () => 0,
  };
  const follow = followSessions(
    () => ears,
    (message) => sent.push(message),
  );
  follow({ kind: 'start', id: 'a', quick });
  follow({ kind: 'audio', id: 'a', samples: seconds(0.5) });
  return {
    follow,
    /** What was heard since the last look. */
    heard: () =>
      sent.splice(0).map((message) => (message.kind === 'heard' ? message.heard.kind : message)),
    stopSpeaking: (at: number) => (activity = [{ kind: 'end', at: at * LISTENING_RATE }]),
  };
}

describe('the listening process', () => {
  it('hurries the words of the open session, and leaves alone what is for another', () => {
    const { follow, heard } = setup(true);
    expect(heard()).toEqual(['speech']);
    follow({ kind: 'hurry', id: 'old' });
    expect(heard()).toEqual([]);
    follow({ kind: 'hurry', id: 'a' });
    expect(heard()).toEqual(['live']);
    follow({ kind: 'finish', id: 'a' });
    expect(heard().at(-1)).toBe('closed');
    follow({ kind: 'hurry', id: 'a' });
    expect(heard()).toEqual([]);
  });

  it.each([true, false])('answers a short pause only when asked to be quick (%s)', (quick) => {
    const { follow, heard, stopSpeaking } = setup(quick);
    stopSpeaking(0.5);
    follow({ kind: 'audio', id: 'a', samples: seconds(0.3) });
    expect(heard().includes('final')).toBe(quick);
  });
});
