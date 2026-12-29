import { Button } from '@benord-labs/frink-primitives';
import { X } from 'lucide-react';
import type { ReactElement } from 'react';
import { sitesText } from '../../../../../shared/lib/bot/sites-text';
import { BOT_MEMORY_MAX, type BotAlways } from '../../../../../shared/types/bot';
import { BOT_ROW_CLASS } from '../BotRow';

export type BotInstructionsProps = {
  /** What it always keeps in mind; null until it is known. */
  instructions: string | null;
  onInstructions: (text: string) => void;
  /** Apps that need no yes, one sentence each. */
  always: BotAlways[];
  /** Takes that back. */
  onAskFirst: (app: BotAlways) => void;
};

/** Plain sentences it reads before every job. */
export function BotInstructions(props: BotInstructionsProps): ReactElement {
  const { instructions, onInstructions, always, onAskFirst } = props;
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
      {always.length > 0 && (
        <ul aria-label="Always">
          {always.map((app) => (
            <li key={app.appId} className={BOT_ROW_CLASS}>
              <span className="min-w-0 flex-1 py-2 wrap-anywhere">
                {`Always do what ${app.name} asks on ${sitesText(app.sites)}.`}
              </span>
              <Button
                variant="ghost"
                size="auto"
                aria-label={`Ask me first for ${app.name}`}
                title="Ask me first"
                className="-mr-1 size-8 rounded-full p-0 text-muted-foreground hover:bg-foreground/10"
                onClick={() => onAskFirst(app)}
              >
                <X className="size-4" strokeWidth={1.75} aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
