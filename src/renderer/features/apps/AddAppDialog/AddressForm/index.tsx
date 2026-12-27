import { Button, Input } from '@benord-labs/frink-primitives';
import { type FormEvent, useId, useState } from 'react';
import type { AppDescription } from '../../../../../shared/types/apps';
import { AppIcon } from '@/components/AppIcon';
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { useRefreshApps } from '@/lib/apps/use-refresh-apps';
import { trpc } from '@/lib/trpc';
import { AppTokenField } from '../../AppTokenField';
import { ErrorText } from '../../ErrorText';

type Props = {
  /** Absent where an address is the only way to add an app. */
  onBack?: () => void;
  onAdded: (id: string) => void;
};

/** What the app says about itself; its text is untrusted and only ever shown as plain text. */
function AppSummary({ app }: { app: AppDescription }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border/60 p-3">
      <AppIcon icon={app.icon} className="size-10 shrink-0 rounded-md" />
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-foreground">{app.name}</p>
        {app.description && (
          <p className="line-clamp-2 text-sm text-muted-foreground">{app.description}</p>
        )}
        <p className="truncate text-xs text-muted-foreground/70">{app.origin}</p>
      </div>
    </div>
  );
}

/** Finds an app that already runs somewhere, shows what it is, then adds it. */
export function AddressForm({ onBack, onAdded }: Props) {
  const addressId = useId();
  const [address, setAddress] = useState('');
  const [token, setToken] = useState('');
  const preview = trpc.apps.preview.useMutation();
  const add = trpc.apps.add.useMutation({ onSettled: useRefreshApps() });
  const app = preview.data;
  const wantsToken = app?.mcp?.auth === 'bearer';

  const addApp = (typedToken?: string): void => {
    if (!app) return;
    add.mutate({ address: app.origin, token: typedToken }, { onSuccess: ({ id }) => onAdded(id) });
  };
  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    if (app) addApp(wantsToken ? token : undefined);
    else preview.mutate({ address });
  };
  const goBack = (): void => {
    preview.reset();
    add.reset();
    setToken('');
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Add app</DialogTitle>
        <DialogDescription>
          {app
            ? 'Is this the app you want?'
            : 'Paste the address of an app that is already running.'}
        </DialogDescription>
      </DialogHeader>
      <form className="space-y-4" onSubmit={onSubmit}>
        {app ? (
          <>
            <AppSummary app={app} />
            {wantsToken && <AppTokenField value={token} onChange={setToken} />}
            <ErrorText message={add.error?.message} />
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="sm:mr-auto"
                disabled={add.isPending}
                onClick={goBack}
              >
                Back
              </Button>
              {wantsToken && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={add.isPending}
                  onClick={() => addApp()}
                >
                  Skip for now
                </Button>
              )}
              <Button
                type="submit"
                size="sm"
                autoFocus={!wantsToken}
                loading={add.isPending}
                disabled={wantsToken && !token.trim()}
              >
                Add app
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <div className="space-y-1.5">
              <Label htmlFor={addressId}>Address</Label>
              <Input
                id={addressId}
                autoFocus
                autoComplete="off"
                spellCheck={false}
                placeholder="http://localhost:3000"
                value={address}
                onChange={(event) => setAddress(event.target.value)}
              />
            </div>
            <ErrorText message={preview.error?.message} />
            <DialogFooter>
              {onBack && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="sm:mr-auto"
                  onClick={onBack}
                >
                  Back
                </Button>
              )}
              <Button
                type="submit"
                size="sm"
                loading={preview.isPending}
                disabled={!address.trim()}
              >
                Find app
              </Button>
            </DialogFooter>
          </>
        )}
      </form>
    </>
  );
}
