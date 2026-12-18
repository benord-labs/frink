import { Button } from '@benord-labs/frink-primitives';
import { Bot, Diff, Globe, type LucideIcon, SquareTerminal, Workflow, X } from 'lucide-react';
import { memo } from 'react';
import { Kbd } from '@/components/ui/kbd';
import { TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { type ChatAgentTabs, isAgentTab } from '@/lib/agent-chat/agents/agent-rows';
import { SIDE_PANEL_TAB_SHORTCUTS, type SidePanelTab } from '@/lib/atoms/side-panel-dock';
import { cn } from '@/lib/utils';

const TAB_LOOK: Record<SidePanelTab, { label: string; icon: LucideIcon }> = {
  browser: { label: 'Browser', icon: Globe },
  changes: { label: 'Changes', icon: Diff },
  terminal: { label: 'Terminal', icon: SquareTerminal },
  agents: { label: 'Agents', icon: Bot },
  workflows: { label: 'Workflows', icon: Workflow },
};

type SidePanelTabsProps = {
  tabs: readonly SidePanelTab[];
  activeTab: SidePanelTab;
  changesCount: number;
  agentDriving: boolean;
  agentTabs: ChatAgentTabs;
  onClose: () => void;
};

type TabProps = Omit<SidePanelTabsProps, 'tabs' | 'activeTab' | 'onClose'> & {
  tab: SidePanelTab;
  /** Hides the name on a narrow strip; the open tab keeps it, the rest keep it in their tooltip. */
  shedName?: string;
};

/** All five labelled tabs fit in 32rem. */
const SHED_NAME = '@max-[32rem]/side-panel:sr-only';

function tabHint({ tab, agentDriving, agentTabs }: TabProps): string {
  if (tab === 'browser' && agentDriving) return 'Agent is using the browser';
  const hint = isAgentTab(tab) ? agentTabs[tab]?.hint : null;
  return hint ? `${TAB_LOOK[tab].label} · ${hint}` : TAB_LOOK[tab].label;
}

/** Amber while an agent tab needs the user; lit, like the open tab, while an agent drives the
 * browser. */
function tabTone({ tab, agentDriving, agentTabs }: TabProps): string | undefined {
  if (isAgentTab(tab) && agentTabs[tab]?.needsYou) return 'text-warning hover:text-warning';
  return tab === 'browser' && agentDriving ? 'text-foreground' : undefined;
}

function SidePanelTabTrigger(props: TabProps) {
  const { tab, changesCount } = props;
  const { label, icon: Icon } = TAB_LOOK[tab];
  const shortcut = SIDE_PANEL_TAB_SHORTCUTS[tab];
  const shed = cn('@max-[22rem]/side-panel:sr-only', props.shedName);
  // The tooltip trigger overwrites the tab's data-state, so the selected look keys on aria-selected.
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <TabsTrigger
          value={tab}
          className={cn(
            'relative h-6 gap-1.5 rounded-md px-1.5 py-0 text-xs font-normal text-muted-foreground shadow-none ring-offset-0 hover:bg-foreground/5 hover:text-foreground focus-visible:ring-1 focus-visible:ring-foreground/30 focus-visible:ring-offset-0 aria-selected:bg-foreground/7 aria-selected:text-foreground @max-[22rem]/side-panel:px-1',
            tabTone(props),
          )}
        >
          <Icon className="size-4 shrink-0" aria-hidden />
          <span className={shed}>{label}</span>
          {tab === 'changes' && changesCount > 0 ? (
            <span className={cn('tabular-nums text-muted-foreground', shed)}>{changesCount}</span>
          ) : null}
        </TabsTrigger>
      </TooltipTrigger>
      <TooltipContent side="top">
        {tabHint(props)}
        {shortcut ? <Kbd shortcutId={shortcut} /> : null}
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
  agentTabs,
  onClose,
}: SidePanelTabsProps) {
  const closeShortcut = SIDE_PANEL_TAB_SHORTCUTS[activeTab];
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
            // The open tab, and the Browser while an agent drives it, keep their names.
            shedName={
              tab === activeTab || (tab === 'browser' && agentDriving) ? undefined : SHED_NAME
            }
            changesCount={changesCount}
            agentDriving={agentDriving}
            agentTabs={agentTabs}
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
          {closeShortcut ? <Kbd shortcutId={closeShortcut} /> : null}
        </TooltipContent>
      </Tooltip>
    </div>
  );
});
