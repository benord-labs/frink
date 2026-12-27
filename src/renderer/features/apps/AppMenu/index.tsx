import { Button } from '@benord-labs/frink-primitives';
import { Ellipsis, FolderOpen, KeyRound, Plug, Power, RotateCw, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import type { AppListItem } from '../../../../shared/types/apps';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useRefreshApps } from '@/lib/apps/use-refresh-apps';
import { trpc } from '@/lib/trpc';
import { AppTokenDialog } from '../AppTokenDialog';

type Props = {
  app: AppListItem;
  /** Absent while the app has no page to reload. */
  onReload?: () => void;
  onRemove: () => void;
};

/** For an app Frink runs itself. */
function LocalAppItems({ id, folder }: { id: string; folder: string }) {
  const onError = ({ message }: { message: string }): void => void toast.error(message);
  const restart = trpc.apps.start.useMutation({ onError });
  const showFolder = trpc.external.openInFinder.useMutation({ onError });
  return (
    <>
      <DropdownMenuItem onSelect={() => restart.mutate({ id })}>
        <Power className="size-4" aria-hidden />
        Restart
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => showFolder.mutate(folder)}>
        <FolderOpen className="size-4" aria-hidden />
        Show folder
      </DropdownMenuItem>
    </>
  );
}

export function AppMenu({ app, onReload, onRemove }: Props) {
  const [dialog, setDialog] = useState<'token' | 'remove' | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const returnFocus = (event: Event): void => {
    event.preventDefault();
    triggerRef.current?.focus();
  };
  const onSettled = useRefreshApps();
  const onError = ({ message }: { message: string }): void => void toast.error(message);
  // No success toast: a toast over the app would freeze its page.
  const turnOn = trpc.apps.connectTools.useMutation({ onError, onSettled });
  const remove = trpc.apps.remove.useMutation({
    onSuccess: ({ tokenLeft }) => {
      if (!tokenLeft) return;
      toast.warning(
        `${app.name} is gone, but Frink couldn't clear its saved token. Make a new one in the app's settings.`,
      );
    },
    onError,
    onSettled,
  });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={triggerRef}
            variant="ghost"
            size="sm"
            iconOnly
            aria-label={`${app.name} options`}
            className="size-6 shrink-0 rounded-md p-0 text-muted-foreground hover:text-foreground"
          >
            <Ellipsis className="size-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem disabled={!onReload} onSelect={onReload}>
            <RotateCw className="size-4" aria-hidden />
            Reload
          </DropdownMenuItem>
          {app.local && <LocalAppItems id={app.id} folder={app.local.folder} />}
          {app.tools === 'off' && (
            <DropdownMenuItem
              disabled={!!app.local && app.local.state.phase !== 'running'}
              onSelect={() => turnOn.mutate({ id: app.id })}
            >
              <Plug className="size-4" aria-hidden />
              Turn on tools
            </DropdownMenuItem>
          )}
          {!app.local && app.mcp?.auth === 'bearer' && (
            <DropdownMenuItem onSelect={() => setDialog('token')}>
              <KeyRound className="size-4" aria-hidden />
              {app.tools === 'needs_token' ? 'Add token' : 'Change token'}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setDialog('remove')}>
            <Trash2 className="size-4" aria-hidden />
            Remove
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === 'token' && (
        <AppTokenDialog app={app} onClose={() => setDialog(null)} onCloseAutoFocus={returnFocus} />
      )}
      <ConfirmDialog
        open={dialog === 'remove'}
        onOpenChange={(open) => !open && setDialog(null)}
        onCloseAutoFocus={returnFocus}
        onConfirm={() => {
          remove.mutate({ id: app.id });
          // Not after it is gone: stopping it can take a moment, and its tab would say it stopped.
          onRemove();
        }}
        title={`Remove ${app.name}?`}
        description={
          app.local
            ? 'Frink will stop it and remove its tab and tools. Its folder and data stay where they are.'
            : 'Its tab and tools will go. The app keeps its own data.'
        }
        confirmLabel="Remove"
      />
    </>
  );
}
