import { Button, Textarea } from '@benord-labs/frink-primitives';
import { type ReactElement, useState } from 'react';
import { BOT_MEMORY_MAX } from '../../../../../shared/types/bot';
import { useBotChange } from '@/lib/bot/use-bot';
import { trpc } from '@/lib/trpc';
import { BotSection } from '../BotSection';

/** The owner's standing instructions, which go with every job. */
export function BotMemory({ memory }: { memory: string }): ReactElement {
  /** What is typed and not saved yet. */
  const [draft, setDraft] = useState<string | null>(null);
  const save = trpc.bot.setMemory.useMutation(useBotChange());
  const text = draft ?? memory;
  const isChanged = text !== memory;
  return (
    <BotSection title="Standing instructions" hint="The bot reads these before every job.">
      <Textarea
        aria-label="Standing instructions"
        rows={6}
        maxLength={BOT_MEMORY_MAX}
        placeholder="Such as: collection only, never go under the asking price, sign messages with my first name."
        value={text}
        onChange={(event) => setDraft(event.target.value)}
      />
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground tabular-nums">
          {text.length.toLocaleString()} of {BOT_MEMORY_MAX.toLocaleString()} characters
        </p>
        <Button
          size="sm"
          disabled={!isChanged}
          loading={save.isPending}
          onClick={() =>
            save.mutate(
              { memory: text },
              // Words typed while it was saving stay.
              { onSuccess: () => setDraft((typed) => (typed === text ? null : typed)) },
            )
          }
        >
          Save
        </Button>
      </div>
    </BotSection>
  );
}
