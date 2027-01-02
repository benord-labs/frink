import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { WindowsTitleBar } from '@/components/windows-title-bar';
import { markBrowserPanel } from '@/lib/browser/keys/browser-keys';
import { hasOpenDialogLayer, hasOpenModal } from '@/lib/has-open-dialog-layer';
import { cn } from '@/lib/utils';
import { isWindows } from '@/lib/utils/platform';

type Props = {
  chatId: string;
  fullScreen: boolean;
  escapeBlocked: boolean;
  onExit: () => void;
  children: ReactNode;
};

const TYPES = 'input, textarea, [contenteditable="true"]';

/** A tooltip, as on the button just pressed, takes Escape too. It is no reason to stay. */
const onlyTooltipTakesEscape = (): boolean =>
  document.querySelector('[role="tooltip"]') !== null &&
  !hasOpenDialogLayer() &&
  !hasOpenModal() &&
  !document.activeElement?.matches(TYPES);

function useFullScreenEscape({
  fullScreen,
  escapeBlocked,
  onExit,
}: Omit<Props, 'chatId' | 'children'>) {
  useEffect(() => {
    if (!fullScreen) return;
    let isTooltip = false;
    // Before the tooltip closes on it.
    const onCapture = (): void => {
      isTooltip = onlyTooltipTakesEscape();
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.repeat || escapeBlocked) return;
      if (event.defaultPrevented && !isTooltip) return;
      if (hasOpenDialogLayer() || hasOpenModal()) return;
      event.preventDefault();
      event.stopPropagation();
      onExit();
    };
    // After fields and menus, before the chat's window-level Escape stops an agent.
    window.addEventListener('keydown', onCapture, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onCapture, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [escapeBlocked, fullScreen, onExit]);
}

/** Move one portal host, rather than changing the portal target and remounting its children. */
export function BrowserPanelFrame({ chatId, children, ...options }: Props) {
  const { fullScreen } = options;
  const anchor = useRef<HTMLDivElement>(null);
  const [host] = useState(() => document.createElement('div'));
  useFullScreenEscape(options);

  useLayoutEffect(() => {
    const focused = host.contains(document.activeElement) ? document.activeElement : null;
    host.className = cn(
      'flex min-h-0 min-w-0 flex-1 flex-col outline-none',
      fullScreen && 'fixed inset-0 z-40 bg-background text-foreground',
    );
    host.toggleAttribute('data-native-view-occluder', fullScreen);
    host.toggleAttribute('data-browser-full-screen', fullScreen);
    host.tabIndex = -1;
    // A body child escapes the split pane's zoom, transforms and glass containing blocks.
    (fullScreen ? document.body : anchor.current)?.append(host);
    if (host.closest('[inert], [aria-hidden="true"]')) return;
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
    else if (fullScreen) host.focus({ preventScroll: true });
  }, [fullScreen, host]);

  useLayoutEffect(() => markBrowserPanel(host, chatId), [chatId, host]);
  useLayoutEffect(() => () => host.remove(), [host]);

  return (
    <div ref={anchor} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {createPortal(
        <>
          {fullScreen &&
            (isWindows() ? (
              <WindowsTitleBar />
            ) : (
              <div aria-hidden className="drag-region h-7 shrink-0" />
            ))}
          {children}
        </>,
        host,
      )}
    </div>
  );
}
