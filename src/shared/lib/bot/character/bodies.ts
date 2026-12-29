import type { BotProfile } from '../../../types/bot';

/** Drawn in a 32 by 32 box: the body, both eyes, and where a hat sits. */
export type BodyDrawing = {
  /** Null for Frink, who is drawn from `FRINK_PIXELS`. */
  paths: string[] | null;
  /** Rounds the corners of a body whose path has sharp ones. */
  stroke?: number;
  eyes: { left: number; right: number; y: number };
  hat: { x: number; y: number; tilt: number };
};

/** Every shape is a path, which an `<svg>` on the computer and one on the phone both draw. */
export const circle = (cx: number, cy: number, r: number): string =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;

export const BODY_DRAWINGS: Record<BotProfile['body'], BodyDrawing> = {
  pebble: {
    paths: [
      'M9.5 6.5c4.6-4 12.3-2.6 15.5 2.6 3.4 5.6 2.6 13.8-3.2 17.3-5.4 3.2-13.6 2.6-16.4-3.6-1.8-4.1.5-6.5 1.6-9.5.8-2.3.1-4.6 2.5-6.8z',
    ],
    eyes: { left: 13.1, right: 19.1, y: 14.5 },
    hat: { x: 16.2, y: 5, tilt: 6 },
  },
  round: {
    paths: ['M16 3c7.5 0 13 5.6 13 13.2C29 23.6 23.4 29 16 29S3 23.6 3 16.2C3 8.6 8.5 3 16 3z'],
    eyes: { left: 12.6, right: 19.4, y: 14.6 },
    hat: { x: 16, y: 4.2, tilt: 0 },
  },
  egg: {
    paths: ['M16 3c6.2 0 11 8.2 11 15.6C27 25 22.2 29 16 29S5 25 5 18.6C5 11.2 9.8 3 16 3z'],
    eyes: { left: 12.8, right: 19.2, y: 16.5 },
    hat: { x: 16, y: 5, tilt: 0 },
  },
  ghost: {
    paths: [
      'M5 15.5C5 8.6 9.9 3 16 3s11 5.6 11 12.5v12.1c0 .9-1 1.3-1.6.7L23 26.2l-2.4 2.1a1 1 0 0 1-1.3 0L16 25.6l-3.3 2.7a1 1 0 0 1-1.3 0L9 26.2l-2.4 2.1c-.6.6-1.6.2-1.6-.7z',
    ],
    eyes: { left: 12.5, right: 19.5, y: 14.5 },
    hat: { x: 16, y: 4.4, tilt: 0 },
  },
  drop: {
    paths: ['M16 3.5s10.5 9.8 10.5 16.5a10.5 10.5 0 0 1-21 0C5.5 13.3 16 3.5 16 3.5z'],
    eyes: { left: 12.6, right: 19.4, y: 19.5 },
    hat: { x: 16, y: 8.5, tilt: 0 },
  },
  star: {
    paths: ['M16 5l3.7 6.9 7.7 1.4-5.4 5.6 1.1 7.8-7.1-3.4-7.1 3.4 1.1-7.8-5.4-5.6 7.7-1.4z'],
    stroke: 3.5,
    eyes: { left: 13.6, right: 18.4, y: 16.5 },
    hat: { x: 16, y: 7.4, tilt: 0 },
  },
  block: {
    paths: ['M16 4c9.4 0 12 2.6 12 12s-2.6 12-12 12S4 25.4 4 16 6.6 4 16 4z'],
    eyes: { left: 12.4, right: 19.6, y: 15 },
    hat: { x: 16, y: 5, tilt: 0 },
  },
  flower: {
    paths: [
      circle(16, 16, 9),
      circle(16, 7.5, 5),
      circle(24, 13, 5),
      circle(21, 23, 5),
      circle(11, 23, 5),
      circle(8, 13, 5),
    ],
    eyes: { left: 13, right: 19, y: 16 },
    hat: { x: 16, y: 5, tilt: 0 },
  },
  cloud: {
    paths: [
      circle(11, 18.5, 6.5),
      circle(18.5, 13.5, 8),
      circle(23.5, 20, 5.5),
      'M8.75 19h15a3.75 3.75 0 0 1 0 7.5h-15a3.75 3.75 0 0 1 0-7.5z',
    ],
    eyes: { left: 14.6, right: 20.4, y: 17 },
    hat: { x: 18.4, y: 7.4, tilt: 4 },
  },
  frink: {
    paths: null,
    eyes: { left: 11.9, right: 20.1, y: 19.7 },
    hat: { x: 16, y: 8.4, tilt: 0 },
  },
};
