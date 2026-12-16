import type { PrWatch } from './store';

export type PrWatchTone = 'muted' | 'amber' | 'green' | 'purple' | 'red';
type Look = { tone: PrWatchTone; label: string };

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

function phaseLook(snapshot: NonNullable<PrWatch['snapshot']>): Look {
  switch (snapshot.phase) {
    case 'failing':
      return {
        tone: 'amber',
        label: `${plural(snapshot.failing.length, 'check')} failing: ${snapshot.failing.join(', ')}`,
      };
    case 'conflict':
      return { tone: 'amber', label: 'Conflicts with the base branch' };
    case 'ready':
      return { tone: 'green', label: 'Ready to merge' };
    case 'draft':
      return { tone: 'muted', label: 'Draft' };
    default:
      return { tone: 'muted', label: 'Checks running' };
  }
}

/** One colour and one line for a watch: why it stopped wins over what the PR is doing. */
export function describePrWatch(watch: Pick<PrWatch, 'status' | 'snapshot'>): Look {
  const snapshot = watch.snapshot;
  if (snapshot?.phase === 'merged') return { tone: 'purple', label: 'Merged' };
  if (watch.status === 'paused') return { tone: 'red', label: snapshot?.note ?? 'Paused' };
  if (watch.status === 'stopped') return { tone: 'muted', label: 'Not watching' };
  if (snapshot?.phase === 'closed') return { tone: 'muted', label: 'Closed' };
  if (watch.status === 'ended') {
    return { tone: 'muted', label: snapshot?.note ?? 'Stopped watching' };
  }
  if (snapshot?.note) return { tone: 'red', label: snapshot.note };
  if (!snapshot) return { tone: 'muted', label: 'Checking' };
  const look = phaseLook(snapshot);
  if (snapshot.ignored.length === 0) return look;
  const ignored = `Not counted, also failing on the base branch: ${snapshot.ignored.join(', ')}`;
  return { ...look, label: `${look.label} · ${ignored}` };
}

/** Everything the sidebar's PR icon shows: colour, line, icon, and which menu actions apply. A
 *  stopped watch, or one that ended without merging, shows only on hover, where Watch again is. */
export function prWatchView(watch: Pick<PrWatch, 'status' | 'snapshot'>) {
  const { tone, label } = describePrWatch(watch);
  const phase = watch.snapshot?.phase;
  const icon: 'merged' | 'closed' | 'open' =
    phase === 'merged' || phase === 'closed' ? phase : 'open';
  return {
    tone,
    title: `PR #${watch.snapshot?.number ?? ''} · ${label}`,
    icon,
    quiet: watch.status === 'stopped' || (watch.status === 'ended' && phase !== 'merged'),
    canStop: watch.status === 'watching' || watch.status === 'paused',
    resumeLabel:
      watch.status === 'paused'
        ? 'Resume watching'
        : watch.status === 'stopped'
          ? 'Watch again'
          : null,
  };
}
