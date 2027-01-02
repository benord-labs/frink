import { useAtomValue } from 'jotai';
import { type ComponentProps, type RefObject, useCallback, useMemo, useRef } from 'react';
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
import { useBrowserFullScreen } from '@/lib/browser/full-screen/use-browser-full-screen';
import { useHandOvers } from '@/lib/browser/hand-over/use-hand-overs';
import { type ElementPicker, useElementPicker } from '@/lib/browser/use-element-picker';
import { usePageEditor } from '@/lib/browser/use-page-editor';
import { BrowserAgentStrip } from '../BrowserAgentStrip';
import { BrowserEditInspector } from '../BrowserEditInspector';
import { BrowserEditStrip } from '../BrowserEditStrip';
import { BrowserEmptyState } from '../BrowserEmptyState';
import { BrowserNotice } from '../BrowserNotice';
import { BrowserPageProblem } from '../BrowserPageProblem';
import { BrowserPageTabs } from '../BrowserPageTabs';
import { BrowserPanelFrame } from '../BrowserPanelFrame';
import { BrowserPickStrip } from '../BrowserPickStrip';
import { BrowserSurfaceSlot } from '../BrowserSurfaceSlot';
import { BrowserToolbar } from '../BrowserToolbar';
import { BrowserTurnStrip } from '../BrowserTurnStrip';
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

/** While parts are picked or edited, Escape ends that first. */
const takesEscape = (
  { busy, pick }: Pick<ElementPicker, 'busy' | 'pick'>,
  { sending }: { sending: boolean },
): boolean => busy || pick !== null || sending;

type WhoseTurnProps = { chatId: string } & ComponentProps<typeof BrowserAgentStrip>;

/** Under the page: what an agent does on it, or that it is the owner's turn. */
export function WhoseTurnStrip({ chatId, ...strip }: WhoseTurnProps) {
  const turn = useHandOvers().find((one) => one.chatId === chatId);
  return turn ? <BrowserTurnStrip key={turn.id} turn={turn} /> : <BrowserAgentStrip {...strip} />;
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
  const fullScreen = useBrowserFullScreen(chatId, Boolean(page), isPaneActive);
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
    <BrowserPanelFrame
      fullScreen={fullScreen.fullScreen}
      escapeBlocked={takesEscape(picker, editor)}
      onExit={fullScreen.exit}
    >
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
        fullScreen={fullScreen.fullScreen}
        onToggleFullScreen={fullScreen.toggle}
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
        <BrowserSurfaceSlot
          chatId={chatId}
          refreshKey={`${page.pageId} ${page.url}`}
          fullScreen={fullScreen.fullScreen}
          viewport={state.emulation.viewport}
        />
      )}
      <BrowserEditInspector editor={editor} />
      <WhoseTurnStrip chatId={chatId} page={page} actions={actions} />
    </BrowserPanelFrame>
  );
}
