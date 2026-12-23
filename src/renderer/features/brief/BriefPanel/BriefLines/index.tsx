import type { ReactElement } from 'react';
import { cn } from '@/lib/utils';
import type { BriefLine } from '../../../../../shared/types/brief';
import type { TrayTarget } from '../../../../../shared/types/tray';

type BriefLinesProps = {
  label: string;
  lines: BriefLine[];
  onOpen: (target: TrayTarget) => void;
  /** The title is a whole sentence, so it is never cut short. */
  isWrapped?: boolean;
};

/** A quiet section of the brief: things to know, none of them waiting for an answer. */
export function BriefLines(props: BriefLinesProps): ReactElement | null {
  const { label, lines, onOpen, isWrapped = false } = props;
  if (lines.length === 0) return null;
  return (
    <section aria-label={label}>
      <h2 className="px-3 pt-3 pb-1 text-xs text-muted-foreground">{label}</h2>
      <ul>
        {lines.map((line) => (
          <Line key={line.key} line={line} onOpen={onOpen} isWrapped={isWrapped} />
        ))}
      </ul>
    </section>
  );
}

type LineProps = Pick<BriefLinesProps, 'onOpen'> & {
  line: BriefLine;
  isWrapped: boolean;
};

function Line({ line, onOpen, isWrapped }: LineProps): ReactElement {
  const { title, detail, target } = line;
  const row = 'flex w-full items-center gap-3 rounded-[10px] px-3 py-1.5 text-left';
  const text = (
    <>
      <span className="min-w-0 flex-1">
        <span className={cn('block', isWrapped ? 'text-pretty' : 'truncate')}>{title}</span>
        {detail && <span className="block truncate text-xs text-muted-foreground">{detail}</span>}
      </span>
    </>
  );
  return (
    <li className="text-sm">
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
