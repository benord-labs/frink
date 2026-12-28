import { lazy, type ReactElement, type ReactNode, Suspense } from 'react';
import { ChatAtmosphereSurface } from '@/components/ChatAtmosphereSurface';
import { OpenSidebarButton } from '@/components/ui/open-sidebar-button';
import { AgentsContent } from '@/features/agents';
import { CodeEditorPanel } from '@/features/code-editor';
import { FlowsPage } from '@/features/flows';
import { SettingsPage } from '@/features/settings';
import { WorkQueue } from '@/features/work-queue';
import type { ActiveOverlay } from '@/lib/atoms';
import { cn } from '@/lib/utils';

// Loaded on first use, so the browser feature stays out of the main bundle.
const AppPage = lazy(() => import('@/features/apps').then((m) => ({ default: m.AppPage })));
const BotPage = lazy(() => import('@/features/bot').then((m) => ({ default: m.BotPage })));

type Props = {
  activeOverlay: ActiveOverlay;
  isMobile: boolean;
  onCloseOverlay: () => void;
  onCloseSettings: () => void;
  onRequestWorkQueueClose: () => void;
  /** Work Queue, Flows and the Bot page use this to leave their page and show a chat. */
  onNavigateWorkQueueToChat: (chatId: string) => void;
  /**
   * Sidebar-reopen affordance state. `canToggle` must come from the layout view policy rather than
   * a raw `isMobile` check — the two diverge on the Flows destination, where the dashboard offers
   * the sidebar and the editor does not.
   */
  sidebar?: { canToggle: boolean; isOpen: boolean; onOpen: () => void };
};

/**
 * Work Queue, Flows and Bot are centred columns with an empty top-left corner, so their trigger is
 * positioned out of flow; an app's full-width bar reserves a slot for it ahead of the title.
 */
function renderSidebarTrigger(sidebar: Props['sidebar'], reserveLayoutSpace = false): ReactNode {
  if (!sidebar?.canToggle || sidebar.isOpen) {
    return undefined;
  }
  return (
    <OpenSidebarButton
      isSidebarOpen={sidebar.isOpen}
      onOpenSidebar={sidebar.onOpen}
      reserveLayoutSpace={reserveLayoutSpace}
    />
  );
}

/** The chat and its editor, kept mounted while another destination is in front of them. */
function ChatSurface({ activeOverlay, isMobile }: Pick<Props, 'activeOverlay' | 'isMobile'>) {
  const isSettings = activeOverlay === 'settings';
  // Hidden, not just covered: a chat's own browser page would be drawn over an app.
  const isHidden =
    activeOverlay === 'workqueue' || activeOverlay === 'app' || activeOverlay === 'bot';
  const isCovered = activeOverlay !== null;

  return (
    <>
      {isHidden && isMobile ? null : (
        <div className={isHidden ? 'hidden' : 'contents'}>
          <CodeEditorPanel />
        </div>
      )}
      {/* Settings covers the chat rather than replacing it; content-visibility keeps the chat's
          rendering cached, so closing Settings repaints instead of rebuilding every pane. */}
      <section
        aria-label="Chat"
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-hidden',
          isHidden && 'hidden',
          isSettings && '[content-visibility:hidden]',
        )}
        aria-hidden={isCovered || undefined}
        data-work-queue-return-target
        inert={isCovered || undefined}
        tabIndex={-1}
      >
        <AgentsContent />
      </section>
    </>
  );
}

/** The one mounted surface for each mutually exclusive Agents destination. */
export function AgentsDestinationPane({
  activeOverlay,
  isMobile,
  onCloseOverlay,
  onCloseSettings,
  onRequestWorkQueueClose,
  onNavigateWorkQueueToChat,
  sidebar,
}: Props): ReactElement {
  const sidebarTrigger = renderSidebarTrigger(sidebar);

  if (activeOverlay === 'flows') {
    return (
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <CodeEditorPanel />
        <ChatAtmosphereSurface className="bg-background">
          <FlowsPage
            onClose={onCloseOverlay}
            onOpenChat={onNavigateWorkQueueToChat}
            sidebarTrigger={sidebarTrigger}
          />
        </ChatAtmosphereSurface>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <ChatSurface activeOverlay={activeOverlay} isMobile={isMobile} />
      {activeOverlay === 'settings' ? (
        <div className="absolute inset-0 flex flex-col" data-agents-destination="settings">
          <SettingsPage onClose={onCloseSettings} />
        </div>
      ) : null}
      {activeOverlay === 'workqueue' ? (
        <ChatAtmosphereSurface className="bg-background" data-agents-destination="workqueue">
          <WorkQueue
            onRequestClose={onRequestWorkQueueClose}
            onNavigateToChat={onNavigateWorkQueueToChat}
            sidebarTrigger={sidebarTrigger}
          />
        </ChatAtmosphereSurface>
      ) : null}
      {activeOverlay === 'bot' ? (
        <ChatAtmosphereSurface className="bg-background" data-agents-destination="bot">
          <Suspense fallback={null}>
            <BotPage
              onClose={onCloseOverlay}
              onOpenChat={onNavigateWorkQueueToChat}
              sidebarTrigger={sidebarTrigger}
            />
          </Suspense>
        </ChatAtmosphereSurface>
      ) : null}
      {activeOverlay === 'app' ? (
        <Suspense fallback={null}>
          <AppPage
            sidebarTrigger={renderSidebarTrigger(sidebar, true)}
            isMobile={isMobile}
            onClose={onCloseOverlay}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
