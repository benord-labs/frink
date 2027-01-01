import type { TextStyle } from 'react-native';

/** One line of message text, before Dynamic Type scaling. */
export const LINE = 22;
/** Lines the message box grows to before it scrolls. */
export const MAX_LINES = 6;

/** The box around the text: its padding, the gap in it and the row with Send. */
const AROUND = 78;

/** How many lines show before it scrolls, in the height there is for the box and what stands on it. */
export function linesThatFit(room: number | undefined, others: number, line: number) {
  if (!room) return MAX_LINES;
  const fits = Math.floor((room - others - AROUND) / line);
  return Math.min(MAX_LINES, Math.max(1, fits));
}

type Sizing = { style: TextStyle; scrollEnabled: boolean; measure: boolean };

/**
 * How the message box sizes itself.
 *
 * On a phone the text view grows with its content between one line and MAX_LINES, then scrolls,
 * like any chat box. Nothing is measured or fixed by hand: pinning the height to a count derived
 * from `onContentSizeChange`, turning scrolling off below the cap and setting `lineHeight` made
 * iOS clip the text with no way to scroll back to the first line.
 *
 * A web textarea never grows or reports a shrinking size, so the web preview alone keeps the
 * measured height: a fixed number of lines, scrolling only past the cap.
 */
export function messageInputSizing(
  web: boolean,
  line: number,
  contentHeight: number,
  hasText: boolean,
  most = MAX_LINES,
): Sizing {
  if (!web)
    return {
      style: { minHeight: line, maxHeight: line * most, textAlignVertical: 'top' },
      scrollEnabled: true,
      measure: false,
    };
  // A cleared draft collapses at once; web textareas never report a shrinking scroll height.
  const lines = hasText ? Math.max(1, Math.round(contentHeight / line)) : 1;
  return {
    style: { height: Math.min(lines, most) * line, lineHeight: LINE },
    scrollEnabled: lines > most,
    measure: true,
  };
}
