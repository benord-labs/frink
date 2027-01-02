import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Maximize2,
  Minimize2,
  PencilRuler,
  RotateCw,
  SquareMousePointer,
  X,
} from 'lucide-react';
import type { Ref } from 'react';
import type {
  BrowserPageState,
  DevServerTarget,
  EmulationState,
} from '../../../../shared/types/browser';
import { Kbd } from '@/components/ui/kbd';
import type { BrowserActions } from '@/lib/browser/browser-actions';
import { type BrowserKeyCommand, browserKeyLabel } from '@/lib/browser/keys/browser-keys';
import type { ElementPicker } from '@/lib/browser/use-element-picker';
import { BrowserAddressField } from '../BrowserAddressField';
import { BrowserIconButton } from '../BrowserIconButton';
import { BrowserMenu } from '../BrowserMenu';
import { ErrorBadge } from '../ErrorBadge';

type BrowserToolbarProps = {
  page: BrowserPageState;
  pageCount: number;
  canReopen?: boolean;
  emulation: EmulationState;
  devServers: DevServerTarget[];
  recentUrls: string[];
  actions: BrowserActions;
  picker: ElementPicker;
  /** Asks to leave edit mode; with changes pending the edit strip asks first. */
  onStopEditing: () => void;
  addressRef?: Ref<HTMLInputElement>;
  fullScreen?: boolean;
  onToggleFullScreen?: () => void;
  onFind: () => void;
};

const withKey = (label: string, command: BrowserKeyCommand) => (
  <>
    {label} <Kbd>{browserKeyLabel(command)}</Kbd>
  </>
);

/** Point at parts of the page; however picking ends, the picked parts go to the composer. */
function PickButton({ picker }: { picker: ElementPicker }) {
  const picking = picker.pick !== null && !picker.pick.edit;
  const editing = Boolean(picker.pick?.edit);
  let hint = picking
    ? 'Adds what you picked to your message. Enter or Esc in the page does too.'
    : 'Point at parts of the page to show the agent';
  if (editing) hint = 'Stop editing to pick parts';
  return (
    <BrowserIconButton
      icon={SquareMousePointer}
      label={picking ? 'Add to message' : 'Pick elements'}
      hint={hint}
      pressed={picking}
      disabled={picker.busy || editing}
      onClick={picking ? picker.done : picker.start}
    />
  );
}

/** Change the page's look in place, then hand the changes to the agent to make in the code. */
function EditButton({ picker, onStop }: { picker: ElementPicker; onStop: () => void }) {
  const editing = Boolean(picker.pick?.edit);
  return (
    <BrowserIconButton
      icon={PencilRuler}
      label={editing ? 'Stop editing' : 'Edit the page'}
      hint={
        editing
          ? 'Stop editing. Esc in the page does too.'
          : 'Change words, spacing and colours here, then have the agent make it real'
      }
      pressed={editing}
      disabled={picker.busy}
      onClick={editing ? onStop : picker.edit}
    />
  );
}

function FullScreenButton({
  fullScreen = false,
  onToggleFullScreen,
}: Pick<BrowserToolbarProps, 'fullScreen' | 'onToggleFullScreen'>) {
  return (
    <BrowserIconButton
      icon={fullScreen ? Minimize2 : Maximize2}
      label={fullScreen ? 'Exit full screen' : 'Full screen'}
      pressed={fullScreen}
      onClick={onToggleFullScreen}
    />
  );
}

/** Back, forward, reload and the address field, then errors, pick, edit, camera and more. */
export function BrowserToolbar({
  page,
  pageCount,
  canReopen,
  emulation,
  devServers,
  recentUrls,
  actions,
  picker,
  onStopEditing,
  addressRef,
  fullScreen,
  onToggleFullScreen,
  onFind,
}: BrowserToolbarProps) {
  const { pageId } = page;
  return (
    <div className="no-drag flex h-9 shrink-0 items-center gap-0.5 border-b border-border/30 px-1.5">
      <BrowserIconButton
        icon={ArrowLeft}
        label="Back"
        hint={withKey('Back', 'back')}
        disabled={!page.canGoBack}
        onClick={() => actions.back(pageId)}
      />
      <BrowserIconButton
        icon={ArrowRight}
        label="Forward"
        hint={withKey('Forward', 'forward')}
        disabled={!page.canGoForward}
        onClick={() => actions.forward(pageId)}
      />
      {page.loading ? (
        <BrowserIconButton icon={X} label="Stop loading" onClick={() => actions.stop(pageId)} />
      ) : (
        <BrowserIconButton icon={RotateCw} label="Reload" onClick={() => actions.reload(pageId)} />
      )}
      <div className="mx-1 flex min-w-0 flex-1">
        <BrowserAddressField
          url={page.url}
          devServers={devServers}
          recentUrls={recentUrls}
          onOpen={(url) => actions.navigate(url, pageId)}
          inputRef={addressRef}
        />
      </div>
      <ErrorBadge count={page.errorCount} onSend={() => actions.sendErrors(pageId, page.url)} />
      <PickButton picker={picker} />
      <EditButton picker={picker} onStop={onStopEditing} />
      <BrowserIconButton
        icon={Camera}
        label="Screenshot"
        hint="Add a screenshot to your message. Shift-click for the whole page."
        onClick={(event) => actions.capture(pageId, event.shiftKey)}
      />
      <BrowserMenu
        page={page}
        pageCount={pageCount}
        canReopen={canReopen}
        emulation={emulation}
        actions={actions}
        onFind={onFind}
      />
      <FullScreenButton fullScreen={fullScreen} onToggleFullScreen={onToggleFullScreen} />
    </div>
  );
}
