import type { ReactElement } from 'react';
import { dayAndClock } from '../../../../shared/lib/bot/clock';
import type { Stretch } from '../../../../shared/types/noticed';
import { trpc } from '@/lib/trpc';

/** "9am to 10:30am", and with the day when that isn't today: "Mon 11pm to Tue 1am". */
function span({ from, to }: Stretch, now: number): string {
  const start = new Date(from);
  const end = to === null ? 'now' : dayAndClock(new Date(to), start);
  return `${dayAndClock(start, new Date(now))} to ${end}`;
}

/** Stretches of the day with their times, and what was in front or why that isn't known. */
export function Stretches({ stretches, now }: { stretches: Stretch[]; now: number }): ReactElement {
  return (
    <ul>
      {stretches.map((each) => (
        <li key={each.id} className="flex gap-3 px-2.5 py-2">
          <time className="w-36 shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">
            {span(each, now)}
          </time>
          {'gap' in each ? (
            <p className="text-sm text-muted-foreground">{each.gap}</p>
          ) : (
            <div className="min-w-0">
              <p className="text-sm text-foreground wrap-anywhere">{each.title}</p>
              <p className="text-xs text-muted-foreground">{each.place.site ?? each.place.name}</p>
              {each.says.map((line, index) => (
                <p key={index} className="text-xs text-muted-foreground wrap-anywhere">
                  <q>{line}</q>
                </p>
              ))}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** What was on the screen at a time, or with some words on it. Kept by the page no longer than it
 * shows, so what is forgotten is gone here too. */
export function Lookup({ query, now }: { query: string; now: number }): ReactElement | null {
  const { data: found } = trpc.noticed.find.useQuery({ query }, { gcTime: 0 });
  if (!found) return null;
  if (found.length === 0)
    return (
      <p className="px-2.5 py-2 text-sm text-muted-foreground">
        Nothing it read has that. It may have happened while it wasn't reading.
      </p>
    );
  return <Stretches stretches={found} now={now} />;
}
