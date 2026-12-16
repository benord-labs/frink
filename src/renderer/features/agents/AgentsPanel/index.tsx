/** A chat's Agents tab: every agent, workflow and command its main agent started, in three calm
 * sections, each row saying in plain words what it is doing now. A row opens that agent. */

import { useAtomValue, useSetAtom } from 'jotai';
import { memo, useState } from 'react';
import {
  findRow,
  liveSummary,
  type AgentRow as Row,
} from '../../../lib/agent-chat/agents/agent-rows';
import {
  agentClockAtom,
  chatAgentSectionsAtomFamily,
  chatAgentsHeldAtomFamily,
} from '../../../lib/agent-chat/agents/agents-atoms';
import { chatPanelsAtomFamily, openAgentAtom } from '../../../lib/atoms/side-panel-dock';
import { AgentRow } from '../AgentRow';
import { AgentView } from '../AgentView';

/** Finished rows past this many fold behind "Show N more". */
const FINISHED_SHOWN = 5;

type SectionProps = {
  title: string;
  rows: readonly Row[];
  now: number;
  onOpen: (row: Row) => void;
};

function Section({ title, rows, now, onOpen }: SectionProps) {
  if (rows.length === 0) return null;
  return (
    <section aria-label={title} className="pb-2">
      <h3 className="px-2 pb-0.5 text-xs font-medium text-muted-foreground">{title}</h3>
      <ul>
        {rows.map((row) => (
          <AgentRow key={`${row.subChatId}:${row.entry.id}`} row={row} now={now} onOpen={onOpen} />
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
  const opened = useAtomValue(chatPanelsAtomFamily(chatId)).agent;
  const openAgent = useSetAtom(openAgentAtom);
  const [showAllFinished, setShowAllFinished] = useState(false);
  const onOpen = (row: Row) =>
    openAgent({ chatId, agent: { subChatId: row.subChatId, id: row.entry.id } });
  const openRow = opened ? findRow(sections, opened) : null;
  if (openRow) {
    const onBack = () => openAgent({ chatId, agent: null });
    // Keyed, so opening another agent from inside one starts fresh and takes focus again.
    const key = `${openRow.subChatId}:${openRow.entry.id}`;
    return <AgentView key={key} row={openRow} now={now} onBack={onBack} onOpen={onOpen} />;
  }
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
      <Section title="Needs you" rows={needsYou} now={now} onOpen={onOpen} />
      <Section title="Running" rows={running} now={now} onOpen={onOpen} />
      <Section title="Commands" rows={commands} now={now} onOpen={onOpen} />
      <Section title="Finished" rows={shownFinished} now={now} onOpen={onOpen} />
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
