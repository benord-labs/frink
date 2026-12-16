/** Which sub-agent is asking for the permission check running now. The check awaits across many
 * modules before a card opens, so the id rides the async context instead of every signature. */

import { AsyncLocalStorage } from 'node:async_hooks';

const asking = new AsyncLocalStorage<string>();

/** Runs a permission check on behalf of `agentId`; the main agent's own checks pass none. */
export function runAsAgent<T>(agentId: string | undefined, check: () => Promise<T>): Promise<T> {
  return agentId ? asking.run(agentId, check) : check();
}

export function askingAgent(): string | undefined {
  return asking.getStore();
}
