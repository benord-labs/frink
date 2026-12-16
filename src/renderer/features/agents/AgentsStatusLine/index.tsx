/** The status row's one sentence about a chat's agents, workflows and commands, with a way to the
 * Agents tab that leaves focus in the composer. */

import { Button } from '@benord-labs/frink-primitives';
import { useSetAtom } from 'jotai';
import { Bot } from 'lucide-react';
import type { ReactNode } from 'react';
import type { StatusLine } from '../../../lib/agent-chat/agents/status-line';
import { openSidePanelTabAtom } from '../../../lib/atoms/side-panel-dock';
import { RunStatusRow } from '../RunStatusRow';

type AgentsStatusLineProps = {
  line: StatusLine;
  /** Null for a chat that isn't saved yet, which has no side panel to open. */
  chatId: string | null;
  /** The row's own actions (its session Stop). */
  children?: ReactNode;
};

export function AgentsStatusLine({ line, chatId, children }: AgentsStatusLineProps) {
  const openTab = useSetAtom(openSidePanelTabAtom);
  return (
    <RunStatusRow
      dotClassName={line.tone === 'attention' ? 'bg-status-warning' : 'bg-primary'}
      label={
        <span className={line.tone === 'attention' ? 'text-warning' : undefined}>
          {line.text}
          {line.accent ? <span className="text-warning"> · {line.accent}</span> : null}
        </span>
      }
    >
      {chatId ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2 gap-1 text-xs text-muted-foreground hover:text-foreground rounded-md"
          // Opening the tab never takes focus from what the user is typing.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => openTab({ chatId, tab: 'agents' })}
          aria-label="Show agents in the side panel"
        >
          <Bot className="h-3.5 w-3.5" aria-hidden />
          <span>Show agents</span>
        </Button>
      ) : null}
      {children}
    </RunStatusRow>
  );
}
