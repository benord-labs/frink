import { Button } from '@benord-labs/frink-primitives';
import { Globe } from 'lucide-react';
import { type ReactElement, useId, useState } from 'react';
import { pageRows, todayWords, trailWords } from '../../../../../shared/lib/bot/pages';
import type { BotTrail } from '../../../../../shared/types/bot';
import { pastWhen } from '@/lib/bot/bot-when';
import { cn } from '@/lib/utils';
import { BOT_ROW_CLASS } from '../BotRow';

export type BotPagesProps = {
  /** Newest first; undefined until they are read. */
  trails: BotTrail[] | undefined;
  /** Epoch ms that the times are read against. */
  now: number;
};

function Trail({ trail, now }: { trail: BotTrail; now: number }) {
  const [isOpen, setOpen] = useState(false);
  const listId = useId();
  const from = [trail.app, trailWords(trail)].filter(Boolean).join(' · ');
  return (
    <li>
      <Button
        variant="ghost"
        size="auto"
        aria-expanded={isOpen}
        aria-controls={listId}
        className={cn(
          BOT_ROW_CLASS,
          'justify-start py-1.5 text-left font-normal tracking-normal focus-visible:ring-inset focus-visible:ring-offset-0',
        )}
        onClick={() => setOpen(!isOpen)}
      >
        <span className="flex w-5 shrink-0 justify-center">
          <Globe className="size-[18px] text-muted-foreground" strokeWidth={1.75} aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">{trail.title}</span>
          <span className="block truncate text-[13px] leading-[18px] text-muted-foreground">
            {from}
          </span>
        </span>
        <span className="shrink-0 text-sm text-muted-foreground">{pastWhen(trail.at, now)}</span>
      </Button>
      <ol
        id={listId}
        hidden={!isOpen}
        className="pr-2.5 pb-2.5 pl-[43px] text-[13px] leading-[18px]"
      >
        {pageRows(trail).map(({ place, time }, n) => (
          <li key={n} className="flex gap-3 py-1">
            <span className="min-w-0 flex-1 wrap-anywhere">{place}</span>
            <span className="shrink-0 text-muted-foreground">{time}</span>
          </li>
        ))}
      </ol>
    </li>
  );
}

/** The pages each job was on, and for how long. */
export function BotPages({ trails, now }: BotPagesProps): ReactElement {
  if (!trails) return <></>;
  if (trails.length === 0) {
    return <p className="py-11 text-center text-sm text-muted-foreground">Nothing yet</p>;
  }
  const today = todayWords(trails, now);
  return (
    <>
      {today && <p className="px-2.5 pt-0.5 pb-1 text-[13px] text-muted-foreground">{today}</p>}
      <ul>
        {trails.map((trail) => (
          <Trail key={trail.id} trail={trail} now={now} />
        ))}
      </ul>
    </>
  );
}
