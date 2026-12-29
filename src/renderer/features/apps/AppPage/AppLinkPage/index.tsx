import { Button } from '@benord-labs/frink-primitives';
import { ArrowLeft, ChevronLeft, ExternalLink } from 'lucide-react';
import { type ReactElement, useCallback } from 'react';
import type { BrowserPageState, BrowserState } from '../../../../../shared/types/browser';
import { pageHost } from '../../../../../shared/types/chat-artifacts';
import {
  BrowserIconButton,
  BrowserNotice,
  BrowserPageProblem,
  BrowserSurfaceSlot,
} from '@/features/browser';
import type { BrowserActions } from '@/lib/browser/browser-actions';
import {
  type BrowserPanelCommand,
  runPageCommand,
  useBrowserPanelCommands,
  useBrowserShortcutBridge,
} from '@/lib/browser/browser-shortcuts';
import { hasPageProblem } from '@/lib/browser/page-labels';
import { Opening } from '../Opening';

export type LinkPageActions = Pick<
  BrowserActions,
  'reload' | 'zoom' | 'answerExternalLink' | 'showDownload' | 'back' | 'closePage' | 'openExternal'
>;

type Props = {
  appName: string;
  state: BrowserState;
  page: BrowserPageState;
  actions: LinkPageActions;
};

/** Another site an app linked to, in the app's place until the person goes back. */
export function AppLinkPage({ appName, state, page, actions }: Props): ReactElement {
  const { pageId, url } = page;
  const site = pageHost(url);
  useBrowserShortcutBridge();
  const onCommand = useCallback(
    (command: BrowserPanelCommand) => {
      if (command !== 'focus-address') runPageCommand(command, pageId, actions);
    },
    [actions, pageId],
  );
  useBrowserPanelCommands(state.chatId, true, onCommand);
  const renderPage = () => {
    if (hasPageProblem(page)) {
      return <BrowserPageProblem page={page} onRetry={() => actions.reload(pageId)} />;
    }
    if (url === '') return <Opening name="the page" />;
    return <BrowserSurfaceSlot chatId={state.chatId} refreshKey={`${pageId} ${url}`} />;
  };

  return (
    <>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border/30 px-2">
        <Button
          variant="ghost"
          size="xs"
          className="shrink-0 gap-1 pl-1 text-xs"
          onClick={() => {
            for (const open of state.pages) actions.closePage(open.pageId);
          }}
        >
          <ChevronLeft className="size-4" aria-hidden />
          Back to {appName}
        </Button>
        <span
          className="min-w-0 flex-1 truncate text-center text-xs text-muted-foreground"
          title={url}
        >
          {site}
        </span>
        {page.canGoBack && (
          <BrowserIconButton
            icon={ArrowLeft}
            label="Previous page"
            onClick={() => actions.back(pageId)}
          />
        )}
        <BrowserIconButton
          icon={ExternalLink}
          label="Open in your browser"
          onClick={() => actions.openExternal(pageId)}
        />
      </div>
      <BrowserNotice page={page} downloads={state.downloads} actions={actions} />
      {renderPage()}
    </>
  );
}
