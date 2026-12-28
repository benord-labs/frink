import { Button } from '@benord-labs/frink-primitives';
import { type ReactElement, type ReactNode, useState } from 'react';
import type { AppListItem, AppRunState } from '../../../../shared/types/apps';
import { Spinner } from '@/components/ui/spinner';
import { trpc } from '@/lib/trpc';
import { AppConsent } from '../AppConsent';
import { ErrorText } from '../ErrorText';

const OUTPUT_POLL_MS = 1_000;

/** The last lines the app printed, as plain text. Opens at the end, where the newest ones are. */
function OutputText({ id, isLive }: { id: string; isLive: boolean }) {
  const output = trpc.apps.output.useQuery(
    { id },
    { refetchInterval: isLive && OUTPUT_POLL_MS, refetchOnMount: 'always', gcTime: 0 },
  );
  return (
    <div className="flex max-h-60 w-full flex-col-reverse overflow-y-auto rounded-md bg-muted">
      <pre className="p-2 text-left font-mono text-xs whitespace-pre-wrap text-foreground wrap-anywhere">
        {output.data === '' ? 'Nothing to show yet.' : output.data}
      </pre>
    </div>
  );
}

function Busy({ id, title, hint }: { id: string; title: string; hint?: string }) {
  const cancel = trpc.apps.cancel.useMutation();
  return (
    <>
      <Spinner className="size-5" />
      <div role="status" className="space-y-1">
        <p className="text-foreground">{title}</p>
        {hint && <p>{hint}</p>}
      </div>
      <Button
        variant="secondary"
        size="xs"
        className="text-xs"
        loading={cancel.isPending}
        onClick={() => cancel.mutate({ id })}
      >
        Cancel
      </Button>
    </>
  );
}

function Problem({
  title,
  message,
  action,
}: Record<'title' | 'message', string> & { action: ReactNode }) {
  return (
    <>
      <div role="alert" className="max-w-96 space-y-1">
        <p className="text-foreground">{title}</p>
        <p className="wrap-anywhere">{message}</p>
      </div>
      {action}
    </>
  );
}

function StartButton({ id }: { id: string }) {
  const start = trpc.apps.start.useMutation();
  return (
    <>
      <ErrorText message={start.error?.message} />
      <Button
        variant="secondary"
        size="xs"
        className="text-xs"
        loading={start.isPending}
        onClick={() => start.mutate({ id })}
      >
        Try again
      </Button>
    </>
  );
}

type NewRequestProps = Props['app'] &
  Pick<Extract<AppRunState, { phase: 'changed' }>, 'commands' | 'bot'>;

/** The same question as when the app was added: nothing new runs before the user allows it. */
function NewRequest({ id, name, commands, bot }: NewRequestProps) {
  const approve = trpc.apps.approve.useMutation();
  return (
    <>
      <AppConsent name={name} commands={commands} bot={bot} />
      <ErrorText message={approve.error?.message} />
      <Button
        size="sm"
        loading={approve.isPending}
        onClick={() => approve.mutate({ id, commands, bot })}
      >
        Allow and start
      </Button>
    </>
  );
}

type Props = { app: Pick<AppListItem, 'id' | 'name'>; state: AppRunState };

/** In place of the page of an app Frink runs, while it is not up. */
export function AppRunStatus({ app: { id, name }, state }: Props) {
  const [hasDetails, setHasDetails] = useState(false);
  const isLive = state.phase === 'setting_up' || state.phase === 'starting';

  const renderState = (): ReactElement => {
    if (state.phase === 'stopped') {
      const title = `${name} isn't running`;
      return <Problem title={title} message={state.message} action={<StartButton id={id} />} />;
    }
    if (state.phase === 'changed') {
      const { commands, bot } = state;
      return (
        <Problem
          title={`${name} has changed`}
          message="Frink won't run it until you say yes."
          action={<NewRequest id={id} name={name} commands={commands} bot={bot} />}
        />
      );
    }
    if (state.phase === 'setting_up') {
      const hint = 'The first time can take a few minutes.';
      return <Busy id={id} title={`Setting up ${name}…`} hint={hint} />;
    }
    return <Busy id={id} title={`Starting ${name}…`} />;
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-lg flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
        {renderState()}
        <Button
          variant="ghost"
          size="xs"
          className="text-xs text-muted-foreground"
          aria-expanded={hasDetails}
          onClick={() => setHasDetails(!hasDetails)}
        >
          {hasDetails ? 'Hide details' : 'Show details'}
        </Button>
        {hasDetails && <OutputText id={id} isLive={isLive} />}
      </div>
    </div>
  );
}
