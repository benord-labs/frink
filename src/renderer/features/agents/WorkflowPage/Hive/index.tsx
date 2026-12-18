/** A big phase at a glance: one small square per agent, coloured like the phase bar, each opening
 * its agent. */

import type { AgentRow as Row } from '../../../../lib/agent-chat/agents/agent-rows';
import { STATE_LABEL } from '../../../../lib/agent-chat/agents/display-state';
import { agentTitle, elapsedLabel } from '../../../../lib/agent-chat/agents/now-line';
import { cn } from '../../../../lib/utils';
import { memberTone } from '../../PhaseBar';

type HiveProps = { members: readonly Row[]; now: number; onOpen: (row: Row) => void };

export function Hive({ members, now, onOpen }: HiveProps) {
  return (
    <div className="flex flex-wrap gap-0.5 px-2 pt-1 pb-1.5">
      {members.map((member) => {
        const { entry, state } = member;
        const label = [
          agentTitle(entry),
          STATE_LABEL[state].toLowerCase(),
          elapsedLabel(entry, state, now),
        ]
          .filter(Boolean)
          .join(' · ');
        return (
          <button
            key={entry.id}
            type="button"
            title={label}
            aria-label={label}
            onClick={() => onOpen(member)}
            className={cn(
              'size-2 rounded-[2px] transition-[background-color,scale] duration-300 hover:scale-125 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
              memberTone(member),
            )}
          />
        );
      })}
    </div>
  );
}
