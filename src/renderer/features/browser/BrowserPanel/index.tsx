import { useAtomValue } from 'jotai';
import { type RefObject, useCallback, useMemo, useRef } from 'react';
import type { BrowserPageState } from '../../../../shared/types/browser';
import { activeOverlayAtom } from '@/lib/atoms';
import { activeBrowserPage, useBrowserState } from '@/lib/browser/browser-state';
import { type BrowserActions, createBrowserActions } from '@/lib/browser/browser-actions';
import {
  type BrowserPanelCommand,
  runPageCommand,
  useBrowserPanelCommands,
  useBrowserShortcutBridge,
} from '@/lib/browser/browser-shortcuts';
import { useTabCommands } from '@/lib/browser/keys/tab-commands';
import { useDevServers } from '@/lib/browser/dev-servers';
import { useFinding } from '@/lib/browser/find/use-finding';
import { hasPageProblem } from '@/lib/browser/page-labels';
import { useRecentBrowserUrls } from '@/lib/browser/recent-urls';
import { useBrowserFullScreen } from '@/lib/browser/full-screen/use-browser-full-screen';
import { type ElementPicker, useElementPicker } from '@/lib/browser/use-element-picker';
import { usePageEditor } from '@/lib/browser/use-page-editor';
import { BrowserAgentStrip } from '../BrowserAgentStrip';
import { BrowserEditInspector } from '../BrowserEditInspector';
import { BrowserEditStrip } from '../BrowserEditStrip';
import { BrowserEmptyState } from '../BrowserEmptyState';
import { BrowserFindBar } from '../BrowserFindBar';
import { BrowserNotice } from '../BrowserNotice';
import { BrowserPageProblem } from '../BrowserPageProblem';
import { BrowserPageTabs } from '../BrowserPageTabs';
import { BrowserPanelFrame } from '../BrowserPanelFrame';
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
  page: BrowserPageState | null;
  actions: BrowserActions;
  addressRef: RefObject<HTMLInputElement | null>;
  onFind: () => void;
};

/** Answers the panel's keys: the address field, reload and zoom for the page, and its tabs. */
function usePanelKeys({
  chatId,
  isPaneActive,
  page,
  actions,
  addressRef,
  onFind,
}: PanelKeysOptions): void {
  const pageId = page?.pageId;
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
  const focusAddress = useCallback(() => addressRef.current?.focus(), [addressRef]);
  useTabCommands(chatId, isPaneActive, page, actions, focusAddress, onFind);
}

/** While parts are picked or edited, Escape ends that first. */
const takesEscape = (
  { busy, pick }: Pick<ElementPicker, 'busy' | 'pick'>,
  { sending }: { sending: boolean },
): boolean => busy || pick !== null || sending;

/** A page's address once it has loaded, to remember as a recent one. */
const loadedUrl = (page: BrowserPageState | null): string | null =>
  page && !page.loading ? page.url : null;

/** The Browser tab: toolbar, page tabs, the page itself and the agent strip. */
export function BrowserPanel({ chatId, cwd, isPaneActive = true }: BrowserPanelProps) {
  const state = useBrowserState(chatId);
  const page = activeBrowserPage(state);
  const actions = useMemo(() => createBrowserActions(chatId), [chatId]);
  const devServers = useDevServers(cwd);
  const recentUrls = useRecentBrowserUrls(cwd, loadedUrl(page));
  const addressRef = useRef<HTMLInputElement>(null);
  const picker = useElementPicker(chatId, actions);
  const editor = usePageEditor(chatId, picker);
  const fullScreen = useBrowserFullScreen(chatId, Boolean(page), isPaneActive);
  const finding = useFinding(page?.pageId);
  useBrowserShortcutBridge();

  usePanelKeys({ chatId, isPaneActive, page, actions, addressRef, onFind: finding.open });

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
    <BrowserPanelFrame
      chatId={chatId}
      fullScreen={fullScreen.fullScreen}
      escapeBlocked={takesEscape(picker, editor)}
      onExit={fullScreen.exit}
    >
      <BrowserToolbar
        page={page}
        pageCount={state.pages.length}
        canReopen={state.canReopen}
        emulation={state.emulation}
        devServers={devServers}
        recentUrls={recentUrls}
        actions={actions}
        picker={picker}
        onStopEditing={() => editor.leave(false)}
        addressRef={addressRef}
        fullScreen={fullScreen.fullScreen}
        onToggleFullScreen={fullScreen.toggle}
        onFind={finding.open}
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
      <BrowserFindBar chatId={chatId} page={page} finding={finding} />
      {hasPageProblem(page) ? (
        <BrowserPageProblem page={page} onRetry={() => actions.reload(page.pageId)} />
      ) : (
        <BrowserSurfaceSlot
          chatId={chatId}
          refreshKey={`${page.pageId} ${page.url}`}
          fullScreen={fullScreen.fullScreen}
          viewport={state.emulation.viewport}
        />
      )}
      <BrowserEditInspector editor={editor} />
      <BrowserAgentStrip page={page} actions={actions} />
    </BrowserPanelFrame>
  );
}
