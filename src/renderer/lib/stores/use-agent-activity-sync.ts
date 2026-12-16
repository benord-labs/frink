import * as Sentry from '@sentry/electron/renderer';
import { atom, useStore } from 'jotai';
import { useEffect } from 'react';
import { z } from 'zod';
import type {
  AgentActivity,
  AgentActivityPayload,
} from '../../../shared/types/wake-hold/agent-activity';
import { registerChatScopedCleanup } from '../atoms/atom-family-factory';
import { appStore } from '../jotai-store';
import { trpcClient } from '../trpc';
import { isDesktopApp } from '../utils/platform';
import { agentActivityAtomFamily } from './active-transport-registry';

/** Sub-chat → its chat, for chat-level surfaces (the sidebar) and chat-scoped cleanup. */
export const agentChatIndexAtom = atom<ReadonlyMap<string, string>>(new Map<string, string>());

/** IPC data arrives untyped, so a malformed frame leaves the list untouched. The rows are main's own
 * record, so only the envelope is checked. */
const PayloadSchema = z.object({
  subChatId: z.string(),
  chatId: z.string().nullable(),
  rev: z.number(),
  agents: z.array(z.custom<AgentActivity>()),
});

type Store = ReturnType<typeof useStore>;

/** Applies a list unless one at least as new is already shown, so a boot pull that resolves after a
 * newer push never puts back what the push replaced. */
function applyPayload(
  store: Store,
  revs: Map<string, number>,
  payload: AgentActivityPayload,
): void {
  if ((revs.get(payload.subChatId) ?? -1) >= payload.rev) return;
  revs.set(payload.subChatId, payload.rev);
  store.set(agentActivityAtomFamily(payload.subChatId), payload.agents);
  const index = store.get(agentChatIndexAtom);
  if (!payload.chatId || index.get(payload.subChatId) === payload.chatId) return;
  store.set(agentChatIndexAtom, new Map(index).set(payload.subChatId, payload.chatId));
}

/** Subscribes first, then seeds from main's lists. A failed seed is not retried: the next change
 * pushes that sub-chat's whole list. */
export function syncAgentActivity(
  store: Store,
  listAll: () => Promise<AgentActivityPayload[]> = () =>
    trpcClient.socket.listAgentActivity.query(),
): () => void {
  const revs = new Map<string, number>();
  let disposed = false;
  const unsubscribe = window.desktopApi.on('socket:agent-activity-changed', (data) => {
    const payload = PayloadSchema.safeParse(data);
    if (payload.success) applyPayload(store, revs, payload.data);
  });
  listAll()
    .then((lists) => {
      if (disposed) return;
      for (const list of lists) applyPayload(store, revs, list);
    })
    .catch((error) => {
      Sentry.captureException(error, { tags: { surface: 'agent-activity-rehydrate' } });
    });
  return () => {
    disposed = true;
    unsubscribe();
  };
}

/** Drops a deleted chat's lists, so the family doesn't grow for the life of the window. */
export function forgetChatAgents(store: Store, chatId: string): void {
  const index = store.get(agentChatIndexAtom);
  const owned = [...index].filter(([, owner]) => owner === chatId).map(([subChatId]) => subChatId);
  if (owned.length === 0) return;
  const next = new Map(index);
  for (const subChatId of owned) {
    agentActivityAtomFamily.remove(subChatId);
    next.delete(subChatId);
  }
  store.set(agentChatIndexAtom, next);
}

registerChatScopedCleanup((chatId) => forgetChatAgents(appStore, chatId));

/** Mirrors main's agent record into {@link agentActivityAtomFamily}. Mounted once at the app root:
 * an agent can finish while its chat is off screen. */
export function useAgentActivitySync(): void {
  const store = useStore();
  useEffect(() => {
    if (!isDesktopApp() || !window.desktopApi?.on) return;
    return syncAgentActivity(store);
  }, [store]);
}
