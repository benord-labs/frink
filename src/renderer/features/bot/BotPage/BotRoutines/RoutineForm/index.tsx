import { Button, Input, Textarea } from '@benord-labs/frink-primitives';
import { type FormEvent, type ReactElement, useId, useState } from 'react';
import type { BotAppRule, BotRoutine } from '../../../../../../shared/types/bot';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { draftOf, isComplete, type RoutineDraft, routineFrom } from '@/lib/bot/routine-draft';
import { useBotChange } from '@/lib/bot/use-bot';
import { trpc } from '@/lib/trpc';
import { Choice } from '../../Choice';

const KINDS = [
  { value: 'daily', label: 'Every day' },
  { value: 'every', label: 'Every so often' },
] as const;

type FieldsProps = { draft: RoutineDraft; change: (part: Partial<RoutineDraft>) => void };

function WhenField({ draft: { kind, time, minutes }, change }: FieldsProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <Choice
        label="When"
        options={KINDS}
        value={kind}
        onChange={(next) => change({ kind: next })}
      />
      {kind === 'daily' ? (
        <Input
          type="time"
          size="sm"
          className="w-28"
          aria-label="Time"
          value={time}
          onChange={(event) => change({ time: event.target.value })}
        />
      ) : (
        <>
          every
          <Input
            type="number"
            size="sm"
            className="w-20"
            aria-label="Minutes"
            min={1}
            value={minutes}
            onChange={(event) => change({ minutes: event.target.value })}
          />
          minutes
        </>
      )}
    </div>
  );
}

function AppsField({ apps, draft: { appIds }, change }: FieldsProps & { apps: BotAppRule[] }) {
  const id = useId();
  if (apps.length === 0) return null;
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-xs font-medium">Apps it can use</legend>
      {apps.map(({ appId, name }) => (
        <div key={appId} className="flex items-center gap-2">
          <Checkbox
            id={`${id}-${appId}`}
            checked={appIds.includes(appId)}
            onCheckedChange={(checked) =>
              change({
                appIds: checked ? [...appIds, appId] : appIds.filter((each) => each !== appId),
              })
            }
          />
          <Label htmlFor={`${id}-${appId}`} className="text-sm font-normal">
            {name}
          </Label>
        </div>
      ))}
    </fieldset>
  );
}

type Props = {
  /** Absent for a new one. */
  routine?: BotRoutine;
  apps: BotAppRule[];
  onClose: () => void;
};

/** Writes a routine: what to do, when, and where the bot may go for it. */
export function RoutineForm({ routine, apps, onClose }: Props): ReactElement {
  const id = useId();
  const [draft, setDraft] = useState(() => draftOf(routine));
  const [problem, setProblem] = useState<string | null>(null);
  const change = (part: Partial<RoutineDraft>): void => setDraft({ ...draft, ...part });
  const { onSettled } = useBotChange();
  const save = trpc.bot.saveRoutine.useMutation({
    onSuccess: onClose,
    onError: ({ message }) => setProblem(message),
    onSettled,
  });
  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    setProblem(null);
    try {
      save.mutate(routineFrom(draft, routine));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Check the sites for typos.');
    }
  };
  return (
    <form
      aria-label={routine ? `Change ${routine.name}` : 'New routine'}
      className="glass-card space-y-3 rounded-xl border border-border/70 p-3"
      onSubmit={onSubmit}
    >
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input
          id={`${id}-name`}
          autoFocus
          size="sm"
          maxLength={120}
          placeholder="Morning check"
          value={draft.name}
          onChange={(event) => change({ name: event.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-instructions`}>What to do</Label>
        <Textarea
          id={`${id}-instructions`}
          rows={3}
          maxLength={8_000}
          value={draft.instructions}
          onChange={(event) => change({ instructions: event.target.value })}
        />
      </div>
      <WhenField draft={draft} change={change} />
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-sites`}>Sites it can use, one on each line</Label>
        <Textarea
          id={`${id}-sites`}
          rows={2}
          spellCheck={false}
          placeholder="www.example.com"
          value={draft.sites}
          onChange={(event) => change({ sites: event.target.value })}
        />
        <p className="text-xs text-muted-foreground">
          The bot acts on these as you, without asking first.
        </p>
      </div>
      <AppsField apps={apps} draft={draft} change={change} />
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={save.isPending} onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" size="sm" loading={save.isPending} disabled={!isComplete(draft)}>
          Save
        </Button>
      </div>
    </form>
  );
}
