import { Button } from '@benord-labs/frink-primitives';
import { AppWindow, Columns2, FolderPlus, Plus, SquarePlus } from 'lucide-react';
import { lazy, type ReactElement, Suspense, useRef, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Kbd } from '@/components/ui/kbd';
import { LAUNCH_FLAGS } from '../../../../../../../shared/launch-flags';
import { STRINGS } from '../../../constants';

const AddAppDialog = lazy(() =>
  import('@/features/apps').then((m) => ({ default: m.AddAppDialog })),
);

type Props = {
  onNewFolder: () => void;
  onAddSplitPane?: () => void;
  isSplitActive: boolean;
  canAddSplitPane: boolean;
};

/** The small plus beside New Chat: everything else that can be added to the sidebar or the window. */
export function AddMenu({
  onNewFolder,
  onAddSplitPane,
  isSplitActive,
  canAddSplitPane,
}: Props): ReactElement {
  const [isAddingApp, setIsAddingApp] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={triggerRef}
            variant="ghost"
            size="sm"
            iconOnly
            aria-label="Add"
            title="Add"
            className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
          >
            <Plus className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="end" className="min-w-[180px]">
          <DropdownMenuItem onSelect={onNewFolder}>
            <FolderPlus className="mr-2 size-3.5" />
            {STRINGS.NEW_FOLDER}
          </DropdownMenuItem>
          {onAddSplitPane && (
            <DropdownMenuItem disabled={!canAddSplitPane} onSelect={onAddSplitPane}>
              {isSplitActive ? (
                <SquarePlus className="mr-2 size-3.5" />
              ) : (
                <Columns2 className="mr-2 size-3.5" />
              )}
              <span className="flex-1">{isSplitActive ? STRINGS.ADD_PANE : 'Split view'}</span>
              <Kbd shortcutId="new-agent-split" />
            </DropdownMenuItem>
          )}
          {LAUNCH_FLAGS.inAppBrowser && (
            <DropdownMenuItem onSelect={() => setIsAddingApp(true)}>
              <AppWindow className="mr-2 size-3.5" />
              Add app
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {isAddingApp && (
        <Suspense fallback={null}>
          <AddAppDialog
            onClose={() => setIsAddingApp(false)}
            onCancelAutoFocus={(event) => {
              event.preventDefault();
              triggerRef.current?.focus();
            }}
          />
        </Suspense>
      )}
    </>
  );
}
