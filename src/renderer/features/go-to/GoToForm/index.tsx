import { lazy, type ReactElement, Suspense } from 'react';
import { toast } from 'sonner';
import { RenameDialog } from '@/components/rename-dialog';
import type { GoToFormKind } from '@/lib/go-to/use-go-to-rows';
import { trpc } from '@/lib/trpc';

const AddAppDialog = lazy(() =>
  import('@/features/apps').then((m) => ({ default: m.AddAppDialog })),
);

type Props = {
  form: GoToFormKind | null;
  onClose: () => void;
  /** Puts the keyboard back where it was before the box. */
  goBack: () => void;
  openApp: (id: string) => void;
};

/** The sidebar's own forms, opened from the box: they work in a window that shows no sidebar too. */
export function GoToForm({ form, onClose, goBack, openApp }: Props): ReactElement {
  const utils = trpc.useUtils();
  const createFolder = trpc.projects.createFolder.useMutation({
    onError: ({ message }) => toast.error('Could not make the folder', { description: message }),
  });
  const onCloseAutoFocus = (event: Event) => {
    event.preventDefault();
    goBack();
  };
  return (
    <>
      <RenameDialog
        isOpen={form === 'folder'}
        onClose={onClose}
        onCloseAutoFocus={onCloseAutoFocus}
        onSave={async (name) => {
          await createFolder.mutateAsync({ name });
          await utils.projects.list.invalidate();
        }}
        currentName=""
        title="Create new folder"
        placeholder="Folder name"
      />
      {form === 'app' && (
        <Suspense fallback={null}>
          <AddAppDialog
            onClose={onClose}
            onCancelAutoFocus={onCloseAutoFocus}
            openAdded={openApp}
          />
        </Suspense>
      )}
    </>
  );
}
