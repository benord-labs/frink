/** The status row's line about a chat's agents, workflows and commands: a button per kind opens its
 * tab, or shows a command's chat card, while focus stays in the composer. */

import { Button } from '@benord-labs/frink-primitives';
import { useSetAtom } from 'jotai';
import { Bot, type LucideIcon, ScrollText, Workflow } from 'lucide-react';
import type { ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../components/ui/tooltip';
import { AGENT_TAB_LABEL } from '../../../lib/agent-chat/agents/agent-rows';
import type {
  StatusAction,
  StatusLine,
  StatusNoun,
} from '../../../lib/agent-chat/agents/status-line';
import { revealedCardAtom } from '../../../lib/agent-chat/agents/reveal-card';
import { openAgentAtom } from '../../../lib/atoms/side-panel-dock';
import { cn } from '../../../lib/utils';
import { RunStatusRow } from '../RunStatusRow';
import { useAgentSubChatStore } from '../stores/sub-chat-store';

const GLYPHS: Record<StatusNoun, LucideIcon> = {
  agent: Bot,
  workflow: Workflow,
  command: ScrollText,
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
      label={
        <span
          title={said}
          className={cn('block truncate', line.tone === 'attention' && 'text-warning')}
        >
          {line.text}
          {line.detail ? (
            <span className="@max-[40rem]/run-status:hidden"> — {line.detail}</span>
          ) : null}
        </span>
      }
    >
      {chatId
        ? line.actions.map((action) => (
            <ViewButton key={action.noun} chatId={chatId} action={action} />
          ))
        : null}
      {children}
    </RunStatusRow>
  );
}

function actionName(action: StatusAction): string {
  if ('card' in action) {
    return (action.count ?? 1) > 1
      ? `Show ${action.count} commands in the chat`
      : 'Show this command in the chat';
  }
  const where = `the ${AGENT_TAB_LABEL[action.tab]} tab`;
  return action.target
    ? `Open this ${action.noun} in ${where}`
    : `Show ${action.count} ${action.label} in ${where}`;
}

/** "View agent" opens that agent, "2 agents" the Agents tab's list, "View command" its chat card.
 * A narrow row sheds the words but keeps the count, and the tooltip names it. */
function ViewButton({ chatId, action }: { chatId: string; action: StatusAction }) {
  const openAgent = useSetAtom(openAgentAtom);
  const revealCard = useSetAtom(revealedCardAtom);
  const Icon = GLYPHS[action.noun];
  const name = actionName(action);
  const onClick =
    'card' in action
      ? () => {
          const subChats = useAgentSubChatStore.getState();
          if (subChats.activeSubChatId !== action.subChatId) {
            subChats.setActiveSubChat(action.subChatId);
          }
          revealCard({ toolCallId: action.card, subChatId: action.subChatId, at: Date.now() });
        }
      : () => openAgent({ chatId, tab: action.tab, agent: action.target });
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
          onClick={onClick}
          aria-label={name}
        >
          <Icon className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          {action.count}
          <span>{action.label}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{name}</TooltipContent>
    </Tooltip>
  );
}
