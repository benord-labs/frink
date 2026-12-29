import type { ViewStyle } from 'react-native';

const WIDTH = 240;
const HEIGHT = 320;
/** A strip longer than this either way shows its middle here, and all of it on a tap. */
const LONGEST = 2.5;
const CARD_HEIGHT = 260;
const TILE = 80;
const WHOLE: ViewStyle = { width: '100%', height: '100%' };

/** How a picture stands: by itself, across the top of a card, or as a tile beside words. */
export type PictureFit = 'alone' | 'card' | 'tile';

type Framing = { frame: ViewStyle; inner: ViewStyle };

/** The room a picture takes, and how it lies in it. By itself it keeps its own shape, no wider or
 * taller than the limits; a card shows the top of one that is too tall for it. */
export function frameOf(ratio: number, fit: PictureFit): Framing {
  const shown = Math.min(Math.max(ratio, 1 / LONGEST), LONGEST);
  if (fit === 'tile') return { frame: { width: TILE, height: TILE }, inner: WHOLE };
  if (fit === 'card')
    return {
      frame: { width: '100%', maxHeight: CARD_HEIGHT },
      inner: { width: '100%', aspectRatio: shown },
    };
  const width = Math.round(Math.min(WIDTH, HEIGHT * shown));
  return { frame: { width, height: Math.round(width / shown) }, inner: WHOLE };
}
