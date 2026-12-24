import { Volume2 } from 'lucide-react';
import { type ReactElement, useRef } from 'react';
import { usePlayingRow } from '@/lib/brief/recap/use-playing-row';
import { cn } from '@/lib/utils';
import type { BriefLine } from '../../../../../shared/types/brief';
import type { TrayTarget } from '../../../../../shared/types/tray';

type BriefLinesProps = {
  label: string;
  lines: BriefLine[];
  onOpen: (target: TrayTarget) => void;
  /** The row being read aloud. */
  playingKey?: string | null;
  /** The title is a whole sentence, so it is never cut short. */
  isWrapped?: boolean;
};

/** A quiet section of the brief: things to know, none of them waiting for an answer. */
export function BriefLines(props: BriefLinesProps): ReactElement | null {
  const { label, lines, onOpen, playingKey, isWrapped = false } = props;
  if (lines.length === 0) return null;
  return (
    <section aria-label={label}>
      <h2 className="px-3 pt-3 pb-1 text-xs text-muted-foreground">{label}</h2>
      <ul>
        {lines.map((line) => (
          <Line
            key={line.key}
            line={line}
            onOpen={onOpen}
            isPlaying={line.key === playingKey}
            isWrapped={isWrapped}
          />
        ))}
      </ul>
    </section>
  );
}

type LineProps = Pick<BriefLinesProps, 'onOpen'> & {
  line: BriefLine;
  isPlaying: boolean;
  isWrapped: boolean;
};

function Line({ line, onOpen, isPlaying, isWrapped }: LineProps): ReactElement {
  const { title, detail, target } = line;
  const item = useRef<HTMLLIElement>(null);
  usePlayingRow(item, isPlaying);
  const row = 'flex w-full items-center gap-3 rounded-[10px] px-3 py-1.5 text-left';
  const text = (
    <>
      <span className="min-w-0 flex-1">
        <span className={cn('block', isWrapped ? 'text-pretty' : 'truncate')}>{title}</span>
        {detail && <span className="block truncate text-xs text-muted-foreground">{detail}</span>}
      </span>
      {isPlaying && <PlayingMark />}
    </>
  );
  return (
    <li
      ref={item}
      aria-current={isPlaying || undefined}
      className={cn('rounded-[10px] text-sm', isPlaying && 'bg-foreground/5')}
    >
      {target ? (
        <button
          type="button"
          onClick={() => onOpen(target)}
          className={cn(
            row,
            'outline-hidden hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring',
          )}
        >
          {text}
        </button>
      ) : (
        <div className={row}>{text}</div>
      )}
    </li>
  );
}

/** Marks the row being read aloud, so colour is not the only sign. */
export function PlayingMark(): ReactElement {
  return <Volume2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />;
}
