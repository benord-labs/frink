import { Button } from '@benord-labs/frink-primitives';
import { useAtomValue } from 'jotai';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isLocalNotRunning } from '../../../../shared/lib/browser/load-error';
import { type AppListItem, appBrowserKey, appLinksKey } from '../../../../shared/types/apps';
import type { BrowserPageState, BrowserState } from '../../../../shared/types/browser';
import { AppIcon } from '@/components/AppIcon';
import { Spinner } from '@/components/ui/spinner';
import { BrowserNotice, BrowserPageProblem, BrowserSurfaceSlot } from '@/features/browser';
import { useApps } from '@/lib/apps/use-apps';
import { activeAppIdAtom, appFocusRequestAtom } from '@/lib/atoms';
import { type BrowserActions, createBrowserActions } from '@/lib/browser/browser-actions';
import {
  type BrowserPanelCommand,
  runPageCommand,
  useBrowserPanelCommands,
  useBrowserShortcutBridge,
} from '@/lib/browser/browser-shortcuts';
import {
  activeBrowserPage,
  type BrowserStateStore,
  useBrowserState,
} from '@/lib/browser/browser-state';
import { hasPageProblem } from '@/lib/browser/page-labels';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/utils';
import { isMacOS } from '@/lib/utils/platform';
import { AppMenu } from '../AppMenu';
import { AppRunStatus } from '../AppRunStatus';
import { AppLinkPage, type LinkPageActions } from './AppLinkPage';
import { Centered, Opening } from './Opening';

const PAGE_CLOSED_AFTER_MS = 500;

type PageActions = Pick<BrowserActions, 'reload' | 'zoom' | 'answerExternalLink' | 'showDownload'>;

type AppPageProps = {
  /** Opens the sidebar; absent while it is open or cannot be shown. */
  sidebarTrigger?: ReactNode;
  /** The window is too narrow for the sidebar, so the page offers its own way back to chats. */
  isMobile: boolean;
  onClose: () => void;
  /** What drives the page; the real browser unless a test brings its own. */
  browserStore?: BrowserStateStore;
  createActions?: (browserKey: string) => LinkPageActions;
};

function Failure({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Centered>
      <p role="alert" className="max-w-72">
        {message}
      </p>
      <Button variant="secondary" size="xs" className="text-xs" onClick={onRetry}>
        Try again
      </Button>
    </Centered>
  );
}

/** False once the user is somewhere else in Frink, such as a dialog or the search box. */
function isKeyboardFree(): boolean {
  const focused = document.activeElement;
  // The app's own row in the sidebar is where they opened it from.
  return !focused || focused === document.body || focused.matches('[aria-current="page"]');
}

/** True once a page that was there has been gone for a moment. The page of an app that stops goes
 * just before the app list says so, and that is not the app closing it. */
function usePageClosed(hasPage: boolean): boolean {
  const hadPage = useRef(false);
  const [isClosed, setIsClosed] = useState(false);
  useEffect(() => {
    if (hasPage) hadPage.current = true;
    if (hasPage || !hadPage.current) return setIsClosed(false);
    const timer = setTimeout(() => setIsClosed(true), PAGE_CLOSED_AFTER_MS);
    return () => clearTimeout(timer);
  }, [hasPage]);
  return isClosed;
}

/** Until its first answer a page is blank, which would flash white over a dark Frink. */
const isDrawn = (page: BrowserPageState): boolean =>
  !hasPageProblem(page) && (page.url !== '' || !page.loading);

/** Gives the page the keyboard once it shows, and each time its tab is chosen. */
function usePageFocus(id: string, isShown: boolean): void {
  const focusRequest = useAtomValue(appFocusRequestAtom);
  const { mutate: focusPage } = trpc.apps.focus.useMutation();
  useEffect(() => {
    if (focusRequest && isShown && isKeyboardFree()) focusPage({ id });
  }, [focusRequest, isShown, focusPage, id]);
}

type AppPageProblemProps = { app: AppListItem; page: BrowserPageState; onReload: () => void };

function AppPageProblem({ app, page, onReload }: AppPageProblemProps) {
  const start = trpc.apps.start.useMutation();
  // Reloading can't bring back an app that stopped answering, but Frink can start this one.
  const needsStart = !!app.local && !!page.loadError && isLocalNotRunning(page.loadError);
  return (
    <BrowserPageProblem
      page={page}
      appName={app.name}
      isRunByFrink={!!app.local}
      onRetry={() => (needsStart ? start.mutate({ id: app.id }) : onReload())}
    />
  );
}

type AppContentProps = {
  app: AppListItem;
  state: BrowserState | null;
  page: BrowserPageState | null;
  actions: PageActions;
};

/** The app's real page, once the app is up. */
function AppContent({ app, state, page, actions }: AppContentProps) {
  const key = appBrowserKey(app.id);
  const opening = trpc.apps.open.useMutation();
  const { mutate: open } = opening;
  useEffect(() => open({ id: app.id }), [open, app.id]);

  useBrowserShortcutBridge();
  const pageId = page?.pageId;
  const onCommand = useCallback(
    (command: BrowserPanelCommand) => {
      if (pageId && command !== 'focus-address') runPageCommand(command, pageId, actions);
    },
    [actions, pageId],
  );
  useBrowserPanelCommands(key, true, onCommand);

  // An app can close its own page; opening it again unasked could go round forever.
  const isClosed = usePageClosed(!!page);

  const renderPage = () => {
    if (!page) {
      const problem = opening.error?.message ?? (isClosed && `${app.name} closed its page.`);
      if (!problem) return <Opening name={app.name} />;
      return <Failure message={problem} onRetry={() => open({ id: app.id })} />;
    }
    if (hasPageProblem(page)) {
      return <AppPageProblem app={app} page={page} onReload={() => actions.reload(page.pageId)} />;
    }
    if (!isDrawn(page)) return <Opening name={app.name} />;
    return <BrowserSurfaceSlot chatId={key} refreshKey={`${page.pageId} ${page.url}`} />;
  };

  return (
    <>
      {page && <BrowserNotice page={page} downloads={state?.downloads} actions={actions} />}
      {renderPage()}
    </>
  );
}

type AppHeaderProps = Pick<AppPageProps, 'sidebarTrigger' | 'isMobile' | 'onClose'> & {
  app: AppListItem;
  isLoading: boolean;
  /** Absent while the app has no page to reload. */
  onReload?: () => void;
};

function AppHeader(props: AppHeaderProps) {
  const { app, isLoading, onReload, sidebarTrigger, isMobile, onClose } = props;
  return (
    <header
      className={cn(
        'drag-region relative flex min-h-9 shrink-0 items-center gap-2 border-b border-border/30 px-2 [--open-sidebar-slot-start:0.5rem]',
        // Clears the macOS window buttons when no sidebar sits under them.
        isMacOS() && (sidebarTrigger || isMobile) && 'pt-7 pb-1',
      )}
    >
      {sidebarTrigger}
      <AppIcon icon={app.icon} className="shrink-0" />
      <h1 className="min-w-0 truncate text-sm font-medium text-foreground">{app.name}</h1>
      {isLoading && (
        <Spinner className="size-3.5 text-muted-foreground" label={`Loading ${app.name}`} />
      )}
      <div className="no-drag ml-auto flex shrink-0 items-center gap-1">
        {isMobile && (
          <Button variant="ghost" size="xs" className="text-xs" onClick={onClose}>
            View chats
          </Button>
        )}
        <AppMenu app={app} onReload={onReload} onRemove={onClose} />
      </div>
    </header>
  );
}

function AppView(props: AppPageProps & { app: AppListItem }) {
  const { app, browserStore, createActions = createBrowserActions, ...header } = props;
  const key = appBrowserKey(app.id);
  const state = useBrowserState(key, browserStore);
  const actions = useMemo(() => createActions(key), [createActions, key]);
  const runState = app.local?.state;
  const isUp = !runState || runState.phase === 'running';
  const page = isUp ? activeBrowserPage(state) : null;
  const linksKey = appLinksKey(app.id);
  const links = useBrowserState(linksKey, browserStore);
  const linkActions = useMemo(() => createActions(linksKey), [createActions, linksKey]);
  const opened = activeBrowserPage(links);
  // One that only downloaded a file has nothing to show, so the app stays.
  const isEmpty = !!opened && opened.url === '' && !opened.loading && !hasPageProblem(opened);
  const linkPage = isEmpty ? null : opened;
  const shown = linkPage ?? page;
  usePageFocus(app.id, !!shown && isDrawn(shown));
  const reload = linkPage ? linkActions.reload : actions.reload;

  const renderContent = () => {
    if (links && linkPage) {
      return <AppLinkPage appName={app.name} state={links} page={linkPage} actions={linkActions} />;
    }
    return (
      <>
        {opened && (
          <BrowserNotice page={opened} downloads={links?.downloads} actions={linkActions} />
        )}
        {isUp ? (
          <AppContent app={app} state={state} page={page} actions={actions} />
        ) : (
          <AppRunStatus app={app} state={runState} />
        )}
      </>
    );
  };

  return (
    <main
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
      aria-label={app.name}
      data-agents-page
      data-agents-destination="app"
    >
      <AppHeader
        {...header}
        app={app}
        isLoading={!!shown?.loading}
        onReload={shown ? () => reload(shown.pageId) : undefined}
      />
      {renderContent()}
    </main>
  );
}

/** An added app, full size: the real page the user's own app serves. */
export function AppPage(props: AppPageProps) {
  const { onClose } = props;
  const id = useAtomValue(activeAppIdAtom);
  const apps = useApps();
  const app = apps.data?.find((candidate) => candidate.id === id);
  const isGone = apps.isSuccess && !apps.isFetching && !app;
  useEffect(() => {
    if (isGone) onClose();
  }, [isGone, onClose]);
  if (app) return <AppView key={app.id} app={app} {...props} />;
  if (!apps.error) return null;
  return <Failure message={apps.error.message} onRetry={() => void apps.refetch()} />;
}
