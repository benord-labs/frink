/** The status row's one line about a chat's agents, workflows and commands, with a button per tab
 * that has live items, opening it while focus stays in the composer. */

import { Button } from '@benord-labs/frink-primitives';
import { useSetAtom } from 'jotai';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../components/ui/tooltip';
import { AGENT_TAB_LABEL } from '../../../lib/agent-chat/agents/agent-rows';
import type {
  StatusAction,
  StatusLine,
  StatusNoun,
} from '../../../lib/agent-chat/agents/status-line';
import { openAgentAtom } from '../../../lib/atoms/side-panel-dock';
import { cn } from '../../../lib/utils';
import { KIND_ICONS } from '../KindTile';
import { RunStatusRow } from '../RunStatusRow';

const GLYPHS: Record<StatusNoun, LucideIcon> = {
  agent: KIND_ICONS.agent,
  workflow: KIND_ICONS.workflow,
  command: KIND_ICONS.command,
};

type AgentsStatusLineProps = {
  line: StatusLine;
  /** Null for a chat that isn't saved yet, which has no side panel to open. */
  chatId: string | null;
  /** The row's own actions (its session Stop). */
  children?: ReactNode;
};

export function AgentsStatusLine({ line, chatId, children }: AgentsStatusLineProps) {
  const said = [line.text, line.detail].filter(Boolean).join(' — ');
  return (
    <RunStatusRow
      dotClassName={line.tone === 'attention' ? 'bg-status-warning' : 'bg-primary'}
      label={
        <span
          title={[said, line.accent].filter(Boolean).join(' · ')}
          className={cn('block truncate', line.tone === 'attention' && 'text-warning')}
        >
          {line.text}
          {line.detail ? (
            <span className="@max-[40rem]/run-status:hidden"> — {line.detail}</span>
          ) : null}
          {line.accent ? <span className="text-warning"> · {line.accent}</span> : null}
        </span>
      }
    >
      {chatId
        ? line.actions.map((action) => (
            <ViewButton key={action.tab} chatId={chatId} action={action} />
          ))
        : null}
      {children}
    </RunStatusRow>
  );
}

/** "View command" opens that command; "2 agents" opens the Agents tab on its list. Its tooltip
 * names it once a narrow row sheds the label. */
function ViewButton({ chatId, action }: { chatId: string; action: StatusAction }) {
  const openAgent = useSetAtom(openAgentAtom);
  const Icon = GLYPHS[action.noun];
  const where = `the ${AGENT_TAB_LABEL[action.tab]} tab`;
  const name = action.target
    ? `Open this ${action.noun} in ${where}`
    : `Show ${action.label} in ${where}`;
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2 gap-1 text-xs text-muted-foreground hover:text-foreground rounded-md"
          // Opening the tab never takes focus from what the user is typing.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => openAgent({ chatId, tab: action.tab, agent: action.target })}
          aria-label={name}
        >
          <Icon className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          <span>{action.label}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{name}</TooltipContent>
    </Tooltip>
  );
}
