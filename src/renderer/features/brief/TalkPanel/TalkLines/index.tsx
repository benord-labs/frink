import { Button } from '@benord-labs/frink-primitives';
import { type Dispatch, type ReactElement, type SetStateAction, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import type { TalkLine } from '../../../../../shared/types/talk';
import type { TrayTarget } from '../../../../../shared/types/tray';

/** How long a finished line stays to be read. */
const STAY_MS = 8_000;

const STATUS: Record<TalkLine['state'], string> = {
  held: '',
  sent: 'Sent',
  refused: '',
  undone: 'Taken back',
  done: '',
};

type TalkLinesProps = {
  lines: TalkLine[];
  onUndo: (id: string) => void;
  onOpen: (target: TrayTarget) => void;
};

/** What Frink did, newest last. A finished line leaves by itself, unless someone is reading it. */
export function TalkLines({ lines, onUndo, onOpen }: TalkLinesProps): ReactElement | null {
  const [gone, setGone] = useState<string[]>([]);
  const [isRead, setIsRead] = useState(false);
  const shown = lines.filter(({ id }) => !gone.includes(id));
  if (shown.length === 0) return null;
  return (
    <ul
      aria-label="What Frink did"
      className="border-b border-border/60 px-2 py-2"
      onMouseEnter={() => setIsRead(true)}
      onMouseLeave={() => setIsRead(false)}
    >
      {shown.map((line) => (
        <Line
          key={line.id}
          line={line}
          isKept={isRead}
          setGone={setGone}
          onUndo={() => onUndo(line.id)}
          onOpen={onOpen}
        />
      ))}
    </ul>
  );
}

type LineProps = {
  line: TalkLine;
  isKept: boolean;
  setGone: Dispatch<SetStateAction<string[]>>;
  onUndo: () => void;
  onOpen: (target: TrayTarget) => void;
};

function Line({ line, isKept, setGone, onUndo, onOpen }: LineProps): ReactElement {
  const { id, chat, text, state, reason, target } = line;
  const isFinished = state !== 'held' && state !== 'refused';
  useEffect(() => {
    if (!isFinished || isKept) return;
    const timer = setTimeout(() => setGone((ids) => [...ids, id]), STAY_MS);
    return () => clearTimeout(timer);
  }, [id, isFinished, isKept, setGone]);

  return (
    <li className="flex min-h-8 items-center gap-3 pr-1 pl-3 text-sm motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1">
      <p className={cn('min-w-0 flex-1 py-1', state === 'refused' ? '' : 'truncate')}>
        <span className="mr-1 text-muted-foreground">{chat}</span>{' '}
        <span className={cn(state === 'undone' && 'text-muted-foreground line-through')}>
          {text}
        </span>
        {reason && <span className="block text-muted-foreground">{reason}</span>}
      </p>
      {state === 'held' && (
        <Button variant="ghost" className="h-7 px-2" aria-label={`Undo: ${text}`} onClick={onUndo}>
          Undo
        </Button>
      )}
      {state === 'refused' && target && (
        <Button variant="ghost" className="h-7 px-2" onClick={() => onOpen(target)}>
          Open chat
        </Button>
      )}
      {STATUS[state] && (
        <span className="shrink-0 px-2 text-muted-foreground">{STATUS[state]}</span>
      )}
    </li>
  );
}
