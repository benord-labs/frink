import { Button, Input } from '@benord-labs/frink-primitives';
import { type FormEvent, type ReactElement, useId, useState } from 'react';
import type { LoginRequest } from '../../../shared/types/login';
import { trpc } from '../../lib/trpc';
import { Checkbox } from '../ui/checkbox';
import {
  CanvasDialogBody,
  CanvasDialogContent,
  CanvasDialogFooter,
  CanvasDialogHeader,
  Dialog,
  DialogDescription,
  DialogTitle,
} from '../ui/dialog';
import { NewPassword } from './NewPassword';

/** What to check before typing, the most serious first. */
function warningsOf(request: LoginRequest): string[] {
  const { host, resembles, sendsTo, isLocal, hasFailed, isNew, replaces } = request;
  return [
    ...(resembles
      ? [`Check the address. You saved a login for ${resembles}, and this is ${host}.`]
      : []),
    ...(host.includes('xn--')
      ? ['This address has letters from another alphabet, which can pass for a site you know.']
      : []),
    ...(sendsTo ? [`This page sends what you type to ${sendsTo}.`] : []),
    ...(isLocal
      ? [
          'This page runs on your computer. The AI can only see your password if an AI built this page. If so, use a test password, not a real one.',
        ]
      : []),
    ...(hasFailed
      ? [
          isNew
            ? 'The site may not have taken the last one. A longer one, or one with a number and a symbol, often works.'
            : 'The last login may not have worked. Check it and type it again.',
        ]
      : []),
    ...(replaces ? ['You saved a login for this site before. Saving this one replaces it.'] : []),
  ];
}

function Heading({ request }: { request: LoginRequest }): ReactElement {
  const { askedBy, host, isLocal, isNew } = request;
  return (
    <CanvasDialogHeader className="space-y-2">
      <DialogTitle className="break-all">
        {isNew ? 'Choose a password for' : 'Sign in to'} {host}
      </DialogTitle>
      <DialogDescription>
        {isNew
          ? `${askedBy} needs a new password here. Once you choose one, Frink enters it and sends the form.`
          : `${askedBy} needs to sign in here. Type your login below and Frink enters it for you.`}
        {isLocal ? null : " The AI can't see your password."}
      </DialogDescription>
    </CanvasDialogHeader>
  );
}

function LoginForm({ request }: { request: LoginRequest }): ReactElement {
  const id = useId();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  // Whatever runs at a local address next would get a saved one, so saving is a choice there.
  const [save, setSave] = useState(request.canSave && !request.isLocal);
  // The plain client: a mutation hook would keep what was typed in its cache.
  const { client } = trpc.useUtils();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isReady = password !== '' && (username.trim() !== '' || !request.asksUsername);

  const answer = async (login: { username: string; password: string; save: boolean } | null) => {
    setBusy(true);
    setError(null);
    try {
      await client.logins.answer.mutate({ id: request.id, login });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Frink could not use it.');
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (isReady && !busy) void answer({ username, password, save });
  };

  return (
    <CanvasDialogContent
      className="max-h-[calc(100%-2rem)] overflow-y-auto"
      showCloseButton={false}
      onInteractOutside={(event) => event.preventDefault()}
      onEscapeKeyDown={() => void answer(null)}
    >
      <form onSubmit={submit}>
        <Heading request={request} />
        <CanvasDialogBody className="space-y-3">
          {warningsOf(request).map((warning) => (
            <p key={warning} role="alert" className="text-sm text-warning">
              {warning}
            </p>
          ))}
          {request.asksUsername ? (
            <label htmlFor={`${id}-name`} className="block space-y-1 text-sm">
              <span>Email or username</span>
              <Input
                id={`${id}-name`}
                autoFocus
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
            </label>
          ) : null}
          {request.isNew ? (
            <NewPassword
              autoFocus={!request.asksUsername}
              disabled={busy}
              value={password}
              onChange={setPassword}
            />
          ) : (
            <label htmlFor={`${id}-password`} className="block space-y-1 text-sm">
              <span>Password</span>
              <Input
                id={`${id}-password`}
                type="password"
                autoFocus={!request.asksUsername}
                autoComplete="off"
                disabled={busy}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
          )}
          {request.canSave ? (
            <label htmlFor={`${id}-save`} className="flex items-center gap-2 text-sm">
              <Checkbox
                id={`${id}-save`}
                checked={save}
                disabled={busy}
                onCheckedChange={(checked) => setSave(checked === true)}
              />
              Save it on this computer for next time
            </label>
          ) : (
            <p className="text-sm text-muted-foreground">
              Frink won&apos;t save it, as this computer has no keyring to protect it.
            </p>
          )}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </CanvasDialogBody>
        <CanvasDialogFooter>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void answer(null)}
          >
            Not now
          </Button>
          <Button type="submit" size="sm" disabled={busy || !isReady}>
            {request.isNew ? 'Use this password' : 'Sign in'}
          </Button>
        </CanvasDialogFooter>
      </form>
    </CanvasDialogContent>
  );
}

/** The popup an agent's sign-in waits for, over whatever Frink shows. One at a time. */
export function LoginPrompt(): ReactElement | null {
  const [requests, setRequests] = useState<LoginRequest[]>([]);
  trpc.logins.requests.useSubscription(undefined, { onData: setRequests });
  const [request] = requests;
  if (!request) return null;
  return (
    <Dialog open>
      <LoginForm key={request.id} request={request} />
    </Dialog>
  );
}
