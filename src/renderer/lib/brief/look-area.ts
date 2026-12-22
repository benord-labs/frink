import type { LookArea } from '../../../shared/types/brief';

type Point = { x: number; y: number };
type Frame = { left: number; top: number; width: number; height: number };

/** A smaller box is a click or a slip, not a choice. */
const MIN_SHARE = 0.02;

const share = (at: number, start: number, length: number) =>
  Math.min(1, Math.max(0, (at - start) / length));

/** The part of a picture between two pointer positions, or null when it is too small to mean one. */
export function areaBetween(frame: Frame, from: Point, to: Point): LookArea | null {
  if (!frame.width || !frame.height) return null;
  const xs = [from.x, to.x].map((x) => share(x, frame.left, frame.width));
  const ys = [from.y, to.y].map((y) => share(y, frame.top, frame.height));
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  const [width, height] = [Math.max(...xs) - x, Math.max(...ys) - y];
  return width < MIN_SHARE || height < MIN_SHARE ? null : { x, y, width, height };
}
