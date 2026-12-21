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
  if (snapshot?.phase === 'merged' && !snapshot.note) return { tone: 'purple', label: 'Merged' };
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

const TONE_RANK: Record<PrWatchTone, number> = { red: 0, amber: 1, muted: 2, green: 3, purple: 4 };

type WatchLook = Pick<PrWatch, 'status' | 'snapshot' | 'prUrl'>;

/** One watched PR in the sidebar menu: its line, and which actions apply. */
export function prWatchView(watch: WatchLook) {
  const { tone, label } = describePrWatch(watch);
  const phase = watch.snapshot?.phase;
  const icon: 'merged' | 'closed' | 'open' =
    phase === 'merged' || phase === 'closed' ? phase : 'open';
  const resumeLabels: Partial<Record<PrWatch['status'], string>> = {
    paused: 'Resume watching',
    stopped: 'Watch again',
  };
  const number = watch.snapshot?.number ?? Number(watch.prUrl.match(/\/pull\/(\d+)/)?.[1] ?? 0);
  return {
    tone,
    number,
    title: `PR #${number} · ${label}`,
    icon,
    quiet: watch.status === 'stopped' || (watch.status === 'ended' && phase !== 'merged'),
    canStop: watch.status === 'watching' || watch.status === 'paused',
    resumeLabel: resumeLabels[watch.status] ?? null,
  };
}

/** The sidebar icon for every PR a chat watches: the most urgent sets its colour and icon. It
 *  shows only on hover or focus when none still needs a look (all stopped or closed). */
export function prWatchGroupView<T extends WatchLook>(watches: readonly T[]) {
  const items = watches.map((watch) => ({ watch, ...prWatchView(watch) }));
  const live = items.filter((item) => !item.quiet);
  const lead = [...(live.length > 0 ? live : items)].sort(
    (a, b) => TONE_RANK[a.tone] - TONE_RANK[b.tone],
  )[0];
  return {
    lead,
    items,
    quiet: live.length === 0,
    title: items.map((item) => item.title).join('\n'),
  };
}
