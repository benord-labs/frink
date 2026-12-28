import type { ReactElement } from 'react';
import type { BotProfile } from '../../../../../shared/types/bot';

type Hat = BotProfile['hat'];

/** Drawn around 0,0, the middle of the brim. */
const HATS: Record<Exclude<Hat, 'none'>, ReactElement> = {
  crown: (
    <>
      <path d="M-6 0-7-6.6l3.8 2.9L0-8l3.2 4.3L7-6.6 6 0z" fill="#f2c14e" />
      <path d="M-6 0h12v1.6H-6z" fill="#d99a2b" />
      <g fill="#ffe3a0">
        <circle cy="-8" r="1" />
        <circle cx="-7" cy="-6.8" r=".9" />
        <circle cx="7" cy="-6.8" r=".9" />
      </g>
    </>
  ),
  beanie: (
    <>
      <circle cy="-7.4" r="2" fill="#fff4e0" />
      <path d="M-7.4.4C-7.6-4-4.4-6.6 0-6.6S7.6-4 7.4.4z" fill="#e4574c" />
      <rect x="-8.2" y="-.9" width="16.4" height="3.3" rx="1.6" fill="#fff4e0" />
    </>
  ),
  party: (
    <>
      <path d="M-5.4 1 0-10.4 5.4 1c-3.4 1.4-7.4 1.4-10.8 0z" fill="#4d8df0" />
      <path d="M-3.7-2.6 2.8-4.4l.9 1.9-8.4 2.3zM-2-6.2l3-1 .8 1.6-4.6 1.4z" fill="#ffd968" />
      <circle cy="-10.6" r="1.8" fill="#ff8fb7" />
    </>
  ),
  sprout: (
    <>
      <path
        d="M0 1.6C.2-1-.1-2.6 0-4.6"
        stroke="#3f9a57"
        strokeWidth="1.3"
        strokeLinecap="round"
        fill="none"
      />
      <path d="M0-4.2C-1-7.8-4-8.8-7-8.2-6.4-5-3.4-3.4 0-4.2z" fill="#63c57a" />
      <path d="M0-4.2C.6-8 3.6-9.8 7-9.4 6.8-6 3.6-3.6 0-4.2z" fill="#4eb067" />
    </>
  ),
  cap: (
    <>
      <path d="M-7 .6C-7-4.2-4-6.6 0-6.6S7-4.2 7 .6z" fill="#3f6fd8" />
      <path d="M4 .8c3.4-1 7.6-.4 9.4 1.4-2.6.9-6.6.6-9.4 0z" fill="#2f57b3" />
      <path d="M-7 .6h14.2v1.2H-7z" fill="#2f57b3" />
      <circle cy="-6.6" r=".9" fill="#2f57b3" />
    </>
  ),
  topper: (
    <>
      <path d="M-4.9 0-5.4-9c3.4-1 7.4-1 10.8 0L4.9 0z" fill="#34343c" />
      <path d="M-5-2.8h10L4.9 0h-9.8z" fill="#e4574c" />
      <rect x="-8.4" y="-.8" width="16.8" height="2.2" rx="1.1" fill="#34343c" />
    </>
  ),
  bow: (
    <>
      <path
        d="M0-1.2C-2.6-4.8-6.6-5-7-3.8-7.6-1.8-7.4.8-6.6 1.8-5.4 3-2 1.6 0-.6z"
        fill="#ff7aa8"
      />
      <path d="M0-1.2C2.6-4.8 6.6-5 7-3.8 7.6-1.8 7.4.8 6.6 1.8 5.4 3 2 1.6 0-.6z" fill="#ff7aa8" />
      <rect x="-1.7" y="-2.8" width="3.4" height="3.8" rx="1.4" fill="#e2527f" />
    </>
  ),
  halo: <ellipse cy="-5" rx="6.6" ry="2" fill="none" stroke="#ffe08a" strokeWidth="1.5" />,
  chef: (
    <>
      <path
        d="M-5.2.8v-3.4C-8.4-3-8.6-7.8-5-7.8-4-10.6 4-10.6 5-7.8c3.6 0 3.4 4.8.2 5.2V.8z"
        fill="#fafafa"
      />
      <path d="M-5.2-1.4H5.2V1.4H-5.2z" fill="#dcdce2" />
    </>
  ),
};

/** One hat, for inside an `<svg>`. */
export function BotHat({ hat }: { hat: Hat }): ReactElement | null {
  return hat === 'none' ? null : HATS[hat];
}
