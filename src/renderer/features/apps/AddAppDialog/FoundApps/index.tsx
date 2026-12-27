import { Button } from '@benord-labs/frink-primitives';
import { useId } from 'react';
import type { FolderApp } from '../../../../../shared/types/apps';
import { AppIcon } from '@/components/AppIcon';
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { trpc } from '@/lib/trpc';
import { ErrorText } from '../../ErrorText';

type Props = { onPick: (app: FolderApp) => void; onUseAddress: () => void };

/** The first step: one click per app in the user's projects, or another way to find one. */
export function FoundApps({ onPick, onUseAddress }: Props) {
  const headingId = useId();
  // Kept only while shown, so coming back never offers commands that have changed since.
  const found = trpc.apps.found.useQuery(undefined, { gcTime: 0 });
  const choose = trpc.apps.chooseFolder.useMutation({ onSuccess: (app) => app && onPick(app) });
  return (
    <>
      <DialogHeader>
        <DialogTitle>Add app</DialogTitle>
        <DialogDescription>
          Give an app its own tab in Frink. Your chats can use it too.
        </DialogDescription>
      </DialogHeader>
      <section className="min-w-0 space-y-2" aria-labelledby={headingId}>
        <h3 id={headingId} className="text-sm font-medium text-foreground">
          In your projects
        </h3>
        {found.isLoading && (
          <p role="status" className="text-sm text-muted-foreground">
            Looking in your projects…
          </p>
        )}
        {found.data?.length === 0 && (
          <p className="text-sm text-muted-foreground">No new apps in your projects.</p>
        )}
        {!!found.data?.length && (
          <ul className="-m-1 max-h-72 space-y-1 overflow-y-auto p-1">
            {found.data.map((app) => (
              <li key={app.folder}>
                <Button
                  variant="ghost"
                  size="auto"
                  className="w-full justify-start gap-3 rounded-lg border border-border/60 p-3 text-left font-normal"
                  disabled={choose.isPending}
                  onClick={() => onPick(app)}
                >
                  <AppIcon icon={null} className="size-5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">
                      {app.name}
                    </span>
                    {app.description && (
                      <span className="block truncate text-sm text-muted-foreground">
                        {app.description}
                      </span>
                    )}
                    <span className="block truncate text-xs text-muted-foreground/70">
                      {app.folder}
                    </span>
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <ErrorText message={(choose.error ?? found.error)?.message} />
      <DialogFooter>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground sm:mr-auto"
          disabled={choose.isPending}
          onClick={onUseAddress}
        >
          Use an address
        </Button>
        <Button
          autoFocus
          variant="secondary"
          size="sm"
          loading={choose.isPending}
          onClick={() => choose.mutate()}
        >
          Choose a folder
        </Button>
      </DialogFooter>
    </>
  );
}
