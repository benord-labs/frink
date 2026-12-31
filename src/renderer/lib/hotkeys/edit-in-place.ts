import type { KeyboardEvent } from 'react';

/** Keys of a text that is its own edit box: Enter keeps the new words, Escape the old ones. */
export const editKeys =
  (old: string) =>
  (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>): void => {
    if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') event.currentTarget.value = old;
    event.currentTarget.blur();
  };
