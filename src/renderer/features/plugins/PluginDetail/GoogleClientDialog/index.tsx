import { Button } from '@benord-labs/frink-primitives';
import { useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../../components/ui/dialog';
import {
  type GoogleClient,
  readGoogleClientFile,
} from '../../../../lib/plugins/google-client-file';
import { trpc } from '../../../../lib/trpc';

/** Google's one-page setup for a client only its maker can use: no app review, user cap or warning page. */
const SETUP_URL =
  'https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true';

type Props = {
  name: string;
  open: boolean;
  /** A key from an earlier sign-in is still stored, so no new file is needed. */
  savedClient: boolean;
  onOpenChange: (open: boolean) => void;
  /** Starts the browser sign-in; no client means the saved one. */
  onConnect: (client?: GoogleClient) => void;
};

/** For a key saved outside Downloads, or a Downloads folder Frink may not read. */
function ChooseFile({ onText }: { onText: (text: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".json,application/json"
        hidden
        aria-label="Google key file"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void file.text().then(onText);
        }}
      />
      <Button type="button" variant="ghost" size="sm" onClick={() => inputRef.current?.click()}>
        Choose file
      </Button>
    </>
  );
}

type SetupActionsProps = {
  savedClient: boolean;
  waiting: boolean;
  onSetup: () => void;
  onSignIn: () => void;
};

/** One bright button: Google's setup page, or just the sign-in when a key is saved. */
function SetupActions({ savedClient, waiting, onSetup, onSignIn }: SetupActionsProps) {
  if (waiting) {
    return (
      <Button type="button" variant="ghost" size="sm" onClick={onSetup}>
        Open Google again
      </Button>
    );
  }
  if (!savedClient) {
    return (
      <Button type="button" size="sm" onClick={onSetup}>
        Continue to Google
      </Button>
    );
  }
  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={onSetup}>
        Make a new key
      </Button>
      <Button type="button" size="sm" onClick={onSignIn}>
        Sign in
      </Button>
    </>
  );
}

/** The step before a Google sign-in: the user makes their own key at Google, and Frink takes it from Downloads as it lands. */
export function GoogleClientDialog({ name, open, savedClient, onOpenChange, onConnect }: Props) {
  const openerRef = useRef<Element | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const change = (next: boolean) => {
    setError(null);
    setWaiting(false);
    onOpenChange(next);
  };
  const connect = (client?: GoogleClient) => {
    change(false);
    onConnect(client);
  };
  const take = (text: string) => {
    const result = readGoogleClientFile(text);
    if ('error' in result) setError(result.error);
    else connect(result.client);
  };
  trpc.plugins.googleKeyDownloaded.useSubscription(undefined, {
    enabled: open && waiting,
    onData: (text) => {
      if (text === null)
        setError('Frink can’t look in your Downloads folder. Choose the file here.');
      else take(text);
    },
  });
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent
        onOpenAutoFocus={() => {
          openerRef.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (openerRef.current instanceof HTMLElement) openerRef.current.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Connect {name}</DialogTitle>
          <DialogDescription>
            {savedClient
              ? 'You have done the setup, so you only need to sign in. If you replaced or deleted your key at Google, make a new one.'
              : 'Google asks each person to make their own free key, once. After that, it is one sign-in.'}
          </DialogDescription>
        </DialogHeader>
        <ol className="list-decimal space-y-2 pl-5 text-ink text-sm leading-relaxed">
          <li>Sign in to Google, tick the box and select Continue.</li>
          <li>Select Download JSON. Frink picks it up by itself.</li>
          <li>Select Allow when Google asks.</li>
        </ol>
        {waiting && !error ? (
          <p role="status" className="text-muted-fg text-sm">
            Waiting for the download. If you saved it outside Downloads, choose the file here.
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}
        <DialogFooter className="items-center gap-2">
          {waiting ? <ChooseFile onText={take} /> : null}
          <SetupActions
            savedClient={savedClient}
            waiting={waiting}
            onSetup={() => {
              setError(null);
              setWaiting(true);
              void window.desktopApi.openExternal(SETUP_URL);
            }}
            onSignIn={() => connect()}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
