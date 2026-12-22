import { availableParallelism } from 'node:os';
import { openSpeechModel } from './audio-cpp';
import type { FromWorker, SpeechJob } from './engine';
import { sayAll } from './say';

// Runs in its own process, because each call into the model blocks until it is done.

/** Opens the model, says so, then answers jobs in the order they arrive. */
function serve(port: Electron.ParentPort): void {
  const send = (message: FromWorker) => port.postMessage(message);
  const [libraryPath, modelPath, backend] = process.argv.slice(2);
  const threads = Math.max(1, Math.min(8, availableParallelism() - 1));
  try {
    const model = openSpeechModel(libraryPath, modelPath, backend, threads);
    send({ kind: 'open' });
    port.on('message', ({ data }: { data: SpeechJob }) => {
      try {
        send({ kind: 'audio', audio: sayAll(model, data) });
      } catch (error) {
        send({ kind: 'failed', reason: String(error) });
      }
    });
  } catch (error) {
    send({ kind: 'failed', reason: String(error) });
  }
}

// Absent wherever this file is imported rather than started as a process.
if (process.parentPort) serve(process.parentPort);
