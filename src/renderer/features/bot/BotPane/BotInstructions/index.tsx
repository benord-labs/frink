import { Button } from '@benord-labs/frink-primitives';
import { X } from 'lucide-react';
import type { ReactElement } from 'react';
import { sitesText } from '../../../../../shared/lib/bot/sites-text';
import { BOT_MEMORY_MAX, type BotAlways } from '../../../../../shared/types/bot';
import { pastTime } from '../../../../../shared/lib/bot/when';
import { BOT_ROW_CLASS } from '../BotRow';

export type BotInstructionsProps = {
  /** What it always keeps in mind; null until it is known. */
  instructions: string | null;
  onInstructions: (text: string) => void;
  /** The sites it understood from them to keep off. */
  staysOff: string[];
  /** Apps that need no yes, one sentence each. */
  always: BotAlways[];
  /** Takes back that its jobs need no yes. */
  onAskFirst: (app: BotAlways) => void;
  /** Ends the pages it reads too. */
  onTurnAppOff: (app: BotAlways) => void;
};

/** The pages an app reads by itself. */
function readsLine(verb: string, { reads = [], lastReadAt }: BotAlways): string {
  const line = `${verb} ${sitesText(reads)}.`;
  return lastReadAt ? `${line} Last: ${pastTime(lastReadAt, Date.now())}.` : line;
}

type RowProps = Pick<BotInstructionsProps, 'onAskFirst' | 'onTurnAppOff'> & { app: BotAlways };

/** One app, and the way to take back what it may do. */
function AppRow({ app, onAskFirst, onTurnAppOff }: RowProps): ReactElement {
  const { name, sites, reads, onlyReads } = app;
  return (
    <li className={BOT_ROW_CLASS}>
      <span className="min-w-0 flex-1 py-2 wrap-anywhere">
        {onlyReads
          ? readsLine(`${name} reads`, app)
          : `Always do what ${name} asks on ${sitesText(sites)}.`}
        {reads && !onlyReads && (
          <span className="block text-xs text-muted-foreground">{readsLine('Reads', app)}</span>
        )}
      </span>
      <Button
        variant="ghost"
        size="auto"
        aria-label={onlyReads ? `Turn off ${name}` : `Ask me first for ${name}`}
        title={onlyReads ? 'Turn off' : 'Ask me first'}
        className="-mr-1 size-8 rounded-full p-0 text-muted-foreground hover:bg-foreground/10"
        onClick={() => (onlyReads ? onTurnAppOff : onAskFirst)(app)}
      >
        <X className="size-4" strokeWidth={1.75} aria-hidden />
      </Button>
    </li>
  );
}

/** Plain sentences it reads before every job. */
export function BotInstructions(props: BotInstructionsProps): ReactElement {
  const { instructions, onInstructions, staysOff, always, onAskFirst, onTurnAppOff } = props;
  return (
    <div className="flex h-full flex-col gap-2">
      <textarea
        autoFocus
        aria-label="Instructions"
        placeholder="Never travel over 20 miles"
        maxLength={BOT_MEMORY_MAX}
        disabled={instructions === null}
        value={instructions ?? ''}
        className="block min-h-[200px] w-full flex-1 resize-none rounded-2xl bg-foreground/4 px-4 py-3.5 text-[15px] leading-6 text-foreground outline-none inset-ring inset-ring-transparent placeholder:text-muted-foreground focus:inset-ring-foreground/20"
        onChange={(event) => onInstructions(event.target.value)}
      />
      {staysOff.length > 0 && (
        <p className="px-4 text-xs text-muted-foreground wrap-anywhere">
          In its tasks and jobs it stays off {staysOff.join(', ')}.
        </p>
      )}
      {always.length > 0 && (
        <ul aria-label="Always">
          {always.map((app) => (
            <AppRow key={app.appId} {...{ app, onAskFirst, onTurnAppOff }} />
          ))}
        </ul>
      )}
    </div>
  );
}
