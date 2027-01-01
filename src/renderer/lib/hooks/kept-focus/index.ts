import { type FocusEvent, useLayoutEffect, useRef } from 'react';

/** Keeps the place of someone who uses the keyboard when what had the focus goes away or is made
 * again elsewhere: it goes to what has the same id now, or else to `otherwise`. Nothing tells when
 * an element with the focus is removed, so the caller has to render again at the same moment. */
export function useKeptFocus(otherwise: string) {
  const held = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (!held.current || held.current.isConnected) return;
    const next = document.getElementById(held.current.id) ?? document.getElementById(otherwise);
    held.current = null;
    next?.focus();
  });
  return {
    onFocus: ({ target }: FocusEvent) => void (held.current = target),
    onBlur: () => void (held.current = null),
  };
}
