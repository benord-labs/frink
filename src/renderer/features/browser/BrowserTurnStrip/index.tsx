import { Button } from '@benord-labs/frink-primitives';
import { EyeOff } from 'lucide-react';
import type { ReactElement } from 'react';
import { toast } from 'sonner';
import type { HandOver } from '../../../../shared/types/hand-over';
import { trpc } from '@/lib/trpc';

const STRIP_BUTTON = 'h-6 shrink-0 rounded-md px-2 text-xs';

/** Under the page while it is the owner's turn, in the place of the agent's strip. */
export function BrowserTurnStrip({ turn: { id, askedBy } }: { turn: HandOver }): ReactElement {
  const finish = trpc.handOvers.finish.useMutation({
    onError: (error) => void toast.error(error.message),
  });
  const isTyped = finish.data?.isTyped ?? false;
  const press = (label: string, leftover?: 'clear' | 'show') => (
    <Button
      variant="secondary"
      size="xs"
      className={STRIP_BUTTON}
      disabled={finish.isPending}
      onClick={() => finish.mutate({ id, leftover })}
    >
      {label}
    </Button>
  );
  return (
    <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-2 border-t border-border/30 px-2.5 py-1 text-xs">
      <EyeOff className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span role="status" className="min-w-0 flex-1 text-foreground">
        {isTyped
          ? `What you typed is still on the page. ${askedBy} would see it.`
          : `Only you can see this page. Press I’m done when you have sent it.`}
      </span>
      {isTyped ? (
        <>
          {press('Clear it', 'clear')}
          {press('Let them see it', 'show')}
        </>
      ) : null}
      {press('I’m done')}
    </div>
  );
}
