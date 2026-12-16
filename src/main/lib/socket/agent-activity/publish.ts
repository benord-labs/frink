/** Pushes a sub-chat's agent list to the renderer: at once when something starts, ends or changes
 * state, otherwise at most every half second, since a busy agent streams many frames a second. */

import type { AgentActivityPayload } from '../../../../shared/types/wake-hold/agent-activity';
import { captureMainException } from '../../sentry/init';

const THROTTLE_MS = 500;

type Publisher = (payload: AgentActivityPayload) => void;
type Reader = (subChatId: string) => AgentActivityPayload;

let publisher: Publisher | null = null;
let read: Reader | null = null;
const pending = new Map<string, ReturnType<typeof setTimeout>>();

/** Injected at boot (src/main/lib/socket/index.ts) so the record stays IO-free and testable. */
export function setAgentActivityPublisher(fn: Publisher | null): void {
  publisher = fn;
}

export function setAgentActivityReader(fn: Reader): void {
  read = fn;
}

export function schedulePublish(subChatId: string, urgent: boolean): void {
  if (urgent) {
    flush(subChatId);
    return;
  }
  if (pending.has(subChatId)) return;
  pending.set(
    subChatId,
    setTimeout(() => flush(subChatId), THROTTLE_MS),
  );
}

function flush(subChatId: string): void {
  const timer = pending.get(subChatId);
  if (timer) clearTimeout(timer);
  pending.delete(subChatId);
  if (!publisher || !read) return;
  try {
    publisher(read(subChatId));
  } catch (error) {
    captureMainException(error, { surface: 'agent-activity', stage: 'publish' });
  }
}

export function __resetAgentActivityPublishForTest(): void {
  for (const timer of pending.values()) clearTimeout(timer);
  pending.clear();
  publisher = null;
}
