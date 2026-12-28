import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai';
import { type ReactElement, useRef, useState } from 'react';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Kbd } from '@/components/ui/kbd';
import { BotCharacter } from '@/features/bot';
import { DirtyNavAlertDialog } from '@/features/flows';
import { activeOverlayAtom, flowEditorDirtyAtom } from '@/lib/atoms';
import {
  appFocusRequestAtom,
  goToOpenAtom,
  leaveFlowEditorAtom,
  openAppAtom,
} from '@/lib/atoms/agent-navigation-atoms';
import type { GoToRow } from '@/lib/go-to/find-rows';
import { rememberFocus } from '@/lib/go-to/remember-focus';
import { type GoToFormKind, type GoToRoutes, useGoToRows } from '@/lib/go-to/use-go-to-rows';
import { overlayGlass } from '@/lib/overlay-styles';
import { cn } from '@/lib/utils';
import { GoToForm } from '../GoToForm';

function GoToItem({ row, value, onPick }: { row: GoToRow; value: string; onPick: () => void }) {
  return (
    <CommandItem
      value={value}
      title={row.label}
      onSelect={onPick}
      className="gap-2 data-selected:bg-foreground/8 [&_svg]:size-4 [&_svg]:shrink-0"
    >
      {row.icon}
      <span className="min-w-0 truncate">{row.label}</span>
      {row.detail && (
        <span className="ml-auto max-w-[55%] shrink-0 truncate pl-2 text-xs text-muted-foreground">
          {row.detail}
        </span>
      )}
      {row.shortcutId && <Kbd shortcutId={row.shortcutId} className="ml-auto shrink-0 pl-2" />}
    </CommandItem>
  );
}

type GoToListProps = {
  routes: GoToRoutes;
  onPick: (row: GoToRow) => void;
  openForm: (form: GoToFormKind) => void;
};

function GoToList({ routes, onPick, openForm }: GoToListProps) {
  const [query, setQuery] = useState('');
  const groups = useGoToRows(query, routes, {
    renderFace: (look, mood) => <BotCharacter look={look} mood={mood} size={16} />,
    openForm,
  });
  return (
    <Command shouldFilter={false} aria-label="Go to anything">
      <CommandInput
        aria-label="Search chats, apps and settings"
        placeholder="Search chats, apps and settings"
        value={query}
        onValueChange={setQuery}
        wrapperClassName="mx-1.5 my-1.5 h-9 px-2"
      />
      <CommandList className="max-h-[min(26rem,60vh)] border-t border-border/50">
        {groups.length === 0 && (
          <CommandEmpty role="status">
            {query.trim() ? 'Looking…' : 'Type to find a chat, an app or a setting.'}
          </CommandEmpty>
        )}
        {groups.map(({ heading, rows }) => (
          <CommandGroup key={heading} heading={heading}>
            {rows.map((row) => (
              <GoToItem
                key={row.id}
                row={row}
                // Tied to the search and what leads the list, so Enter always takes the top row
                // again after a keystroke, or once what needs the person has loaded.
                value={`${query}:${groups[0]?.heading}:${row.id}`}
                onPick={() => onPick(row)}
              />
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
}

/** Where a row leads, or the app just added. */
type Way = Pick<GoToRow, 'go' | 'keepsFlow'>;

/** Cmd+K: one box that leads to any chat, project, app, page or setting. */
export function GoToDialog(routes: GoToRoutes): ReactElement {
  const [isOpen, setIsOpen] = useAtom(goToOpenAtom);
  const isFlowDirty = useAtomValue(flowEditorDirtyAtom);
  const store = useStore();
  const leaveFlowEditor = useSetAtom(leaveFlowEditorAtom);
  const requestAppFocus = useSetAtom(appFocusRequestAtom);
  const openApp = useSetAtom(openAppAtom);
  const [asking, setAsking] = useState<Way | null>(null);
  const [form, setForm] = useState<GoToFormKind | null>(null);
  const picked = useRef<GoToRow | null>(null);
  const restoreFocus = useRef(() => {});

  const goBack = () => {
    restoreFocus.current();
    // An app's page is not part of this window, so it is asked to take the keyboard again.
    if (store.get(activeOverlayAtom) === 'app') requestAppFocus((count) => count + 1);
  };
  const go = (row: Way) => {
    if (!row.keepsFlow) leaveFlowEditor();
    row.go();
    // A chat or form that was already there does not take the keyboard by itself.
    requestAnimationFrame(() => {
      const isFree = document.activeElement === document.body;
      if (isFree && store.get(activeOverlayAtom) === null) restoreFocus.current();
    });
  };
  const goOrAsk = (row: Way) => (isFlowDirty && !row.keepsFlow ? setAsking(row) : go(row));

  return (
    <>
      <DialogPrimitive.Root open={isOpen} onOpenChange={setIsOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/10" />
          <DialogPrimitive.Content
            aria-describedby={undefined}
            className={cn(
              'fixed top-[16vh] left-1/2 z-50 w-[560px] max-w-[calc(100vw-2rem)] -translate-x-1/2 overflow-hidden rounded-[10px] border shadow-2xl',
              overlayGlass,
              'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-100 motion-reduce:animate-none',
            )}
            onOpenAutoFocus={() => {
              picked.current = null;
              restoreFocus.current = rememberFocus();
            }}
            // The box is gone by now, so whatever opens next can take the keyboard.
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const row = picked.current;
              if (row) goOrAsk(row);
              else goBack();
            }}
          >
            <DialogPrimitive.Title className="sr-only">Go to anything</DialogPrimitive.Title>
            <GoToList
              routes={routes}
              openForm={setForm}
              onPick={(row) => {
                picked.current = row;
                setIsOpen(false);
              }}
            />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
      <DirtyNavAlertDialog
        showDialog={asking !== null}
        confirmLabel="Leave"
        onConfirm={() => {
          if (asking) go(asking);
          setAsking(null);
        }}
        onCancel={() => {
          setAsking(null);
          requestAnimationFrame(goBack);
        }}
      />
      <GoToForm
        form={form}
        onClose={() => setForm(null)}
        goBack={goBack}
        openApp={(id) => goOrAsk({ go: () => openApp(id) })}
      />
    </>
  );
}
