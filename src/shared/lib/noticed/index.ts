import type { WatchState } from '../../types/noticed';
import { clock } from '../bot/clock';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** How long the owner can pause for; null until they turn it on again. */
export const PAUSES: { label: string; length: number | null }[] = [
  { label: '30 minutes', length: 30 * MINUTE_MS },
  { label: '1 hour', length: HOUR_MS },
  { label: 'Until I turn it on', length: null },
];

/** How far back the owner can have it forget; null is everything. */
export const FORGETS: { label: string; length: number | null }[] = [
  { label: 'The last 10 minutes', length: 10 * MINUTE_MS },
  { label: 'The last hour', length: HOUR_MS },
  { label: 'Everything', length: null },
];

const TROUBLE_WORDS: Record<Extract<WatchState, { is: 'blocked' }>['why'], string> = {
  locked: 'Not reading while the Mac is locked',
  asleep: 'Not reading while the Mac is asleep',
  'no permission':
    "Stopped: macOS doesn't let Frink read other apps. Allow it in System Settings, Privacy & Security, Accessibility, then turn it on again.",
  crashed: 'Stopped by itself. Turn it on again to go on.',
};

/** What it is doing now, the same in the menu bar and on the page. */
export function stateWords(state: WatchState): string {
  if (state.is === 'off') return 'Off. Nothing is read.';
  if (state.is === 'blocked') return TROUBLE_WORDS[state.why];
  if (state.is === 'paused')
    return state.until === null
      ? 'Paused until you turn it on'
      : `Paused until ${clock(new Date(state.until))}`;
  if (state.skips === 'forgotten') return 'On. Not reading this window until you go to another one';
  if (state.skips === 'not allowed') return 'On. Not reading this window';
  return 'On. Reading the window in front';
}

/** Whether the owner has to turn it on for it to go on. */
export const waitsForOwner = (state: WatchState): boolean =>
  state.is === 'paused' ||
  (state.is === 'blocked' && (state.why === 'crashed' || state.why === 'no permission'));
