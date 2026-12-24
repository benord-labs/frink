import type { Heard } from '../../../../shared/types/voice/listening';
import type { FromListener, ToListener } from './engine';
import { createHearing, type Ears } from './hearing';
import { openListeningModels } from './models';

// Runs in its own process, because each call into a model blocks until it is done.

/** Hears one session at a time; what comes late for an earlier one is left alone. */
export function followSessions(newEars: () => Ears, send: (message: FromListener) => void) {
  let session: { id: string; hearing: ReturnType<typeof createHearing> } | null = null;
  return (message: ToListener): void => {
    if (message.kind === 'start') {
      const { id, quick } = message;
      const emit = (heard: Heard) => send({ kind: 'heard', id, heard });
      session = { id, hearing: createHearing(newEars(), emit, quick) };
    } else if (session?.id === message.id) {
      if (message.kind === 'audio') session.hearing.hear(message.samples);
      else if (message.kind === 'hurry') session.hearing.hurry();
      else {
        if (message.kind === 'finish') session.hearing.finish();
        session = null;
      }
    }
  };
}

/** Opens the models, says so, then follows one session at a time. */
function serve(port: Electron.ParentPort): void {
  const send = (message: FromListener) => port.postMessage(message);
  const [library, activity, turn, words, backend] = process.argv.slice(2);
  /** What goes wrong inside a model may leave it unusable, so the whole process is given up. */
  const orBreak = (run: () => void) => {
    try {
      run();
    } catch (error) {
      send({ kind: 'broken', reason: String(error) });
    }
  };
  orBreak(() => {
    const newEars = openListeningModels({ library, activity, turn, words }, backend);
    const follow = followSessions(newEars, send);
    port.on('message', ({ data }: { data: ToListener }) => orBreak(() => follow(data)));
    send({ kind: 'opened' });
  });
}

// Absent wherever this file is imported rather than started as a process.
if (process.parentPort) serve(process.parentPort);
