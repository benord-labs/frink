import { Columns2, SquarePlus } from 'lucide-react';
import type { ReactElement } from 'react';
import { Kbd } from '@/components/ui/kbd';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { SidebarNavRow } from '../../../../components/SidebarNavRow';
import { STRINGS, TIMING } from '../../../constants';
import { SplitViewControls } from '../../QuickActions';

type Props = {
  onAddSplitPane: () => void;
  isSplitActive: boolean;
  canAddSplitPane: boolean;
  onCycleLayout?: () => void;
  onResetPaneSizes?: () => void;
  onResetPaneZoom?: () => void;
};

/** Starts a split, or adds a pane to the one that is open. */
export function SplitViewNavRow({
  onAddSplitPane,
  isSplitActive,
  canAddSplitPane,
  onCycleLayout,
  onResetPaneSizes,
  onResetPaneZoom,
}: Props): ReactElement {
  return (
    <div className="flex items-center gap-1">
      <Tooltip delayDuration={TIMING.TOOLTIP_DELAY_MS}>
        <TooltipTrigger asChild>
          <SidebarNavRow
            className="flex-1"
            icon={isSplitActive ? <SquarePlus /> : <Columns2 />}
            label={isSplitActive ? STRINGS.ADD_PANE : 'Split view'}
            onClick={onAddSplitPane}
            disabled={!canAddSplitPane}
          />
        </TooltipTrigger>
        <TooltipContent side="right">
          {isSplitActive ? STRINGS.ADD_PANE : STRINGS.SPLIT_PANE}
          <Kbd shortcutId="new-agent-split" />
        </TooltipContent>
      </Tooltip>
      {/* Layout/reset controls — inline, each shown only when it can act. */}
      <SplitViewControls
        onCycleLayout={onCycleLayout}
        onResetPaneSizes={onResetPaneSizes}
        onResetPaneZoom={onResetPaneZoom}
      />
    </div>
  );
}
