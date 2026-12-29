import type { ReactElement } from 'react';
import { subAgentName, subAgentNewsLine } from '../../../../shared/lib/sub-agent-words';
import type { SubAgentWake } from '../../../../shared/types/sub-agents';

/** In place of the message Frink woke this chat with, which the owner never wrote. */
export function SubAgentWakeLine({ wake }: { wake: SubAgentWake }): ReactElement {
  const { agent, title, state } = wake.subAgent;
  return (
    <p className="mb-3 px-2 text-center text-xs wrap-anywhere text-muted-foreground">
      {subAgentNewsLine(subAgentName(agent), state, title)}
    </p>
  );
}
