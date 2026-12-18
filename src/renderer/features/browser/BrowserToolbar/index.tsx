import { ArrowLeft, ArrowRight, Camera, RotateCw, SquareMousePointer, X } from 'lucide-react';
import type { Ref } from 'react';
import type {
  BrowserPageState,
  DevServerTarget,
  EmulationState,
} from '../../../../shared/types/browser';
import type { BrowserActions } from '@/lib/browser/browser-actions';
import type { ElementPicker } from '@/lib/browser/use-element-picker';
import { BrowserAddressField } from '../BrowserAddressField';
import { BrowserIconButton } from '../BrowserIconButton';
import { BrowserMenu } from '../BrowserMenu';
import { ErrorBadge } from '../ErrorBadge';

type BrowserToolbarProps = {
  page: BrowserPageState;
  pageCount: number;
  emulation: EmulationState;
  devServers: DevServerTarget[];
  recentUrls: string[];
  actions: BrowserActions;
  picker: ElementPicker;
  addressRef?: Ref<HTMLInputElement>;
};

/** Point at parts of the page; however picking ends, the picked parts go to the composer. */
function PickButton({ picker }: { picker: ElementPicker }) {
  const picking = picker.pick !== null;
  return (
    <BrowserIconButton
      icon={SquareMousePointer}
      label={picking ? 'Add to message' : 'Pick elements'}
      hint={
        picking
          ? 'Adds what you picked to your message. Enter or Esc in the page does too.'
          : 'Point at parts of the page to show the agent'
      }
      pressed={picking}
      disabled={picker.busy}
      onClick={picking ? picker.done : picker.start}
    />
  );
}

/** Back, forward, reload and the address field, then errors, pick, camera and more. */
export function BrowserToolbar({
  page,
  pageCount,
  emulation,
  devServers,
  recentUrls,
  actions,
  picker,
  addressRef,
}: BrowserToolbarProps) {
  const { pageId } = page;
  return (
    <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-border/30 px-1.5">
      <BrowserIconButton
        icon={ArrowLeft}
        label="Back"
        disabled={!page.canGoBack}
        onClick={() => actions.back(pageId)}
      />
      <BrowserIconButton
        icon={ArrowRight}
        label="Forward"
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
      <BrowserIconButton
        icon={Camera}
        label="Screenshot"
        hint="Add a screenshot to your message. Shift-click for the whole page."
        onClick={(event) => actions.capture(pageId, event.shiftKey)}
      />
      <BrowserMenu page={page} pageCount={pageCount} emulation={emulation} actions={actions} />
    </div>
  );
}
