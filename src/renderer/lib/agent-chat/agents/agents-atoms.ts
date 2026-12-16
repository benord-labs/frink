/** Chat-level views of main's agent record: one chat's rows, a shared clock for "quiet" and
 * elapsed times, and the small summary the tab badge reads. */

import { atom } from 'jotai';
import { atomFamily, selectAtom } from 'jotai/utils';
import { registerChatScopedCleanup } from '../../atoms/atom-family-factory';
import {
  agentActivityAtomFamily,
  agentChatIndexAtom,
  wakeHeldAtomFamily,
} from '../../stores/active-transport-registry';
import type {
  AgentActivity,
  AgentActivityStep,
} from '../../../../shared/types/wake-hold/agent-activity';
import { type AgentSections, buildAgentSections, type SubChatAgents } from './agent-rows';

/** Times in the list are shown in minutes, so a quarter-minute tick is plenty. */
const TICK_MS = 15_000;

const clockSourceAtom = atom(Date.now());
clockSourceAtom.onMount = (set) => {
  set(Date.now());
  const timer = setInterval(() => set(Date.now()), TICK_MS);
  return () => clearInterval(timer);
};

/** One clock for every row, ticking only while something on screen reads it. */
export const agentClockAtom = atom((get) => get(clockSourceAtom));

/** The chat's sub-chats that have reported agents, with their lists. */
const chatAgentListsAtomFamily = atomFamily((chatId: string) =>
  atom((get) => {
    const lists: SubChatAgents[] = [];
    for (const [subChatId, owner] of get(agentChatIndexAtom)) {
      if (owner !== chatId) continue;
      const agents = get(agentActivityAtomFamily(subChatId));
      if (agents && agents.length > 0) lists.push({ subChatId, agents });
    }
    return lists;
  }),
);

export const chatAgentSectionsAtomFamily = atomFamily((chatId: string) =>
  atom<AgentSections>((get) =>
    buildAgentSections(get(chatAgentListsAtomFamily(chatId)), { now: get(agentClockAtom) }),
  ),
);

/** Whether the chat's main agent is waiting on its background work (vs. working mid-turn). */
export const chatAgentsHeldAtomFamily = atomFamily((chatId: string) =>
  atom((get) =>
    get(chatAgentListsAtomFamily(chatId)).some(
      ({ subChatId }) => get(wakeHeldAtomFamily(subChatId)) !== null,
    ),
  ),
);

export type ChatAgentsSummary = { live: number; needsYou: boolean; maybeStuck: number };

/** The badge's numbers only, so the tab strip doesn't re-render on every tick or step. */
export const chatAgentsSummaryAtomFamily = atomFamily((chatId: string) =>
  selectAtom(
    chatAgentSectionsAtomFamily(chatId),
    (sections): ChatAgentsSummary => ({
      live: sections.liveAgents + sections.liveCommands,
      needsYou: sections.needsYou.length > 0,
      maybeStuck: sections.maybeStuck,
    }),
    (a, b) => a.live === b.live && a.needsYou === b.needsYou && a.maybeStuck === b.maybeStuck,
  ),
);

type ToolCallAgent = {
  running: boolean;
  stopped: boolean;
  step: AgentActivityStep | null;
  id: string;
};

/** The agent a chat card's tool call started, reduced to what the card shows, so the card only
 * re-renders when that changes, not on every published step of every agent. */
export const toolCallAgentAtomFamily = atomFamily(
  ({ subChatId, toolCallId }: { subChatId: string; toolCallId: string }) =>
    selectAtom(
      agentActivityAtomFamily(subChatId),
      (agents): ToolCallAgent | null => {
        const entry = agents?.find((candidate) => candidate.toolCallId === toolCallId);
        if (!entry) return null;
        const running = isLiveStatus(entry.status);
        const step = entry.tool ?? entry.lastStep ?? null;
        return { id: entry.id, running, stopped: entry.status === 'stopped', step };
      },
      sameJson,
    ),
  (a, b) => a.subChatId === b.subChatId && a.toolCallId === b.toolCallId,
);

export type LaunchedTask = { subChatId: string; id: string; running: boolean; title: string };

/** Which chat's record holds the task a tool call launched, for cards that don't know their
 * sub-chat (tool call ids are unique across chats). */
export const launchedTaskAtomFamily = atomFamily((toolCallId: string) =>
  selectAtom(
    atom((get) => {
      for (const subChatId of get(agentChatIndexAtom).keys()) {
        const entry = get(agentActivityAtomFamily(subChatId))?.find(
          (candidate) => candidate.toolCallId === toolCallId,
        );
        if (entry) {
          return {
            subChatId,
            id: entry.id,
            running: isLiveStatus(entry.status),
            title: entry.title,
          };
        }
      }
      return null;
    }),
    (task: LaunchedTask | null) => task,
    sameJson,
  ),
);

export function isLiveStatus(status: AgentActivity['status']): boolean {
  return status === 'running' || status === 'paused' || status === 'queued';
}

/** What a chat card reads is small and plain, so equal content means nothing for it to redraw. */
function sameJson<T>(a: T, b: T): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

registerChatScopedCleanup((chatId) => {
  chatAgentListsAtomFamily.remove(chatId);
  chatAgentSectionsAtomFamily.remove(chatId);
  chatAgentsHeldAtomFamily.remove(chatId);
  chatAgentsSummaryAtomFamily.remove(chatId);
});
