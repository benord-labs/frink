import { useCallback, useMemo, useRef } from 'react';
import type { BrowserZoomStep } from '../../../../shared/types/browser';
import { activeBrowserPage, useBrowserState } from '@/lib/browser/browser-state';
import { createBrowserActions } from '@/lib/browser/browser-actions';
import {
  type BrowserPanelCommand,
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

const ZOOM_STEPS: Record<
  Exclude<BrowserPanelCommand, 'focus-address' | 'reload'>,
  BrowserZoomStep
> = { 'zoom-in': 'in', 'zoom-out': 'out', 'zoom-reset': 'reset' };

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

  const pageId = page?.pageId;
  const onCommand = useCallback(
    (command: BrowserPanelCommand) => {
      if (command === 'focus-address') addressRef.current?.focus();
      else if (!pageId) return;
      else if (command === 'reload') actions.reload(pageId);
      else actions.zoom(pageId, ZOOM_STEPS[command]);
    },
    [actions, pageId],
  );
  useBrowserPanelCommands(chatId, isPaneActive, onCommand);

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
