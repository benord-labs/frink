import { useAtomValue } from 'jotai';
import { type RefObject, useCallback, useMemo, useRef } from 'react';
import { activeOverlayAtom } from '@/lib/atoms';
import { activeBrowserPage, useBrowserState } from '@/lib/browser/browser-state';
import { type BrowserActions, createBrowserActions } from '@/lib/browser/browser-actions';
import {
  type BrowserPanelCommand,
  runPageCommand,
  useBrowserPanelCommands,
  useBrowserShortcutBridge,
} from '@/lib/browser/browser-shortcuts';
import { useDevServers } from '@/lib/browser/dev-servers';
import { hasPageProblem } from '@/lib/browser/page-labels';
import { useRecentBrowserUrls } from '@/lib/browser/recent-urls';
import { useElementPicker } from '@/lib/browser/use-element-picker';
import { usePageEditor } from '@/lib/browser/use-page-editor';
import { BrowserAgentStrip } from '../BrowserAgentStrip';
import { BrowserEditInspector } from '../BrowserEditInspector';
import { BrowserEditStrip } from '../BrowserEditStrip';
import { BrowserEmptyState } from '../BrowserEmptyState';
import { BrowserNotice } from '../BrowserNotice';
import { BrowserPageProblem } from '../BrowserPageProblem';
import { BrowserPageTabs } from '../BrowserPageTabs';
import { BrowserPickStrip } from '../BrowserPickStrip';
import { BrowserSurfaceSlot } from '../BrowserSurfaceSlot';
import { BrowserToolbar } from '../BrowserToolbar';
import { DevicePicker } from '../DevicePicker';

type BrowserPanelProps = {
  chatId: string;
  /** The chat's folder, for its running dev servers; null when it has none. */
  cwd: string | null;
  isPaneActive?: boolean;
};

type PanelKeysOptions = {
  chatId: string;
  isPaneActive: boolean;
  pageId: string | undefined;
  actions: BrowserActions;
  addressRef: RefObject<HTMLInputElement | null>;
};

/** Answers the panel's keys: the address field, and reload and zoom for the page. */
function usePanelKeys({
  chatId,
  isPaneActive,
  pageId,
  actions,
  addressRef,
}: PanelKeysOptions): void {
  const onCommand = useCallback(
    (command: BrowserPanelCommand) => {
      if (command === 'focus-address') addressRef.current?.focus();
      else if (pageId) runPageCommand(command, pageId, actions);
    },
    [actions, addressRef, pageId],
  );
  // Behind an app or another full page, the keys belong to what is on screen.
  const isCovered = useAtomValue(activeOverlayAtom) !== null;
  useBrowserPanelCommands(chatId, isPaneActive && !isCovered, onCommand);
}

/** The Browser tab: toolbar, page tabs, the page itself and the agent strip. */
export function BrowserPanel({ chatId, cwd, isPaneActive = true }: BrowserPanelProps) {
  const state = useBrowserState(chatId);
  const page = activeBrowserPage(state);
  const actions = useMemo(() => createBrowserActions(chatId), [chatId]);
  const devServers = useDevServers(cwd);
  const recentUrls = useRecentBrowserUrls(cwd, page && !page.loading ? page.url : null);
  const addressRef = useRef<HTMLInputElement>(null);
  const picker = useElementPicker(chatId, actions);
  const editor = usePageEditor(chatId, picker);
  useBrowserShortcutBridge();

  usePanelKeys({ chatId, isPaneActive, pageId: page?.pageId, actions, addressRef });

  if (!state || !page) {
    return (
      <BrowserEmptyState
        chatId={chatId}
        devServers={devServers}
        recentUrls={recentUrls}
        onOpen={(url) => actions.openPage(url)}
        addressRef={addressRef}
      />
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <BrowserToolbar
        page={page}
        pageCount={state.pages.length}
        emulation={state.emulation}
        devServers={devServers}
        recentUrls={recentUrls}
        actions={actions}
        picker={picker}
        onStopEditing={() => editor.leave(false)}
        addressRef={addressRef}
      />
      <BrowserPickStrip picker={picker} />
      <BrowserEditStrip editor={editor} />
      <DevicePicker emulation={state.emulation} actions={actions} />
      <BrowserPageTabs
        pages={state.pages}
        activePageId={state.activePageId}
        favicons={state.favicons}
        actions={actions}
      />
      <BrowserNotice page={page} downloads={state.downloads} actions={actions} />
      {hasPageProblem(page) ? (
        <BrowserPageProblem page={page} onRetry={() => actions.reload(page.pageId)} />
      ) : (
        <BrowserSurfaceSlot chatId={chatId} refreshKey={`${page.pageId} ${page.url}`} />
      )}
      <BrowserEditInspector editor={editor} />
      <BrowserAgentStrip page={page} actions={actions} />
    </div>
  );
}
