/** What one row of the Agents tab says about its agent's state, from main's record. "May be
 * stuck" is a hedged, display-only guess: it never ends anything. */

import type { AgentActivity } from '../../../../shared/types/wake-hold/agent-activity';

export type DisplayState =
  | 'needs-you'
  | 'maybe-stuck'
  | 'failed'
  | 'working'
  | 'starting'
  | 'paused'
  | 'up-next'
  | 'stopped'
  | 'ended'
  | 'done';

/** Exhaustive and unique, so a new state fails to compile instead of sorting anywhere. */
export const DISPLAY_RANK: Record<DisplayState, number> = {
  'needs-you': 0,
  'maybe-stuck': 1,
  failed: 2,
  working: 3,
  starting: 4,
  paused: 5,
  'up-next': 6,
  stopped: 7,
  ended: 8,
  done: 9,
};

/** How a state reads when said alone, e.g. as a tile's accessible name. */
export const STATE_LABEL: Record<DisplayState, string> = {
  'needs-you': 'Needs you',
  'maybe-stuck': 'May be stuck',
  failed: 'Failed',
  working: 'Working',
  starting: 'Starting',
  paused: 'Paused',
  'up-next': 'Up next',
  stopped: 'Stopped',
  ended: 'Ended',
  done: 'Done',
};

/** Failure lines in a true red: the dark theme's pastel red reads pink beside the avatars. */
export const FAILURE_RED = 'dark:[--color-destructive:var(--color-red-400)]';

export const LIVE_STATES: ReadonlySet<DisplayState> = new Set([
  'needs-you',
  'maybe-stuck',
  'working',
  'starting',
  'paused',
  'up-next',
]);

/** An agent with nothing in flight that has said nothing for this long reads as quiet. */
export const QUIET_AFTER_MS = 3 * 60_000;
/** Quiet this long with no tool in flight, it may be stuck. A tool in flight never counts: a long
 * build or test run is real work, and the CLI's heartbeats prove it still runs. */
export const MAYBE_STUCK_AFTER_MS = 10 * 60_000;

export type DisplayContext = { now: number };

export function displayState(entry: AgentActivity, context: DisplayContext): DisplayState {
  // A permission card it asked for is open: whatever it was doing, it waits on the user now.
  if (entry.waitingOnYou && entry.status === 'running') return 'needs-you';
  switch (entry.status) {
    case 'done':
    case 'failed':
    case 'stopped':
    case 'ended':
    case 'paused':
      return entry.status;
    case 'queued':
      return 'up-next';
    case 'running':
      return runningState(entry, context);
  }
}

function runningState(entry: AgentActivity, context: DisplayContext): DisplayState {
  // Only an agent's own steps are watched closely enough to guess it may be stuck.
  if (entry.kind !== 'agent') return 'working';
  if (entry.retry || seemsStuck(entry, context)) return 'maybe-stuck';
  return entry.tool || entry.lastStep || entry.summary || entry.steps ? 'working' : 'starting';
}

/** Silent this long with no step in flight. */
function seemsStuck(entry: AgentActivity, context: DisplayContext): boolean {
  if (entry.tool) return false;
  return context.now - entry.lastActivityAt >= MAYBE_STUCK_AFTER_MS;
}

export function isQuiet(entry: AgentActivity, now: number): boolean {
  return entry.kind === 'agent' && !entry.tool && now - entry.lastActivityAt >= QUIET_AFTER_MS;
}
