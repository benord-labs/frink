import { randomUUID } from 'node:crypto';
import {
  registerActiveExecutionCountReader,
  registerOwnerlessExecutionCountReader,
} from '../../diagnostics/provider-topology';
import { noteTurnEnded, noteTurnRunning } from '../../limit-waits/open-turns';
import { reportWork } from '../../power/work-activity';

/**
 * Live execution records, keyed by sub-chat: the abort controller every stop path reaches for,
 * plus which local window "owns" the run — the window whose execute request started it and whose
 * transport rebuilds the assistant message from stream deltas. Local IPC is delta-only for every
 * window; mutable ownership only suppresses duplicate observer painting while that transport is
 * alive. Main retains a bounded latest-state seed for a replacement renderer.
 *
 * Lives outside executor.ts so the send path (client.ts) can read ownership without a
 * client → executor import cycle. A dev full reload releases ownership without aborting: the
 * reloaded window keeps its webContents.id but loses its transports, so its surviving runs fall
 * back to the observer reducer after a bounded seed.
 */

export type ActiveExecutionRecord = {
  controller: AbortController;
  /** Immutable lifecycle affinity: window close/recovery failure must still find this run. */
  rendererAffinityWebContentsId?: number;
  /** Mutable delivery owner. Cleared when a renderer loses its in-memory transport. */
  localRendererWebContentsId?: number;
  /** Main-minted identity; presentation ids and numeric cursors are intentionally reusable. */
  streamEpoch: string;
  /** When the work began (epoch ms); a run that replaces a live one carries its time on. */
  startedAt: number;
  chatId?: string;
  assistantMessageId?: string;
};

type ExecutionPresentation = { chatId: string; assistantMessageId: string };

const activeExecutions = new Map<string, ActiveExecutionRecord>();
registerActiveExecutionCountReader(() => activeExecutions.size);
// A run nobody owns has no live delta transport: every window, the focused one included, paints it
// through the observer reducer after a bounded seed — coarser by design, and otherwise
// indistinguishable in a bug report from a main-thread stall.
registerOwnerlessExecutionCountReader(
  () =>
    [...activeExecutions.values()].filter(
      (record) => record.localRendererWebContentsId === undefined,
    ).length,
);

export function setActiveExecution(
  subChatId: string,
  controller: AbortController,
  localRendererWebContentsId?: number,
  presentation?: ExecutionPresentation,
): void {
  activeExecutions.set(subChatId, {
    controller,
    rendererAffinityWebContentsId: localRendererWebContentsId,
    localRendererWebContentsId,
    streamEpoch: randomUUID(),
    startedAt: activeExecutions.get(subChatId)?.startedAt ?? Date.now(),
    ...presentation,
  });
  if (presentation) noteTurnRunning(subChatId, presentation.assistantMessageId);
  reportWork('agent-turns', true);
}

/** Swap the provider controller without rotating the run epoch or losing presentation metadata. */
export function replaceActiveExecutionController(
  subChatId: string,
  controller: AbortController,
): void {
  const record = activeExecutions.get(subChatId);
  if (!record) return;
  activeExecutions.set(subChatId, { ...record, controller });
}

export function getActiveExecution(subChatId: string): ActiveExecutionRecord | undefined {
  return activeExecutions.get(subChatId);
}

export function deleteActiveExecution(subChatId: string): void {
  activeExecutions.delete(subChatId);
  noteTurnEnded(subChatId);
  reportWork('agent-turns', activeExecutions.size > 0);
}

export function hasActiveExecutions(): boolean {
  return activeExecutions.size > 0;
}

/** Sub-chats with a live execution for this chat — readable without the DB, unlike the sub-chat list. */
export function listSubChatIdsForChat(chatId: string): string[] {
  return [...activeExecutions]
    .filter(([, record]) => record.chatId === chatId)
    .map(([subChatId]) => subChatId);
}

export function listExecutionsForWebContents(
  webContentsId: number,
): Array<[string, ActiveExecutionRecord]> {
  return [...activeExecutions.entries()].filter(
    ([, record]) => record.rendererAffinityWebContentsId === webContentsId,
  );
}

export function getExecutionOwner(subChatId: string): number | undefined {
  return activeExecutions.get(subChatId)?.localRendererWebContentsId;
}

export function getExecutionStreamEpoch(
  subChatId: string,
  assistantMessageId?: string,
): string | undefined {
  const record = activeExecutions.get(subChatId);
  if (!record) return undefined;
  if (
    assistantMessageId &&
    record.assistantMessageId &&
    record.assistantMessageId !== assistantMessageId
  ) {
    return undefined;
  }
  return record.streamEpoch;
}

export function listActiveExecutionHeaders(): Array<{
  subChatId: string;
  chatId?: string;
  assistantMessageId?: string;
  streamEpoch: string;
  startedAt: number;
}> {
  return [...activeExecutions].map(([subChatId, record]) => ({
    subChatId,
    chatId: record.chatId,
    assistantMessageId: record.assistantMessageId,
    streamEpoch: record.streamEpoch,
    startedAt: record.startedAt,
  }));
}

/** A window navigated away from its document (dev full reload): its transports are gone. */
export function releaseExecutionOwnershipForWebContents(webContentsId: number): void {
  for (const record of activeExecutions.values()) {
    if (record.localRendererWebContentsId === webContentsId) {
      record.localRendererWebContentsId = undefined;
    }
  }
}

/** Test-only: seed an AbortController so abort-path tests can inspect behavior. */
export function _registerExecutionForTests(
  subChatId: string,
  controller: AbortController,
  localRendererWebContentsId?: number,
  presentation?: ExecutionPresentation,
): void {
  setActiveExecution(subChatId, controller, localRendererWebContentsId, presentation);
}

/** Test-only: probe the activeExecutions map. */
export function _hasActiveExecutionForTests(subChatId: string): boolean {
  return activeExecutions.has(subChatId);
}

/** Test-only: read current map size. */
export function _getActiveExecutionCountForTests(): number {
  return activeExecutions.size;
}

/** Test-only: clear any seeded entries between tests. */
export function _clearActiveExecutionsForTests(): void {
  activeExecutions.clear();
  reportWork('agent-turns', false);
}
