import { Button } from '@benord-labs/frink-primitives';
import { Diff, Globe, type LucideIcon, SquareTerminal, X } from 'lucide-react';
import { memo } from 'react';
import { Kbd } from '@/components/ui/kbd';
import { TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { SIDE_PANEL_TAB_SHORTCUTS, type SidePanelTab } from '@/lib/atoms/side-panel-dock';

const TAB_LOOK: Record<SidePanelTab, { label: string; icon: LucideIcon }> = {
  browser: { label: 'Browser', icon: Globe },
  changes: { label: 'Changes', icon: Diff },
  terminal: { label: 'Terminal', icon: SquareTerminal },
};

type SidePanelTabsProps = {
  tabs: readonly SidePanelTab[];
  activeTab: SidePanelTab;
  changesCount: number;
  agentDriving: boolean;
  onClose: () => void;
};

type TabProps = { tab: SidePanelTab; changesCount: number; agentDriving: boolean };

// Below 22rem labels and the count shed to icons and a dot, so the strip never scrolls sideways.
function TabBadge({ tab, changesCount, agentDriving }: TabProps) {
  if (tab === 'browser' && agentDriving) {
    return <span className="size-1.5 rounded-full bg-primary" aria-hidden />;
  }
  if (tab !== 'changes' || changesCount === 0) return null;
  return (
    <>
      <span className="tabular-nums text-muted-foreground @max-[22rem]/side-panel:hidden">
        {changesCount}
      </span>
      <span
        className="absolute -top-0.5 -right-0.5 hidden size-2 rounded-full bg-amber-500 ring-2 ring-background @max-[22rem]/side-panel:block"
        aria-hidden
      />
    </>
  );
}

function SidePanelTabTrigger({ tab, changesCount, agentDriving }: TabProps) {
  const { label, icon: Icon } = TAB_LOOK[tab];
  // The tooltip trigger overwrites the tab's data-state, so the selected look keys on aria-selected.
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <TabsTrigger
          value={tab}
          className="relative h-6 gap-1.5 rounded-md px-1.5 py-0 text-xs font-normal text-muted-foreground shadow-none ring-offset-0 hover:bg-foreground/5 hover:text-foreground aria-selected:bg-foreground/10 aria-selected:text-foreground @max-[22rem]/side-panel:px-1"
        >
          <Icon className="size-4 shrink-0" aria-hidden />
          <span className="@max-[22rem]/side-panel:sr-only">{label}</span>
          <TabBadge tab={tab} changesCount={changesCount} agentDriving={agentDriving} />
        </TabsTrigger>
      </TooltipTrigger>
      <TooltipContent side="top">
        {tab === 'browser' && agentDriving ? 'Agent is using the browser' : label}
        <Kbd shortcutId={SIDE_PANEL_TAB_SHORTCUTS[tab]} />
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
