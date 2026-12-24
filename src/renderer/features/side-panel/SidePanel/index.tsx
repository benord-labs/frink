import { useAtom, useAtomValue } from 'jotai';
import { type ComponentType, lazy, memo, type ReactNode, Suspense, useCallback } from 'react';
import { ResizableSidebar } from '@/components/ui/resizable-sidebar';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { InsetGlassSidebarShell } from '@/features/sidebar';
import { TerminalSidebar } from '@/features/terminal';
import {
  chatPanelsAtomFamily,
  resolveSidePanelTab,
  type SidePanelTab,
  sidePanelAvailability,
  sidePanelWidthAtom,
  terminalInDrawerAtomFamily,
  visibleSidePanelTabs,
} from '@/lib/atoms/side-panel-dock';
import { type AgentTab, isAgentTab } from '@/lib/agent-chat/agents/agent-rows';
import { chatAgentTabsAtomFamily } from '@/lib/agent-chat/agents/agents-atoms';
import { useAgentDrivingBrowser } from '@/lib/browser/agent-driving';
import { useChatPanelShortcuts } from '@/lib/hotkeys/use-chat-panel-shortcuts';
import { SidePanelTabs } from '../SidePanelTabs';

const BrowserPanel = lazy(() =>
  import('@/features/browser').then((m) => ({ default: m.BrowserPanel })),
);

type SidePanelProps = {
  chatId: string;
  /** The chat's Changes view; null when the chat has no worktree to diff. */
  changes: ReactNode;
  changesCount: number;
  /** The chat's Agents or Workflows view, given the tab it shows. */
  AgentsView: ComponentType<{ chatId: string; tab: AgentTab }>;
  /** The terminal's working folder; null when the chat has none. */
  cwd: string | null;
  isPaneActive?: boolean;
};

type TabContentProps = Omit<SidePanelProps, 'changesCount'> & { tab: SidePanelTab };

function SidePanelTabContent({
  tab,
  chatId,
  changes,
  AgentsView,
  cwd,
  isPaneActive,
}: TabContentProps) {
  if (tab === 'changes') return changes;
  if (isAgentTab(tab)) return <AgentsView chatId={chatId} tab={tab} />;
  if (tab === 'terminal' && cwd) {
    return (
      <TerminalSidebar chatId={chatId} cwd={cwd} workspaceId={chatId} isPaneActive={isPaneActive} />
    );
  }
  return (
    <Suspense fallback={null}>
      <BrowserPanel chatId={chatId} cwd={cwd} isPaneActive={isPaneActive} />
    </Suspense>
  );
}

/** A chat's right-hand dock: one resizable panel with Browser, Changes and Terminal tabs, plus an
 * Agents or Workflows tab for each kind the chat has started. */
export const SidePanel = memo(function SidePanel({
  chatId,
  changes,
  changesCount,
  AgentsView,
  cwd,
  isPaneActive = true,
}: SidePanelProps) {
  const [panels, setPanels] = useAtom(chatPanelsAtomFamily(chatId));
  const terminalInDrawer = useAtomValue(terminalInDrawerAtomFamily(chatId));
  const agentDriving = useAgentDrivingBrowser(chatId);
  const agentTabs = useAtomValue(chatAgentTabsAtomFamily(chatId));
  const available = sidePanelAvailability(chatId, changes != null, cwd !== null, agentTabs);
  useChatPanelShortcuts(chatId, isPaneActive, available);

  const tabs = visibleSidePanelTabs(available, terminalInDrawer);
  const tab = resolveSidePanelTab(panels.tab, tabs);
  const close = useCallback(() => setPanels({ open: false }), [setPanels]);
  const select = (value: string) => {
    const next = tabs.find((candidate) => candidate === value);
    if (next) setPanels({ tab: next });
  };

  return (
    <ResizableSidebar
      isOpen={panels.open && tab !== null}
      onClose={close}
      widthAtom={sidePanelWidthAtom}
      minWidth={350}
      side="right"
      animationDuration={0}
      initialWidth={0}
      exitWidth={0}
      showResizeTooltip
      className="bg-transparent"
    >
      {tab && (
        <InsetGlassSidebarShell edge="right" glassClassName="rounded-xl @container/side-panel">
          {/* Manual: a tab that merely regains focus must not replace the one the user opened. */}
          <Tabs
            value={tab}
            onValueChange={select}
            activationMode="manual"
            className="flex min-h-0 flex-1 flex-col"
          >
            <SidePanelTabs
              tabs={tabs}
              activeTab={tab}
              changesCount={changesCount}
              agentDriving={agentDriving}
              agentTabs={agentTabs}
              onClose={close}
            />
            {/* Only the shown tab is mounted; the others cost nothing while hidden. */}
            <TabsContent value={tab} className="mt-0 flex min-h-0 min-w-0 flex-1 flex-col">
              <SidePanelTabContent
                tab={tab}
                chatId={chatId}
                changes={changes}
                AgentsView={AgentsView}
                cwd={cwd}
                isPaneActive={isPaneActive}
              />
            </TabsContent>
          </Tabs>
        </InsetGlassSidebarShell>
      )}
    </ResizableSidebar>
  );
});
