import { useEffect, useState } from 'react';

/** Long enough to ride out a brief streaming gap (e.g. moving the chat) without a flicker. */
const SETTLE_DELAY_MS = 600;

/** The streaming flag with its fall debounced: true applies at once, false only once it holds. */
export function useStableStreaming(isStreaming: boolean): boolean {
  const [stable, setStable] = useState(isStreaming);
  useEffect(() => {
    if (isStreaming) {
      setStable(true);
      return;
    }
    const timer = setTimeout(() => setStable(false), SETTLE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isStreaming]);
  return stable;
}

/** Counts streaming stretches. It steps each time streaming starts, even inside the settle delay,
 * so a wake burst that follows a turn at once still reads as a new stretch of work. */
export function useStreamingStretch(isStreaming: boolean): number {
  const [seen, setSeen] = useState({ isStreaming, stretch: 0 });
  if (seen.isStreaming !== isStreaming) {
    setSeen({ isStreaming, stretch: seen.stretch + (isStreaming ? 1 : 0) });
  }
  return seen.stretch;
}
