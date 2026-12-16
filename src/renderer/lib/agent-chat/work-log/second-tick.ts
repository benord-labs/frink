const TICK_MS = 1000;

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

/** One clock shared by every live timer on screen; it runs only while something is subscribed. */
export function subscribeSecondTick(listener: () => void): () => void {
  listeners.add(listener);
  timer ??= setInterval(() => {
    for (const notify of listeners) notify();
  }, TICK_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0 || timer === undefined) return;
    clearInterval(timer);
    timer = undefined;
  };
}

/**
 * Ref-callback body that keeps a node's text current on the shared clock. It writes the DOM
 * directly, so a ticking timer never re-renders the transcript around it.
 */
export function tickTextContent(node: HTMLElement, format: (nowMs: number) => string): () => void {
  const write = () => {
    const text = format(Date.now());
    if (node.textContent !== text) node.textContent = text;
  };
  write();
  return subscribeSecondTick(write);
}
