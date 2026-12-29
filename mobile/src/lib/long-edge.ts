const LONG_EDGE = 2048;

/** The resize that caps the long edge, or null when the photo is already small enough. */
export function longEdgeResize({ width = 0, height = 0 }: { width?: number; height?: number }) {
  if (Math.max(width, height) <= LONG_EDGE) return null;
  return width >= height ? { width: LONG_EDGE } : { height: LONG_EDGE };
}
