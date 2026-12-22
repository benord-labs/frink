import type { Rectangle } from 'electron';

const WIDTH = 680;
const MAX_SHARE = 0.8;

/** Centred, a third of the way down, moving up only when a tall panel would run off the bottom. */
export function briefBounds(display: Rectangle, contentHeight: number): Rectangle {
  const width = Math.min(WIDTH, display.width);
  const height = Math.round(Math.min(contentHeight, display.height * MAX_SHARE));
  // What is left at full height is split evenly above and below.
  const lowestTop = display.height * ((1 + MAX_SHARE) / 2) - height;
  return {
    width,
    height,
    x: Math.round(display.x + (display.width - width) / 2),
    y: Math.round(display.y + Math.min(display.height / 3, lowestTop)),
  };
}
