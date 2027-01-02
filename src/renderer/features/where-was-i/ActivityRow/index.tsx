import { Button } from '@benord-labs/frink-primitives';
import { type ReactElement, useId } from 'react';
import { dayAndClock } from '../../../../shared/lib/bot/clock';
import type { Activity, Moment } from '../../../../shared/types/noticed';
import { NeverRead } from '../NeverRead';

const MOMENTS_SHOWN = 6;

/** The words that were on the screen, each with its time. */
function Moments({ moments, now }: { moments: Moment[]; now: number }): ReactElement {
  return (
    <ol>
      {moments.slice(-MOMENTS_SHOWN).map(({ id, at, says }, index) => (
        <li key={`${id}-${index}`} className="flex gap-3 py-0.5 text-xs text-muted-foreground">
          <time className="w-20 shrink-0 tabular-nums">
            {dayAndClock(new Date(at), new Date(now))}
          </time>
          <q className="min-w-0 wrap-anywhere">{says}</q>
        </li>
      ))}
    </ol>
  );
}

type Props = { activity: Activity; now: number; isOpen: boolean; onToggle: () => void };

/** One thing the owner was doing. Pressing it shows what tells that. */
export function ActivityRow({ activity, now, isOpen, onToggle }: Props): ReactElement {
  const { title, places, claims, seen, to } = activity;
  const detailId = useId();
  const where = [...new Set(places.map(({ name, site }) => site ?? name))].join(', ');
  return (
    <li>
      <Button
        id={`activity-${activity.id}`}
        variant="ghost"
        size="auto"
        aria-expanded={isOpen}
        aria-controls={detailId}
        className="w-full items-baseline justify-between gap-3 rounded-lg px-2.5 py-2 text-left font-normal whitespace-normal"
        onClick={onToggle}
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-foreground wrap-anywhere">{title}</span>
          <span className="block text-xs text-muted-foreground wrap-anywhere">
            {[where, ...claims.slice(0, 1).map(({ says }) => says)].join(' · ')}
          </span>
        </span>
        <time className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {dayAndClock(new Date(to), new Date(now))}
        </time>
      </Button>
      {isOpen && (
        <div id={detailId} className="flex flex-col gap-2 px-2.5 pb-3">
          {claims.map(({ says, because }, index) => (
            <div key={says}>
              {/* The row itself says the first. */}
              {index > 0 && <p className="text-xs text-foreground wrap-anywhere">{says}</p>}
              <Moments moments={because} now={now} />
            </div>
          ))}
          {claims.length === 0 && <Moments moments={seen} now={now} />}
          <NeverRead places={places} />
        </div>
      )}
    </li>
  );
}
