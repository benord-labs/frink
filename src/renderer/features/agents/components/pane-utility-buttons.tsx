import { Button } from '@benord-labs/frink-primitives';
import { useAtom, useAtomValue } from 'jotai';
import { Folder, type LucideIcon, PanelBottom, PanelRight } from 'lucide-react';
import { memo, type ReactNode } from 'react';
import { chatAgentTabsAtomFamily } from '@/lib/agent-chat/agents/agents-atoms';
import { isNewChatSentinelId } from '@/lib/agent-chat/sentinel-ids';
import {
  chatPanelsAtomFamily,
  resolveSidePanelTab,
  SIDE_PANEL_TAB_SHORTCUTS,
  sidePanelAvailability,
  terminalInDrawerAtomFamily,
  terminalOpenAtomFamily,
  visibleSidePanelTabs,
} from '@/lib/atoms/side-panel-dock';
import { useAgentDrivingBrowser } from '@/lib/browser/agent-driving';
import type { ShortcutActionId } from '@/lib/hotkeys';
import { LAUNCH_FLAGS } from '../../../../shared/launch-flags';
import { Kbd } from '../../../components/ui/kbd';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../components/ui/tooltip';
import { cn } from '../../../lib/utils';

/** Tinted wrapper for the inline variant. No blur: the header behind it is static, so a blur changes
 *  no pixel but costs a GPU pass per button whenever the header is damaged. */
function InlineWrapper({ children }: { children: ReactNode }) {
  return (
    <div
      className="rounded-md bg-background/10 flex items-center justify-center"
      style={{
        // @ts-expect-error - WebKit-specific property
        // biome-ignore lint/style/useNamingConvention: vendor-prefixed CSS property name
        WebkitAppRegion: 'no-drag',
      }}
    >
      {children}
    </div>
  );
}

type PaneToggleButtonProps = {
  icon: LucideIcon;
  label: string;
  pressed: boolean;
  onClick: () => void;
  shortcutId?: ShortcutActionId;
  /** Blue while an agent drives this chat's browser, amber when the chat has changes. */
  dot?: 'agent' | 'changes' | null;
  /** Shown instead of the label, and the button does nothing, when it cannot work yet. */
  unavailableReason?: string;
};

const DOT_HINT = { agent: 'Agent is using the browser', changes: 'This chat has changes' };

// Inside the button: the toggle sits at the pane's edge, which clips anything outside it.
function ToggleDot({ dot }: { dot: 'agent' | 'changes' }) {
  return (
    <span
      className={cn(
        'absolute top-0.5 right-0.5 size-2 rounded-full ring-2 ring-background',
        dot === 'agent' ? 'bg-primary' : 'bg-amber-500',
      )}
      aria-hidden
    />
  );
}

function toggleLabel(label: string, note: string | null | undefined): string {
  return note ? `${label} (${note})` : label;
}

function PaneToggleButton({
  icon: Icon,
  label,
  pressed,
  onClick,
  shortcutId,
  dot,
  unavailableReason,
}: PaneToggleButtonProps) {
  const hint = dot ? DOT_HINT[dot] : null;
  const blocked = unavailableReason !== undefined;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          // aria-disabled, not disabled, so the tooltip can still say why
          onClick={blocked ? undefined : onClick}
          aria-disabled={blocked || undefined}
          aria-pressed={blocked ? undefined : pressed}
          aria-label={toggleLabel(label, unavailableReason ?? hint)}
          className={cn(
            'relative h-6 w-6 p-0 text-foreground transition-[background-color,transform] duration-150 ease-out active:scale-[0.97] shrink-0 rounded-md flex',
            pressed && 'bg-foreground/10',
            blocked && 'text-muted-foreground active:scale-100',
          )}
        >
          <Icon className="h-4 w-4" aria-hidden />
          {dot && <ToggleDot dot={dot} />}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {unavailableReason ?? label}
        {hint && <span className="text-muted-foreground">{hint}</span>}
        {!blocked && shortcutId && <Kbd shortcutId={shortcutId} />}
      </TooltipContent>
    </Tooltip>
  );
}

function closedPanelDot(agentDriving: boolean, hasChanges: boolean): PaneToggleButtonProps['dot'] {
  if (agentDriving) return 'agent';
  return hasChanges ? 'changes' : null;
}

type PaneUtilityButtonsProps = {
  /** The chat id, or the new-chat pane's sentinel id until its chat exists. */
  panelKey: string;
  /** Split panes only: the pane's file tree. */
  showFileTree: boolean;
  fileTreeOpen?: boolean;
  onToggleFileTree?: () => void;
  canOpenChanges?: boolean;
  canOpenTerminal: boolean;
  hasChanges?: boolean;
};

/** What the side-panel toggle shows and does for one pane. */
function useSidePanelToggle({
  panelKey,
  canOpenChanges = false,
  canOpenTerminal,
  hasChanges = false,
}: PaneUtilityButtonsProps) {
  const [panels, setPanels] = useAtom(chatPanelsAtomFamily(panelKey));
  const terminalInDrawer = useAtomValue(terminalInDrawerAtomFamily(panelKey));
  const agentDriving = useAgentDrivingBrowser(panelKey);
  const agentTabs = useAtomValue(chatAgentTabsAtomFamily(panelKey));
  const available = sidePanelAvailability(panelKey, canOpenChanges, canOpenTerminal, agentTabs);
  const lastTab = resolveSidePanelTab(
    panels.tab,
    visibleSidePanelTabs(available, terminalInDrawer),
  );
  const panelOpen = panels.open && lastTab !== null;
  const toggle = () => {
    if (panelOpen) setPanels({ open: false });
    // An agent at work in the browser is what the dot announced, so open on it.
    else if (lastTab) setPanels({ open: true, tab: agentDriving ? 'browser' : lastTab });
  };
  return {
    lastTab,
    panelOpen,
    toggle,
    showDrawerToggle: canOpenTerminal && terminalInDrawer,
    waitingForChat: LAUNCH_FLAGS.inAppBrowser && isNewChatSentinelId(panelKey),
    dot: panelOpen ? null : closedPanelDot(agentDriving, hasChanges),
  };
}

function TerminalDrawerToggle({ panelKey }: { panelKey: string }) {
  const [terminalOpen, setTerminalOpen] = useAtom(terminalOpenAtomFamily(panelKey));
  return (
    <InlineWrapper>
      <PaneToggleButton
        icon={PanelBottom}
        label={terminalOpen ? 'Hide terminal' : 'Show terminal'}
        pressed={terminalOpen}
        onClick={() => setTerminalOpen(!terminalOpen)}
        shortcutId="toggle-terminal"
      />
    </InlineWrapper>
  );
}

function FilesToggle({ open = false, onToggle }: { open?: boolean; onToggle: () => void }) {
  return (
    <InlineWrapper>
      <PaneToggleButton
        icon={Folder}
        label={open ? 'Hide files' : 'Show files'}
        pressed={open}
        onClick={onToggle}
        shortcutId="toggle-files"
      />
    </InlineWrapper>
  );
}

function SidePanelToggle({ side }: { side: ReturnType<typeof useSidePanelToggle> }) {
  return (
    <InlineWrapper>
      <PaneToggleButton
        icon={PanelRight}
        label={side.panelOpen ? 'Hide panel' : 'Show panel'}
        pressed={side.panelOpen}
        onClick={side.toggle}
        shortcutId={side.lastTab ? SIDE_PANEL_TAB_SHORTCUTS[side.lastTab] : undefined}
        dot={side.dot}
        unavailableReason={
          side.lastTab ? undefined : 'Send your first message, then the browser opens here'
        }
      />
    </InlineWrapper>
  );
}

/** The pane header's panel toggles: Files, the bottom terminal drawer, and the side panel. */
export const PaneUtilityButtons = memo(function PaneUtilityButtons(props: PaneUtilityButtonsProps) {
  const { panelKey, showFileTree, fileTreeOpen, onToggleFileTree } = props;
  const side = useSidePanelToggle(props);
  const showSideToggle = side.lastTab !== null || side.waitingForChat;
  if (!showFileTree && !side.showDrawerToggle && !showSideToggle) return null;

  return (
    <div className="flex items-center gap-1">
      {showFileTree && onToggleFileTree && (
        <FilesToggle open={fileTreeOpen} onToggle={onToggleFileTree} />
      )}
      {side.showDrawerToggle && <TerminalDrawerToggle panelKey={panelKey} />}
      {showSideToggle && <SidePanelToggle side={side} />}
    </div>
  );
});
