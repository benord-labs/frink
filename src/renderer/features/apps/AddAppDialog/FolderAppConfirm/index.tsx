import { Button } from '@benord-labs/frink-primitives';
import { Folder } from 'lucide-react';
import type { FolderApp } from '../../../../../shared/types/apps';
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useRefreshApps } from '@/lib/apps/use-refresh-apps';
import { trpc } from '@/lib/trpc';
import { AppConsent } from '../../AppConsent';
import { ErrorText } from '../../ErrorText';

type Props = { app: FolderApp; onBack: () => void; onAdded: (id: string) => void };

/** The one yes before Frink runs anything. The app's own text is untrusted and shown as plain text. */
export function FolderAppConfirm({ app, onBack, onAdded }: Props) {
  const add = trpc.apps.addFolder.useMutation({ onSettled: useRefreshApps() });
  const { name, description, folder, commands, bot } = app;
  return (
    <>
      <DialogHeader>
        <DialogTitle className="pr-6 leading-tight wrap-anywhere">Add {name}?</DialogTitle>
        <DialogDescription>{description || 'Check what Frink will run.'}</DialogDescription>
      </DialogHeader>
      <div className="flex min-w-0 items-center gap-3 rounded-lg border border-border/60 p-3">
        <Folder className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <p className="min-w-0 text-xs text-muted-foreground wrap-anywhere">{folder}</p>
      </div>
      <AppConsent name={name} commands={commands} bot={bot} />
      <ErrorText message={add.error?.message} />
      <DialogFooter>
        <Button
          variant="ghost"
          size="sm"
          className="sm:mr-auto"
          disabled={add.isPending}
          onClick={onBack}
        >
          Back
        </Button>
        <Button
          size="sm"
          loading={add.isPending}
          onClick={() =>
            add.mutate({ folder, commands, bot }, { onSuccess: ({ id }) => onAdded(id) })
          }
        >
          Add app
        </Button>
      </DialogFooter>
    </>
  );
}
