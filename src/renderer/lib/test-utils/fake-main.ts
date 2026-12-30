import superjson from 'superjson';
import type { BriefShown } from '../../../shared/types/brief';
import type { ExplainText } from '../../../shared/types/explain';
import type { Notice } from '../../../shared/types/notice';
import type { TalkState } from '../../../shared/types/talk';
import type { DownloadState, VoiceChunk, VoiceEnd } from '../../../shared/types/voice';
import type { ListeningAudio, ListeningHeard } from '../../../shared/types/voice/listening';

type Value = Parameters<typeof superjson.serialize>[0];
type Wire = ReturnType<typeof superjson.serialize>;
/** Answers one tRPC call the way the main-process router would. */
type Answer = (op: { path: string; input: Value }) => Promise<Value>;
type Broadcast =
  | VoiceChunk
  | VoiceEnd
  | DownloadState
  | ExplainText
  | ListeningHeard
  | TalkState
  | BriefShown
  | Notice[]
  | Record<string, never>;
type Listener = (data: Broadcast) => void;
type Reply = { id: number } & ({ result: { type: 'data'; data: Wire } } | { error: Wire });

type Request = {
  operation: { id: number; path: string; input: Parameters<typeof superjson.deserialize>[0] };
};

/**
 * Stands in for the preload bridge, so code using `trpcClient` runs unmocked. Call it inside
 * `vi.hoisted`: `lib/trpc` looks for the bridge as it is imported.
 */
export function installFakeMain() {
  const listeners = new Map<string, Set<Listener>>();
  let reply = (_message: Reply): void => {};
  const answer: Answer = async () => undefined;
  const audio: ListeningAudio[] = [];
  const main = {
    answer,
    /** Every block of microphone audio the window sent. */
    audio,
    /** Sends a broadcast to the window. */
    send(channel: string, data: Broadcast) {
      for (const listener of listeners.get(channel) ?? []) listener(data);
    },
  };
  Object.assign(globalThis, {
    electronTRPC: {
      onMessage: (callback: typeof reply) => (reply = callback),
      sendMessage: ({ operation: { id, path, input } }: Request) =>
        main.answer({ path, input: superjson.deserialize(input) }).then(
          (data) => reply({ id, result: { type: 'data', data: superjson.serialize(data) } }),
          ({ message }: Error) =>
            reply({ id, error: superjson.serialize({ message, code: -32_603, data: {} }) }),
        ),
    },
    desktopApi: {
      on(channel: string, callback: Listener) {
        const own = listeners.get(channel) ?? new Set();
        listeners.set(channel, own.add(callback));
        return () => own.delete(callback);
      },
      listening: {
        sendAudio: (id: string, samples: Float32Array) => audio.push({ id, samples }),
      },
    },
  });
  return main;
}
