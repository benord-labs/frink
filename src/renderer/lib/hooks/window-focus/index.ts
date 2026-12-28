import { useSyncExternalStore } from 'react';

function onChange(listener: () => void): () => void {
  window.addEventListener('focus', listener);
  window.addEventListener('blur', listener);
  return () => {
    window.removeEventListener('focus', listener);
    window.removeEventListener('blur', listener);
  };
}

/** Whether this window is the one in front. */
export function useIsWindowInFront(): boolean {
  return useSyncExternalStore(onChange, () => document.hasFocus());
}
