import { afterEach, expect, it, vi } from 'vitest';
import { playSystemVoice } from './system-voice';

afterEach(() => vi.unstubAllGlobals());

it('names each sentence as the computer starts on it', () => {
  type Utterance = {
    onstart?: () => void;
    onend?: () => void;
    onerror?: (event: { error: string }) => void;
  };
  const spoken: Utterance[] = [];
  vi.stubGlobal('SpeechSynthesisUtterance', class {});
  vi.stubGlobal('speechSynthesis', { speak: (utterance: Utterance) => spoken.push(utterance) });
  const onSentence = vi.fn();
  const events = { onStart: vi.fn(), onSentence, onFinish: vi.fn(), onError: vi.fn() };
  playSystemVoice(['First.', 'Second.'], { voice: null, speed: 1, ...events });

  expect(onSentence).not.toHaveBeenCalled();
  spoken[0].onstart?.();
  spoken[0].onend?.();
  expect(onSentence.mock.calls).toEqual([[0]]);
  spoken[1].onstart?.();
  expect(onSentence.mock.calls).toEqual([[0], [1]]);
  spoken[1].onerror?.({ error: 'audio-hardware' });
  expect(events.onError).toHaveBeenCalledWith("Your computer's voice stopped working. Try again.");
});
