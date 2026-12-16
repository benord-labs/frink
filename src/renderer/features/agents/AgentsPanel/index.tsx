/** A chat's Agents tab: every agent, workflow and command its main agent started, in three calm
 * sections, each row saying in plain words what it is doing now. */

import { useAtomValue } from 'jotai';
import { memo, useState } from 'react';
import { type AgentRow as Row, liveSummary } from '../../../lib/agent-chat/agents/agent-rows';
import {
  agentClockAtom,
  chatAgentSectionsAtomFamily,
  chatAgentsHeldAtomFamily,
} from '../../../lib/agent-chat/agents/agents-atoms';
import { AgentRow } from '../AgentRow';

/** Finished rows past this many fold behind "Show N more". */
const FINISHED_SHOWN = 5;

function Section({ title, rows, now }: { title: string; rows: readonly Row[]; now: number }) {
  if (rows.length === 0) return null;
  return (
    <section aria-label={title} className="pb-2">
      <h3 className="px-2 pb-0.5 text-xs font-medium text-muted-foreground">{title}</h3>
      <ul>
        {rows.map((row) => (
          <AgentRow key={`${row.subChatId}:${row.entry.id}`} row={row} now={now} />
        ))}
      </ul>
    </section>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-1 px-6 text-center">
      <p className="text-sm text-foreground">No agents yet</p>
      <p className="max-w-72 text-xs text-muted-foreground">
        When the main agent hands work to other agents, or leaves a command running, they show up
        here.
      </p>
    </div>
  );
}

export const AgentsPanel = memo(function AgentsPanel({ chatId }: { chatId: string }) {
  const sections = useAtomValue(chatAgentSectionsAtomFamily(chatId));
  const held = useAtomValue(chatAgentsHeldAtomFamily(chatId));
  const now = useAtomValue(agentClockAtom);
  const [showAllFinished, setShowAllFinished] = useState(false);
  const live = liveSummary(sections);
  const { needsYou, running, commands, finished } = sections;
  if (needsYou.length + running.length + commands.length + finished.length === 0) {
    return <EmptyState />;
  }
  const shownFinished = showAllFinished ? finished : finished.slice(0, FINISHED_SHOWN);
  const hidden = finished.length - shownFinished.length;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5 py-2">
      {live ? (
        <p className="px-2 pb-2 text-xs text-muted-foreground">
          {held ? `The main agent is waiting on ${live}.` : `${capitalise(live)} still running.`}
        </p>
      ) : null}
      <Section title="Needs you" rows={needsYou} now={now} />
      <Section title="Running" rows={running} now={now} />
      <Section title="Commands" rows={commands} now={now} />
      <Section title="Finished" rows={shownFinished} now={now} />
      {hidden > 0 ? (
        <button
          type="button"
          onClick={() => setShowAllFinished(true)}
          className="mx-2 self-start rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          Show {hidden} more
        </button>
      ) : null}
    </div>
  );
});

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
