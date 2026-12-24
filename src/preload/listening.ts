import type { IpcRenderer } from 'electron';
import { LISTENING_AUDIO, type ListeningAudio } from '../shared/types/voice/listening';

/** The microphone's way to the listening session it was opened for. */
export const createListeningApi = (ipc: Pick<IpcRenderer, 'send'>) => ({
  sendAudio: (id: string, samples: Float32Array) =>
    ipc.send(LISTENING_AUDIO, { id, samples } satisfies ListeningAudio),
});

export type ListeningApi = ReturnType<typeof createListeningApi>;
