import { expect, it, vi } from 'vitest';
import { LISTENING_AUDIO } from '../shared/types/voice/listening';
import { createListeningApi } from './listening';

it('sends audio on the channel the main process listens to', () => {
  const send = vi.fn();
  const samples = new Float32Array(1);
  createListeningApi({ send }).sendAudio('a', samples);
  expect(send).toHaveBeenCalledWith(LISTENING_AUDIO, { id: 'a', samples });
});
