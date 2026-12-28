import { Button } from '@benord-labs/frink-primitives';
import { Check, ChevronRight } from 'lucide-react';
import { type ReactElement, useEffect, useId, useRef } from 'react';
import { Kbd } from '@/components/ui/kbd';
import { waitingText } from '@/lib/brief/brief-text';
import { usePlayingRow } from '@/lib/brief/recap/use-playing-row';
import type { BriefPanelState } from '@/lib/brief/use-brief-panel';
import { cn } from '@/lib/utils';
import { isMacOS } from '@/lib/utils/platform';
import type { BriefAnswer, BriefRow } from '../../../../../shared/types/brief';
import { PlayingMark } from '../BriefLines';

type BriefRowItemProps = { row: BriefRow; panel: BriefPanelState; writing: boolean };

type AnsweredRowProps = {
  row: BriefRow;
  panel: BriefPanelState;
  children: (reason: string | null) => ReactElement;
};

/** A line saying what was sent, or the row still waiting, with why its last answer was refused. */
export function AnsweredRow({ row, panel, children }: AnsweredRowProps): ReactElement {
  const answer = panel.answerOf.get(row.key);
  if (!answer || answer.state === 'refused') return children(answer?.reason ?? null);
  return <SentRow row={row} answer={answer} onUndo={() => panel.undoAnswer(answer)} />;
}

/** One thing that needs the person: open to answer it, or a line saying what was sent. */
export function BriefRowItem({ row, panel, writing }: BriefRowItemProps): ReactElement {
  return (
    <AnsweredRow row={row} panel={panel}>
      {(reason) => <WaitingRow row={row} panel={panel} writing={writing} reason={reason} />}
    </AnsweredRow>
  );
}

type SentRowProps = {
  row: Pick<BriefRow, 'title' | 'chat'>;
  answer: BriefAnswer;
  onUndo: () => void;
};

export function SentRow({ row, answer, onUndo }: SentRowProps): ReactElement {
  const held = answer.state === 'held';
  return (
    <li className="flex items-center gap-3 px-3 py-2 text-sm">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-muted-foreground">{row.title}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {held ? 'Sending' : 'Sent'} to {row.chat}: {answer.text}
        </span>
      </span>
      {held && answer.id ? (
        <Button variant="ghost" className="px-2" onClick={onUndo} aria-label={`Undo: ${row.title}`}>
          Undo
          <Kbd>{isMacOS() ? '⌘Z' : 'Ctrl+Z'}</Kbd>
        </Button>
      ) : (
        <Check className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      )}
    </li>
  );
}

function WaitingRow({
  row,
  panel,
  writing,
  reason,
}: BriefRowItemProps & { reason: string | null }): ReactElement {
  const open = panel.selected?.key === row.key;
  const item = useRef<HTMLLIElement>(null);
  const detailId = useId();
  const isPlaying = panel.recap.playingKey === row.key;
  usePlayingRow(item, isPlaying);

  useEffect(() => {
    if (open) item.current?.scrollIntoView({ block: 'nearest' });
  }, [open]);

  return (
    <li
      ref={item}
      aria-current={isPlaying || undefined}
      className={cn(
        'rounded-[10px] text-sm',
        open && 'bg-accent/50',
        isPlaying && 'bg-foreground/5',
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? detailId : undefined}
        onClick={() => panel.pick(row.key)}
        className="flex w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left outline-hidden hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0 flex-1">
          <span className={cn('block font-medium', open ? 'line-clamp-3' : 'truncate')}>
            {row.title}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {row.chat} · {waitingText(row.since)}
          </span>
        </span>
        {isPlaying && <PlayingMark />}
        <ChevronRight
          className={cn(
            'size-4 shrink-0 text-muted-foreground motion-safe:transition-transform',
            open && 'rotate-90',
          )}
          aria-hidden
        />
      </button>
      {open && (
        <div
          id={detailId}
          // While the plain words are on their way, room for them is held so nothing jumps.
          className={cn(
            'px-3 pb-3 motion-safe:animate-in motion-safe:fade-in',
            writing && row.kind === 'ask' && !row.asked && 'min-h-24',
          )}
        >
          {reason && <p className="mb-1">Not sent. {reason}</p>}
          {row.why && <p className="max-w-prose text-muted-foreground">{row.why}</p>}
          {row.asked && (
            <p className="mt-1 max-w-prose text-xs text-muted-foreground">It asked: {row.asked}</p>
          )}
          <RowActions row={row} panel={panel} />
        </div>
      )}
    </li>
  );
}

function RowActions({ row, panel }: Omit<BriefRowItemProps, 'writing'>): ReactElement {
  const inFrink = row.kind === 'review';
  // The bot's jobs are answered on its own page, but any of them can be put aside from here.
  const isBotJob = 'view' in row.target && row.target.view === 'bot';
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {!inFrink &&
        row.options.map((text, index) => (
          <Button
            key={text}
            variant="secondary"
            onClick={() => panel.sendAnswer(row, text)}
            className={cn(
              'border border-border px-3',
              index === panel.option && !panel.draft && 'ring-1 ring-ring',
            )}
          >
            {text}
          </Button>
        ))}
      <Button
        variant={inFrink ? 'secondary' : 'ghost'}
        className="px-2"
        onClick={() => panel.open(row.target)}
      >
        {inFrink ? 'Open in Frink' : 'Open chat'}
      </Button>
      {(row.reply || isBotJob) && (
        <Button variant="ghost" className="px-2" onClick={() => panel.dismissRow(row)}>
          Not needed
        </Button>
      )}
    </div>
  );
}
