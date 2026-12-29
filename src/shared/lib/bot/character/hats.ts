import type { BotProfile } from '../../../types/bot';
import { circle } from './bodies';

type HatPath = { d: string; fill?: string; stroke?: string; strokeWidth?: number };

const box = (x: number, y: number, width: number, height: number, r: number): string => {
  const [w, h] = [width - 2 * r, height - 2 * r];
  return `M${x + r} ${y}h${w}a${r} ${r} 0 0 1 ${r} ${r}v${h}a${r} ${r} 0 0 1 ${-r} ${r}h${-w}a${r} ${r} 0 0 1 ${-r} ${-r}v${-h}a${r} ${r} 0 0 1 ${r} ${-r}z`;
};

/** Drawn around 0,0, the middle of the brim. */
export const HAT_DRAWINGS: Record<BotProfile['hat'], HatPath[]> = {
  none: [],
  crown: [
    { d: 'M-6 0-7-6.6l3.8 2.9L0-8l3.2 4.3L7-6.6 6 0z', fill: '#f2c14e' },
    { d: 'M-6 0h12v1.6H-6z', fill: '#d99a2b' },
    { d: circle(0, -8, 1), fill: '#ffe3a0' },
    { d: circle(-7, -6.8, 0.9), fill: '#ffe3a0' },
    { d: circle(7, -6.8, 0.9), fill: '#ffe3a0' },
  ],
  beanie: [
    { d: circle(0, -7.4, 2), fill: '#fff4e0' },
    { d: 'M-7.4.4C-7.6-4-4.4-6.6 0-6.6S7.6-4 7.4.4z', fill: '#e4574c' },
    { d: box(-8.2, -0.9, 16.4, 3.3, 1.6), fill: '#fff4e0' },
  ],
  party: [
    { d: 'M-5.4 1 0-10.4 5.4 1c-3.4 1.4-7.4 1.4-10.8 0z', fill: '#4d8df0' },
    {
      d: 'M-3.7-2.6 2.8-4.4l.9 1.9-8.4 2.3zM-2-6.2l3-1 .8 1.6-4.6 1.4z',
      fill: '#ffd968',
    },
    { d: circle(0, -10.6, 1.8), fill: '#ff8fb7' },
  ],
  sprout: [
    { d: 'M0 1.6C.2-1-.1-2.6 0-4.6', stroke: '#3f9a57', strokeWidth: 1.3 },
    { d: 'M0-4.2C-1-7.8-4-8.8-7-8.2-6.4-5-3.4-3.4 0-4.2z', fill: '#63c57a' },
    { d: 'M0-4.2C.6-8 3.6-9.8 7-9.4 6.8-6 3.6-3.6 0-4.2z', fill: '#4eb067' },
  ],
  cap: [
    { d: 'M-7 .6C-7-4.2-4-6.6 0-6.6S7-4.2 7 .6z', fill: '#3f6fd8' },
    { d: 'M4 .8c3.4-1 7.6-.4 9.4 1.4-2.6.9-6.6.6-9.4 0z', fill: '#2f57b3' },
    { d: 'M-7 .6h14.2v1.2H-7z', fill: '#2f57b3' },
    { d: circle(0, -6.6, 0.9), fill: '#2f57b3' },
  ],
  topper: [
    { d: 'M-4.9 0-5.4-9c3.4-1 7.4-1 10.8 0L4.9 0z', fill: '#34343c' },
    { d: 'M-5-2.8h10L4.9 0h-9.8z', fill: '#e4574c' },
    { d: box(-8.4, -0.8, 16.8, 2.2, 1.1), fill: '#34343c' },
  ],
  bow: [
    {
      d: 'M0-1.2C-2.6-4.8-6.6-5-7-3.8-7.6-1.8-7.4.8-6.6 1.8-5.4 3-2 1.6 0-.6z',
      fill: '#ff7aa8',
    },
    { d: 'M0-1.2C2.6-4.8 6.6-5 7-3.8 7.6-1.8 7.4.8 6.6 1.8 5.4 3 2 1.6 0-.6z', fill: '#ff7aa8' },
    { d: box(-1.7, -2.8, 3.4, 3.8, 1.4), fill: '#e2527f' },
  ],
  halo: [
    { d: 'M-6.6-5a6.6 2 0 1 0 13.2 0a6.6 2 0 1 0-13.2 0z', stroke: '#ffe08a', strokeWidth: 1.5 },
  ],
  chef: [
    {
      d: 'M-5.2.8v-3.4C-8.4-3-8.6-7.8-5-7.8-4-10.6 4-10.6 5-7.8c3.6 0 3.4 4.8.2 5.2V.8z',
      fill: '#fafafa',
    },
    { d: 'M-5.2-1.4H5.2V1.4H-5.2z', fill: '#dcdce2' },
  ],
};
