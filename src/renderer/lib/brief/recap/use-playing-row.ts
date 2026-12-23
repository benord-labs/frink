import { type RefObject, useEffect } from 'react';
import { usePrefersReducedMotion } from '../../../hooks/use-prefers-reduced-motion';

/** Keeps the row being read aloud in view. */
export function usePlayingRow(row: RefObject<HTMLElement | null>, isPlaying: boolean): void {
  const prefersReducedMotion = usePrefersReducedMotion();
  useEffect(() => {
    if (!isPlaying) return;
    const behavior = prefersReducedMotion ? 'instant' : 'smooth';
    row.current?.scrollIntoView({ block: 'nearest', behavior });
  }, [row, isPlaying, prefersReducedMotion]);
}
