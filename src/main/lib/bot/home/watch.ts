import log from 'electron-log';
import { onBotChanged } from '../runner';

/** How often work in progress is looked at again. */
const LOOK_MS = 3_000;

/** Gives a value at once, then again whenever it differs: right after the bot changes, and every few
 * seconds for what changes by itself. Returns the unsubscribe. */
export function watchBot<T>(read: () => Promise<T>, emit: (value: T) => void): () => void {
  let last: string | null = null;
  let isReading = false;
  let isStale = false;
  let stopped = false;
  const look = async (): Promise<void> => {
    isStale = isReading;
    if (isReading) return;
    isReading = true;
    try {
      const value = await read();
      const text = JSON.stringify(value);
      if (!stopped && text !== last) {
        last = text;
        emit(value);
      }
    } catch (error) {
      log.warn('[bot] its chat could not be read', error);
    }
    isReading = false;
    if (isStale && !stopped) await look();
  };
  const timer = setInterval(() => void look(), LOOK_MS);
  timer.unref();
  const unsubscribe = onBotChanged(() => void look());
  void look();
  return () => {
    stopped = true;
    clearInterval(timer);
    unsubscribe();
  };
}
