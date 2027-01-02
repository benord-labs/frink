import { Button } from '@benord-labs/frink-primitives';
import { ChevronDown } from 'lucide-react';
import type { ReactElement } from 'react';
import { FORGETS, PAUSES, stateWords, waitsForOwner } from '../../../../shared/lib/noticed';
import type { WatchState } from '../../../../shared/types/noticed';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useNoticedActions } from '@/lib/noticed/use-noticed';

type ChoiceProps = {
  label: string;
  choices: { label: string; length: number | null }[];
  onChoose: (choice: { length: number | null }) => void;
};

function Choice({ label, choices, onChoose }: ChoiceProps): ReactElement {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm">
          {label}
          <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {choices.map(({ label: words, length }) => (
          <DropdownMenuItem key={words} onSelect={() => onChoose({ length })}>
            {words}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Where the focus goes when what had it is gone. Not a button: a second press of Enter would undo
 * the first. */
export const SWITCH_WORDS_ID = 'where-was-i-switch';

/** Whether it is on, in words, and everything that stops it. */
export function SwitchBar({ state, hasDay }: { state: WatchState; hasDay: boolean }): ReactElement {
  const { turnOn, turnOff, pause, forget } = useNoticedActions();
  const isOff = state.is === 'off';
  const isWaiting = isOff || waitsForOwner(state);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <p
        id={SWITCH_WORDS_ID}
        role="status"
        tabIndex={-1}
        className="min-w-0 text-sm text-foreground outline-none"
      >
        {stateWords(state)}
      </p>
      <div className="flex shrink-0 items-center gap-1">
        {hasDay && <Choice label="Forget" choices={FORGETS} onChoose={forget} />}
        {!isWaiting && <Choice label="Pause" choices={PAUSES} onChoose={pause} />}
        {isWaiting && (
          <Button type="button" size="sm" onClick={() => turnOn()}>
            {isOff ? 'Turn on' : 'Turn on again'}
          </Button>
        )}
        {!isOff && (
          <Button type="button" variant="ghost" size="sm" onClick={() => turnOff()}>
            Turn off
          </Button>
        )}
      </div>
    </div>
  );
}
