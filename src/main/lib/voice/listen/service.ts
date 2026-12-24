import type { DownloadState } from '../../../../shared/types/voice';
import type { Heard, ListeningStart } from '../../../../shared/types/voice/listening';
import type { createInstall } from '../local/install';
import type { createListener, Session } from './engine';
import { ACTIVITY, TURN, WORDS } from './files';
import type { createMicrophone } from './microphone';

type ListeningDeps = {
  install: ReturnType<typeof createInstall>;
  listener: ReturnType<typeof createListener>;
  microphone: ReturnType<typeof createMicrophone>;
};

/** A session's id, chosen by the caller, and the window whose microphone it listens to. `quick`:
 * a conversation, where each thought is waited for. */
export type ListeningRequest = { id: string; senderId: number | undefined; quick?: boolean };

export function createListeningService({ install, listener, microphone }: ListeningDeps) {
  let open: (ListeningRequest & { session: Session }) | null = null;
  let removal: Promise<unknown> = Promise.resolve();

  return {
    install,
    openMicrophoneSettings: microphone.openSettings,
    /** Starts listening, in place of any session already open. Words go to `onHeard`. */
    async start(
      request: ListeningRequest,
      onHeard: (heard: Heard) => void,
    ): Promise<ListeningStart> {
      if (!install.installed()) return 'download';
      if (!(await microphone.ask())) return 'blocked';
      await removal;
      const found = install.installed();
      if (!found) return 'download';
      const files = {
        library: found.library,
        activity: found.at(ACTIVITY),
        turn: found.at(TURN),
        words: found.at(WORDS),
        backend: found.backend,
      };
      open = { ...request, session: listener.start(request, files, onHeard) };
      return 'started';
    },
    /** The session with this id, while it is the open one. */
    session: (id: string): Session | null => (open?.id === id ? open.session : null),
    /** Takes a block only from the window whose session it is. */
    audio(senderId: number, id: string, samples: Float32Array): void {
      if (open?.id === id && open.senderId === senderId) open.session.audio(samples);
    },
    remove(): Promise<DownloadState> {
      const removed = listener.stop().then(() => install.remove());
      removal = removed.catch(() => {});
      return removed;
    },
  };
}
