const WIDTH = 240;
const HEIGHT = 320;
/** A strip longer than this either way shows its middle here, and all of it on a tap. */
const LONGEST = 2.5;

/** How big a picture stands in a chat: its own shape, no wider or taller than the limits. */
export function frameOf(ratio: number) {
  const shown = Math.min(Math.max(ratio, 1 / LONGEST), LONGEST);
  const width = Math.round(Math.min(WIDTH, HEIGHT * shown));
  return { width, height: Math.round(width / shown) };
}
