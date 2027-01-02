import { Provider as JotaiProvider, useAtomValue } from 'jotai';
import { ThemeProvider, useTheme } from 'next-themes';
import {
  type LazyExoticComponent,
  lazy,
  memo,
  type ReactElement,
  Suspense,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import { Toaster } from 'sonner';
import { EasterEggOverlay } from './components/EasterEggOverlay';
import { PermissionPrompt, usePermissionPrompts } from './components/PermissionPrompt';
import { TooltipProvider } from './components/ui/tooltip';
import { WelcomeSplash } from './components/WelcomeSplash';
import { TRPCProvider } from './contexts/TRPCProvider';
import { splitViewChatIdsAtom } from './features/agents/atoms';
import { useLiveRunSync } from './features/agents/hooks/use-live-run-sync';
import { useTurnEndAnnouncements } from './features/agents/hooks/use-turn-end-announcements';
import { LoginPrompt } from './components/LoginPrompt';
import { CopyAcrossPrompt } from './features/provider-config/CopyAcrossPrompt';
import { useFlowChatReplySync } from './hooks/use-flow-chat-reply-sync';
import { useFlowExecutionEvents } from './hooks/use-flow-execution-events';
import { useMcpBackgroundPrefetch } from './hooks/use-mcp-background-prefetch';
import { useMcpImportInvalidation } from './hooks/use-mcp-import-invalidation';
import { useComposerSettingsSync } from './hooks/use-composer-settings-sync';
import { useLinkedProjectsSync } from './hooks/use-linked-projects-sync';
import { useSubChatModeSync } from './hooks/use-sub-chat-mode-sync';
import { pendingAccountAuthAtom } from './lib/atoms';
import { usePrWatchesSync } from './lib/agent-chat/pr-watch/use-pr-watches-sync';
import { useLeaveGuard } from './lib/code-editor/leave-guard/use-leave-guard';
import { appStore } from './lib/jotai-store';
import { useAgentActivitySync } from './lib/stores/use-agent-activity-sync';
import { useDeletedChatsSync } from './lib/agent-chat/deleted-chats/use-deleted-chats-sync';
import { useLimitWaitsSync } from './lib/agent-chat/limit-wait/use-limit-waits-sync';
import { useSubAgentTitle } from './lib/agent-chat/sub-agents/use-sub-agent-title';
import { isSubAgentChat } from './lib/agent-chat/sub-agents/sub-agent-chats';
import { useSubAgentsSync } from './lib/agent-chat/sub-agents/use-sub-agents-sync';
import { useRestartToast } from './lib/agent-chat/limit-wait/use-restart-toast';
import { ThemeEffects } from './lib/themes/theme-effects';

// Type for lazy-loaded page components
type LazyPage = LazyExoticComponent<() => ReactElement>;

// Lazy load route-level components for code splitting
const AgentsLayout: LazyPage = lazy(() =>
  import('./features/layout/agents-layout').then((m) => ({ default: m.AgentsLayout })),
);
// ConnectClaudeAccountPage used by Settings → Connect Claude / reauth flows.
const ConnectClaudeAccountPage: LazyPage = lazy(() =>
  import('./features/onboarding').then((m) => ({ default: m.ConnectClaudeAccountPage })),
);
// ConnectAgentAccountPage connects every other provider that keeps its own sign-in.
const ConnectAgentAccountPage = lazy(() =>
  import('./features/onboarding').then((m) => ({ default: m.ConnectAgentAccountPage })),
);
// Above every page so a quit can ask about unsaved editor tabs; same chunk as the editor panel.
const UnsavedChangesPrompt: LazyPage = lazy(() =>
  import('./features/code-editor').then((m) => ({ default: m.UnsavedChangesPrompt })),
);

const BotSends = lazy(() =>
  import('./features/agents/bot-chat/BotSends').then((m) => ({ default: m.BotSends })),
);

// Loading fallback for lazy components.
// Shares .loading-atmosphere with the HTML bootstrap loader so there's no style
// shift when the React bundle takes over from the static loading screen.
const PageLoader = () => (
  <div
    className="loading-atmosphere flex h-full w-full items-center justify-center"
    style={{ backgroundColor: 'var(--loading-bg)' }}
  >
    <svg
      className="h-[68px] w-[68px]"
      viewBox="0 0 500 500"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      style={{
        color: 'var(--loading-logo)',
        animation: 'pulse 1.5s ease-in-out infinite',
      }}
    >
      <title>Frink loading logo</title>
      <path
        d="M350.3 166.97L244.64 229.85C237.67 234 233.44 241.34 233.46 249.24C233.59 291.18 233.7 333.12 233.84 375.04L149.69 426.42V219.37C149.69 204.69 157.5 191.03 170.37 183.19L350.3 73.59V166.97Z"
        fill="currentColor"
      />
      <path
        d="M350.3 199.41V285.79L260.18 340.79V263.8C260.18 257.46 263.57 251.57 269.15 248.22L350.3 199.41Z"
        fill="currentColor"
      />
    </svg>
  </div>
);

/**
 * Gate component - cheap, no splitView subscription.
 * Only mounts ActivePermissionPrompt when a request exists.
 */
const GlobalPermissionPrompt = memo(function GlobalPermissionPrompt() {
  const {
    currentRequest,
    currentPosition,
    queueTotal,
    hasRequests,
    approve,
    deny,
    next,
    previous,
    removeOrphanedRequests,
  } = usePermissionPrompts();
  if (!hasRequests) return null;

  return (
    <ActivePermissionPrompt
      currentRequest={currentRequest}
      currentPosition={currentPosition}
      queueTotal={queueTotal}
      approve={approve}
      deny={deny}
      next={next}
      previous={previous}
      removeOrphanedRequests={removeOrphanedRequests}
    />
  );
});

/**
 * Inner component - only mounted when a permission request is active.
 * Subscribes to splitViewChatIdsAtom to resolve pane number.
 */
const ActivePermissionPrompt = memo(function ActivePermissionPrompt({
  currentRequest,
  currentPosition,
  queueTotal,
  approve,
  deny,
  next,
  previous,
  removeOrphanedRequests,
}: {
  currentRequest: ReturnType<typeof usePermissionPrompts>['currentRequest'];
  currentPosition: number;
  queueTotal: number;
  approve: ReturnType<typeof usePermissionPrompts>['approve'];
  deny: ReturnType<typeof usePermissionPrompts>['deny'];
  next: ReturnType<typeof usePermissionPrompts>['next'];
  previous: ReturnType<typeof usePermissionPrompts>['previous'];
  removeOrphanedRequests: ReturnType<typeof usePermissionPrompts>['removeOrphanedRequests'];
}) {
  const chatIds = useAtomValue(splitViewChatIdsAtom);
  const previousChatIdsRef = useRef<string[]>([]);

  // Auto-deny only when a pane was closed (chat removed from list), not when request arrived before list updated
  useEffect(() => {
    const activeChatIds = chatIds.filter((id): id is string => id !== null);
    // A sub-agent works on unseen, so leaving its pane is no answer to what it asks.
    const closable = previousChatIdsRef.current.filter((id) => !isSubAgentChat(id));
    removeOrphanedRequests(activeChatIds, closable);
    previousChatIdsRef.current = activeChatIds;
  }, [chatIds, removeOrphanedRequests]);

  // Resolve chatId → 1-indexed pane number (only meaningful with >= 2 panes)
  const paneNumber = useMemo(() => {
    if (chatIds.length < 2 || !currentRequest?.chatId) return undefined;
    const idx = chatIds.indexOf(currentRequest.chatId);
    if (idx < 0) return undefined;
    return idx + 1;
  }, [chatIds, currentRequest?.chatId]);

  const subAgentTitle = useSubAgentTitle(currentRequest?.chatId);

  // Memoize to preserve referential identity for PermissionHeader memo
  const queueInfo = useMemo(
    () => (queueTotal > 1 ? { current: currentPosition, total: queueTotal } : undefined),
    [queueTotal, currentPosition],
  );

  return (
    <section
      className="fixed bottom-4 right-4 z-100 flex max-w-md flex-col gap-2"
      aria-live="polite"
      aria-label="Permission requests"
      data-native-view-intersecting=""
    >
      <Suspense>
        <BotSends isLoose />
      </Suspense>
      {currentRequest && (
        <PermissionPrompt
          key={currentRequest.requestId}
          request={currentRequest}
          onApprove={approve}
          onDeny={deny}
          paneNumber={paneNumber}
          subAgentTitle={subAgentTitle}
          queueInfo={queueInfo}
          onNext={queueTotal > 1 ? next : undefined}
          onPrevious={queueTotal >= 3 ? previous : undefined}
        />
      )}
    </section>
  );
});

/**
 * Custom Toaster that adapts to theme
 */
const ThemedToaster = memo(function ThemedToaster() {
  const { resolvedTheme } = useTheme();

  return (
    <Toaster
      position="bottom-right"
      theme={resolvedTheme as 'light' | 'dark' | 'system'}
      closeButton
    />
  );
});

/** Follows what main, or another window, changes about a chat. */
function useChatChangesSync() {
  useLinkedProjectsSync();
  useDeletedChatsSync();
}

/** Mounts global event listeners: flow execution, chat reply sync, and MCP sync. */
function GlobalEventListeners() {
  useLiveRunSync();
  useFlowExecutionEvents();
  useFlowChatReplySync();
  useSubChatModeSync();
  useComposerSettingsSync();
  useChatChangesSync();
  usePrWatchesSync();
  useTurnEndAnnouncements();
  useLimitWaitsSync();
  useSubAgentsSync();
  useRestartToast();
  useAgentActivitySync();
  useMcpBackgroundPrefetch();
  useMcpImportInvalidation();
  useLeaveGuard();
  return null;
}

/**
 * Main content router - decides which page to show
 * Post-signin: chat interface (AgentsLayout) or OAuth when adding account from Settings
 */
const AppContent = memo(function AppContent() {
  const pendingAccountAuth = useAtomValue(pendingAccountAuthAtom);

  // Show the provider's Connect page when a passthrough connect/reauth flow is pending.
  if (pendingAccountAuth !== null) {
    const { provider } = pendingAccountAuth;
    return (
      <Suspense fallback={<PageLoader />}>
        {provider === 'claude-code' ? (
          <ConnectClaudeAccountPage />
        ) : (
          <ConnectAgentAccountPage provider={provider} />
        )}
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<PageLoader />}>
      <AgentsLayout />
    </Suspense>
  );
});

export function App() {
  useEffect(() => {
    // Report the saved analytics preference; the main process sends nothing until it has it
    const syncOptOutStatus = async () => {
      try {
        const optOut = localStorage.getItem('preferences:analytics-opt-out') === 'true';
        await window.desktopApi?.setAnalyticsOptOut(optOut);
      } catch (_error) {}
    };
    syncOptOutStatus();
  }, []);

  return (
    <JotaiProvider store={appStore}>
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
        <ThemeEffects>
          <TooltipProvider delayDuration={100}>
            <TRPCProvider>
              <GlobalEventListeners />
              <div
                data-agents-page
                className="h-screen w-screen bg-background text-foreground overflow-hidden"
              >
                <AppContent />
              </div>
              <ThemedToaster />
              <GlobalPermissionPrompt />
              <LoginPrompt />
              <Suspense fallback={null}>
                <UnsavedChangesPrompt />
              </Suspense>
              <CopyAcrossPrompt />
              <EasterEggOverlay />
              <WelcomeSplash />
            </TRPCProvider>
          </TooltipProvider>
        </ThemeEffects>
      </ThemeProvider>
    </JotaiProvider>
  );
}
