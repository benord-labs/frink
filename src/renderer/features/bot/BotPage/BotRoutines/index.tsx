import { Button } from '@benord-labs/frink-primitives';
import { type ReactElement, useState } from 'react';
import type { BotAppRule, BotRoutine } from '../../../../../shared/types/bot';
import { Switch } from '@/components/ui/switch';
import { useConfirm } from '@/components/ui/use-confirm';
import { routineText } from '@/lib/bot/bot-text';
import { useBotChange } from '@/lib/bot/use-bot';
import { trpc } from '@/lib/trpc';
import { BotSection } from '../BotSection';
import { RoutineForm } from './RoutineForm';

function RoutineRow({ routine, onEdit }: { routine: BotRoutine; onEdit: () => void }) {
  const change = useBotChange();
  const run = trpc.bot.runRoutine.useMutation(change);
  const save = trpc.bot.saveRoutine.useMutation(change);
  const remove = trpc.bot.deleteRoutine.useMutation(change);
  const { confirm, confirmDialog } = useConfirm();
  const { id, name, enabled, instructions, when, sites, appIds } = routine;
  const askToDelete = async (): Promise<void> => {
    const isSure = await confirm({
      title: `Delete ${name}?`,
      description: 'It will not run again. What it did so far stays under Recent.',
    });
    if (isSure) remove.mutate({ id });
  };
  const toggle = (next: boolean): void => {
    save.mutate({ id, name, instructions, when, sites, appIds, enabled: next });
  };
  return (
    <li className="flex flex-wrap items-center gap-2 border-t border-hairline py-2.5 first:border-t-0">
      <div className="min-w-0 flex-1 basis-60">
        <p className="truncate text-sm font-medium text-foreground">{name}</p>
        <p className="text-xs text-muted-foreground">{routineText(routine)}</p>
      </div>
      <Button
        variant="secondary"
        size="xs"
        className="text-xs"
        aria-label={`Run now: ${name}`}
        loading={run.isPending}
        onClick={() => run.mutate({ id })}
      >
        Run now
      </Button>
      <Button
        variant="ghost"
        size="xs"
        className="text-xs"
        aria-label={`Edit: ${name}`}
        onClick={onEdit}
      >
        Edit
      </Button>
      <Button
        variant="ghost"
        size="xs"
        className="text-xs"
        aria-label={`Delete: ${name}`}
        loading={remove.isPending}
        onClick={() => void askToDelete()}
      >
        Delete
      </Button>
      <Switch
        aria-label={`${name} is on`}
        checked={save.isPending ? save.variables.enabled : enabled}
        onCheckedChange={toggle}
      />
      {confirmDialog}
    </li>
  );
}

type Props = { routines: BotRoutine[]; apps: BotAppRule[] };

/** Jobs the bot gives itself at set times. */
export function BotRoutines({ routines, apps }: Props): ReactElement {
  /** The routine being changed, or 'new'. */
  const [editing, setEditing] = useState<string | null>(null);
  const close = (): void => setEditing(null);
  return (
    <BotSection
      title="Routines"
      hint="Jobs the bot does by itself at set times."
      action={
        <Button
          variant="secondary"
          size="sm"
          disabled={editing === 'new'}
          onClick={() => setEditing('new')}
        >
          Add routine
        </Button>
      }
    >
      {editing === 'new' && <RoutineForm apps={apps} onClose={close} />}
      {routines.length === 0 && editing !== 'new' && (
        <p className="text-sm text-muted-foreground">No routines yet.</p>
      )}
      <ul>
        {routines.map((routine) =>
          routine.id === editing ? (
            <li key={routine.id} className="py-2">
              <RoutineForm routine={routine} apps={apps} onClose={close} />
            </li>
          ) : (
            <RoutineRow key={routine.id} routine={routine} onEdit={() => setEditing(routine.id)} />
          ),
        )}
      </ul>
    </BotSection>
  );
}
