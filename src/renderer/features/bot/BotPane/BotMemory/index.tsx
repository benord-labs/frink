import { Button } from '@benord-labs/frink-primitives';
import { X } from 'lucide-react';
import { type MouseEvent, type ReactElement, useRef, useState } from 'react';
import { BOT_FACT_MAX, type BotFact } from '../../../../../shared/types/bot';
import { editKeys } from '@/lib/hotkeys/edit-in-place';
import { cn } from '@/lib/utils';
import { BOT_ROW_CLASS } from '../BotRow';

export type BotMemoryProps = {
  /** What it knows about its owner; null until that is known. */
  facts: BotFact[] | null;
  onFact: (fact: BotFact) => void;
  onForgetFact: (fact: BotFact) => void;
  /** Undoes that. */
  onRestoreFact: (fact: BotFact) => void;
  onForgetAll: () => void;
};

/** A line is its own edit box. */
function Fact({ fact, onFact }: { fact: BotFact } & Pick<BotMemoryProps, 'onFact'>) {
  return (
    <textarea
      // New words from elsewhere start the box afresh.
      key={fact.text}
      aria-label={fact.text}
      defaultValue={fact.text}
      maxLength={BOT_FACT_MAX}
      rows={1}
      className="field-sizing-content min-w-0 flex-1 cursor-text resize-none rounded-xl bg-transparent px-2.5 py-2 text-[15px] leading-6 text-foreground outline-none hover:bg-foreground/4 focus:bg-foreground/6"
      onKeyDown={editKeys(fact.text)}
      onBlur={(event) => {
        const text = event.currentTarget.value.replace(/\s+/g, ' ').trim();
        event.currentTarget.value = text || fact.text;
        if (text && text !== fact.text) onFact({ ...fact, text });
      }}
    />
  );
}

type Gone = { fact: BotFact; index: number };

/** What it knows about you, a line each. One you forget leaves an Undo where it stood. */
export function BotMemory(props: BotMemoryProps): ReactElement | null {
  const { facts, onFact, onForgetFact, onRestoreFact, onForgetAll } = props;
  const [gone, setGone] = useState<Gone | null>(null);
  const [isSure, setSure] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  if (facts === null) return null;

  const rows = facts.filter(({ id }) => id !== gone?.fact.id);
  if (gone) rows.splice(gone.index, 0, gone.fact);
  const forget = (fact: BotFact): void => {
    setGone({ fact, index: facts.indexOf(fact) });
    onForgetFact(fact);
  };
  const undo = (fact: BotFact): void => {
    setGone(null);
    onRestoreFact(fact);
    box.current?.focus();
  };
  const forgetAll = (event: MouseEvent): void => {
    if (!isSure) return setSure(true);
    // The second half of a double-click is no second thought.
    if (event.detail > 1) return;
    setSure(false);
    setGone(null);
    onForgetAll();
    box.current?.focus();
  };
  return (
    // Holds the keyboard when the button that had it goes away.
    <div ref={box} tabIndex={-1} className="outline-none">
      {rows.length === 0 && (
        <p className="py-11 text-center text-sm text-muted-foreground">
          Nothing yet. Tell me one thing about you!
        </p>
      )}
      <ul aria-label="Memory">
        {rows.map((fact) =>
          fact.id === gone?.fact.id ? (
            <li key="gone" className={cn(BOT_ROW_CLASS, 'text-muted-foreground')}>
              <span role="status">Forgotten</span>
              <Button
                autoFocus
                variant="ghost"
                size="auto"
                className="rounded-full px-2.5 py-1 text-[15px] font-normal tracking-normal text-blue-600 dark:text-blue-400"
                onClick={() => undo(fact)}
              >
                Undo
              </Button>
            </li>
          ) : (
            <li key={fact.id} className="flex min-h-[42px] items-start gap-1">
              <Fact fact={fact} onFact={onFact} />
              <Button
                variant="ghost"
                size="auto"
                aria-label={`Forget: ${fact.text}`}
                title="Forget"
                className="mt-1 size-8 shrink-0 rounded-full p-0 text-muted-foreground hover:bg-foreground/10"
                onClick={() => forget(fact)}
              >
                <X className="size-4" strokeWidth={1.75} aria-hidden />
              </Button>
            </li>
          ),
        )}
      </ul>
      {facts.length > 0 && (
        <Button
          variant="ghost"
          size="auto"
          className={cn(
            'mt-4 rounded-full px-2.5 py-1.5 text-sm font-normal tracking-normal text-muted-foreground',
            isSure && 'text-red-600 dark:text-red-400',
          )}
          onBlur={() => setSure(false)}
          // Nor is a key held down.
          onKeyDown={(event) => event.repeat && event.preventDefault()}
          onClick={forgetAll}
        >
          {isSure ? 'Sure? Press again' : 'Forget everything'}
        </Button>
      )}
    </div>
  );
}
