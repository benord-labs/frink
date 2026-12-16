/** "Open ›" on an agent or workflow card in the chat: opens that agent in the chat's Agents tab. */

import { useAtomValue, useSetAtom } from 'jotai';
import { ChevronRight } from 'lucide-react';
import { openAgentAtom } from '../../../lib/atoms/side-panel-dock';
import { agentChatIndexAtom } from '../../../lib/stores/active-transport-registry';

type OpenInAgentsProps = { subChatId: string; agentId: string; label: string };

export function OpenInAgents({ subChatId, agentId, label }: OpenInAgentsProps) {
  const chatId = useAtomValue(agentChatIndexAtom).get(subChatId);
  const openAgent = useSetAtom(openAgentAtom);
  if (!chatId) return null;
  return (
    <button
      type="button"
      onClick={() => openAgent({ chatId, agent: { subChatId, id: agentId } })}
      aria-label={`Open ${label} in the Agents tab`}
      className="flex shrink-0 items-center gap-0.5 rounded-sm px-1 py-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      Open
      <ChevronRight className="size-3" aria-hidden />
    </button>
  );
}
