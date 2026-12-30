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

/** The step before a Google sign-in: the user makes their own key at Google and hands Frink the file. */
export function GoogleClientDialog({ name, open, savedClient, onOpenChange, onConnect }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  // The bright button is always the next step: Google's page, then the file, or just the sign-in.
  const [setupOpened, setSetupOpened] = useState(false);
  const next = savedClient ? 'sign-in' : setupOpened ? 'file' : 'setup';
  const change = (next: boolean) => {
    setError(null);
    onOpenChange(next);
  };
  const connect = (client?: GoogleClient) => {
    change(false);
    onConnect(client);
  };
  const choose = async (file: File) => {
    const result = readGoogleClientFile(await file.text());
    if ('error' in result) setError(result.error);
    else connect(result.client);
  };
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Connect {name}</DialogTitle>
          <DialogDescription>
            {savedClient
              ? 'Your Google key is saved, so you can sign in again. If you replaced or deleted it at Google, make a new one.'
              : 'Google asks each person to make their own key. It is free, and you do it once.'}
          </DialogDescription>
        </DialogHeader>
        <ol className="list-decimal space-y-2 pl-5 text-ink text-sm leading-relaxed">
          <li>Open Google’s setup page and sign in with the account you want to use.</li>
          <li>Tick the box to agree to Google’s policy, then select Continue.</li>
          <li>Select Download JSON. Google shows it only once.</li>
          <li>Choose that file here, then sign in and select Allow.</li>
        </ol>
        <p className="text-muted-fg text-sm">
          Frink keeps the key encrypted on this computer. You can delete the downloaded file
          afterwards.
        </p>
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}
        <input
          ref={inputRef}
          type="file"
          accept=".json,application/json"
          hidden
          aria-label="Google key file"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void choose(file);
          }}
        />
        <DialogFooter className="items-center gap-2">
          <Button
            type="button"
            variant={next === 'setup' ? undefined : 'ghost'}
            size="sm"
            onClick={() => {
              setSetupOpened(true);
              void window.desktopApi.openExternal(SETUP_URL);
            }}
          >
            Open Google setup
          </Button>
          <Button
            type="button"
            variant={next === 'file' ? undefined : 'ghost'}
            size="sm"
            onClick={() => inputRef.current?.click()}
          >
            Choose file
          </Button>
          {savedClient ? (
            <Button type="button" size="sm" onClick={() => connect()}>
              Sign in
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
