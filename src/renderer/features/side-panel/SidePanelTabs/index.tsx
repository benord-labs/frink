import { Button } from '@benord-labs/frink-primitives';
import { Bot, Diff, Globe, type LucideIcon, SquareTerminal, X } from 'lucide-react';
import { memo } from 'react';
import { Kbd } from '@/components/ui/kbd';
import { TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { ChatAgentsSummary } from '@/lib/agent-chat/agents/agents-atoms';
import { SIDE_PANEL_TAB_SHORTCUTS, type SidePanelTab } from '@/lib/atoms/side-panel-dock';
import { cn } from '@/lib/utils';

const TAB_LOOK: Record<SidePanelTab, { label: string; icon: LucideIcon }> = {
  browser: { label: 'Browser', icon: Globe },
  changes: { label: 'Changes', icon: Diff },
  terminal: { label: 'Terminal', icon: SquareTerminal },
  agents: { label: 'Agents', icon: Bot },
};

type SidePanelTabsProps = {
  tabs: readonly SidePanelTab[];
  activeTab: SidePanelTab;
  changesCount: number;
  agentDriving: boolean;
  agents: ChatAgentsSummary;
  onClose: () => void;
};

type TabProps = Omit<SidePanelTabsProps, 'tabs' | 'activeTab' | 'onClose'> & { tab: SidePanelTab };

/** The tab's count, which below 22rem sheds to a corner dot, so the strip never scrolls sideways. */
function CountBadge({ count, dot }: { count: number; dot: string }) {
  return (
    <>
      <span className="tabular-nums text-muted-foreground @max-[22rem]/side-panel:hidden">
        {count}
      </span>
      <span
        className={cn(
          'absolute -top-0.5 -right-0.5 hidden size-2 rounded-full ring-2 ring-background @max-[22rem]/side-panel:block',
          dot,
        )}
        aria-hidden
      />
    </>
  );
}

function TabBadge({ tab, changesCount, agentDriving, agents }: TabProps) {
  if (tab === 'browser' && agentDriving) {
    return <span className="size-1.5 rounded-full bg-primary" aria-hidden />;
  }
  if (tab === 'agents' && agents.needsYou) {
    return <span className="size-1.5 rounded-full bg-amber-500" aria-hidden />;
  }
  if (tab === 'agents' && agents.live > 0) {
    return <CountBadge count={agents.live} dot="bg-muted-foreground" />;
  }
  if (tab !== 'changes' || changesCount === 0) return null;
  return <CountBadge count={changesCount} dot="bg-amber-500" />;
}

function tabHint({ tab, agentDriving, agents }: TabProps): string {
  if (tab === 'browser' && agentDriving) return 'Agent is using the browser';
  if (tab === 'agents' && agents.needsYou) return 'An agent needs you';
  if (tab === 'agents' && agents.live > 0) return `Agents · ${agents.live} running`;
  return TAB_LOOK[tab].label;
}

function SidePanelTabTrigger(props: TabProps) {
  const { label, icon: Icon } = TAB_LOOK[props.tab];
  // The tooltip trigger overwrites the tab's data-state, so the selected look keys on aria-selected.
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <TabsTrigger
          value={props.tab}
          className="relative h-6 gap-1.5 rounded-md px-1.5 py-0 text-xs font-normal text-muted-foreground shadow-none ring-offset-0 hover:bg-foreground/5 hover:text-foreground aria-selected:bg-foreground/10 aria-selected:text-foreground @max-[22rem]/side-panel:px-1"
        >
          <Icon className="size-4 shrink-0" aria-hidden />
          <span className="@max-[22rem]/side-panel:sr-only">{label}</span>
          <TabBadge {...props} />
        </TabsTrigger>
      </TooltipTrigger>
      <TooltipContent side="top">
        {tabHint(props)}
        <Kbd shortcutId={SIDE_PANEL_TAB_SHORTCUTS[props.tab]} />
      </TooltipContent>
    </Tooltip>
  );
}

/** The dock's tab strip: one segment per tab that works in this chat, and one close button. */
export const SidePanelTabs = memo(function SidePanelTabs({
  tabs,
  activeTab,
  changesCount,
  agentDriving,
  agents,
  onClose,
}: SidePanelTabsProps) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border/30 px-1.5">
      <TabsList
        aria-label="Panel"
        className="h-auto min-w-0 flex-1 justify-start gap-0.5 overflow-hidden rounded-none bg-transparent p-0"
      >
        {tabs.map((tab) => (
          <SidePanelTabTrigger
            key={tab}
            tab={tab}
            changesCount={changesCount}
            agentDriving={agentDriving}
            agents={agents}
          />
        ))}
      </TabsList>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={onClose}
            aria-label="Close panel"
            className="h-6 w-6 shrink-0 rounded-md p-0 text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" aria-hidden />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top">
          Close panel
          <Kbd shortcutId={SIDE_PANEL_TAB_SHORTCUTS[activeTab]} />
        </TooltipContent>
      </Tooltip>
    </div>
  );
});
