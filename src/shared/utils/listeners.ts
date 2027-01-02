/** Callbacks that hear about a change until they unsubscribe. */
export class Listeners extends Set<() => void> {
  /** Adds one and returns its unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.add(listener);
    return () => this.delete(listener);
  }

  /** Tells what `read` gives, at once and after every change. */
  watch<T>(read: () => T, tell: (now: T) => void): () => void {
    tell(read());
    return this.subscribe(() => tell(read()));
  }

  /** Settles once a change leaves it over, or it is already, or after `ms`. */
  until(isOver: () => boolean, ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const finish = () => {
        stop();
        clearTimeout(timer);
        signal?.removeEventListener('abort', finish);
        resolve();
      };
      const timer = setTimeout(finish, ms);
      const stop = this.subscribe(() => {
        if (isOver()) finish();
      });
      signal?.addEventListener('abort', finish, { once: true });
      if (isOver() || signal?.aborted) finish();
    });
  }
}
