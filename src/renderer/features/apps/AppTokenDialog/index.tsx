import { Button } from '@benord-labs/frink-primitives';
import { useState } from 'react';
import type { AppListItem } from '../../../../shared/types/apps';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useRefreshApps } from '@/lib/apps/use-refresh-apps';
import { trpc } from '@/lib/trpc';
import { AppTokenField } from '../AppTokenField';
import { ErrorText } from '../ErrorText';

type Props = {
  app: AppListItem;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
};

/** Adds or replaces an app's token. Mounted only while open, so the typed token goes with it. */
export function AppTokenDialog({ app, onClose, onCloseAutoFocus }: Props) {
  const isNew = app.tools === 'needs_token';
  const [token, setToken] = useState('');
  const connect = trpc.apps.connectTools.useMutation({ onSettled: useRefreshApps() });
  return (
    <Dialog open onOpenChange={() => !connect.isPending && onClose()}>
      <DialogContent className="w-[480px]" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{isNew ? `Connect ${app.name}` : 'Change token'}</DialogTitle>
          <DialogDescription>Let your chats and Flows use {app.name}.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            connect.mutate({ id: app.id, token }, { onSuccess: onClose });
          }}
        >
          <AppTokenField value={token} onChange={setToken} />
          <ErrorText message={connect.error?.message} />
          <DialogFooter>
            <Button type="submit" size="sm" loading={connect.isPending} disabled={!token.trim()}>
              {isNew ? 'Connect' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
