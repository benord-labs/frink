/**
 * Queue utilities for managing message queue in agents chat
 * Adapted from canvas chat queue implementation
 */

import { FLOW_DISPATCH_SOURCE } from '../../../../shared/lib/message-markers/person-authored';
import type { ApprovedPlanContext } from '../../../../shared/types/plan';
import type { UploadedImage } from '../hooks/use-agents-file-upload';
import type { BrowserComposerMessage } from '@/lib/chat-artifacts';
import { createTextPreview } from '@/lib/mentions/queued-message-text';

type QueuedImage = {
  id: string;
  url: string;
  mediaType: string;
  filename?: string;
  base64Data?: string;
};

// Text context selected from assistant messages
export type SelectedTextContext = {
  id: string;
  text: string;
  sourceMessageId: string;
  preview: string; // Truncated for display (~50 chars)
  createdAt: Date;
};

type QueuedTextContext = {
  id: string;
  text: string;
  sourceMessageId: string;
};

// Text context selected from diff sidebar
export type DiffTextContext = {
  id: string;
  text: string;
  filePath: string;
  lineNumber?: number;
  lineType?: 'old' | 'new';
  preview: string; // Truncated for display
  createdAt: Date;
};

type QueuedDiffTextContext = {
  id: string;
  text: string;
  filePath: string;
  lineNumber?: number;
  lineType?: 'old' | 'new';
};

// Code selection context from Monaco editor
export type CodeSelectionContext = {
  id: string;
  text: string;
  filePath: string;
  fileName: string;
  language: string;
  startLine: number;
  endLine: number;
  preview: string; // Truncated for display
  createdAt: Date;
};

export function codeSelectionContextPropsEqual(
  a: CodeSelectionContext | null | undefined,
  b: CodeSelectionContext | null | undefined,
): boolean {
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  return (
    a.id === b.id &&
    a.filePath === b.filePath &&
    a.startLine === b.startLine &&
    a.endLine === b.endLine &&
    a.text === b.text
  );
}

// Large paste saved to the session's pasted/ dir; drained as a `pasted:` mention.
type QueuedPastedText = {
  id: string;
  filePath: string;
  filename: string;
  size: number;
  preview: string;
};

type QueuedCodeSelectionContext = {
  id: string;
  text: string;
  filePath: string;
  fileName: string;
  language: string;
  startLine: number;
  endLine: number;
};

export { createTextPreview, FLOW_DISPATCH_SOURCE };

export type AgentQueueItem = {
  id: string;
  message: string; // Serialized value with @[id] tokens for mentions
  images?: QueuedImage[];
  textContexts?: QueuedTextContext[];
  diffTextContexts?: QueuedDiffTextContext[];
  codeSelectionContexts?: QueuedCodeSelectionContext[];
  pastedTexts?: QueuedPastedText[];
  timestamp: Date;
  /** A few quiet words on when it goes out, for one that waits for a time. */
  when?: string;
  status: 'pending' | 'processing';
  source?: typeof FLOW_DISPATCH_SOURCE;
  /** Task id of the machine dispatch that enqueued this prompt — rides metadata → send payload
   * so main binds the turn's mode to the dispatching task (`sub-chat-mode-ownership`). */
  dispatchTaskId?: string;
  /** Internal Work Queue recovery turn. Queue UI must not expose user mutation controls for it. */
  approvedPlanContext?: ApprovedPlanContext;
  /** Queued only because main was finalizing a turn whose stream had closed: it goes out the
   * moment main settles, without the spacing between queued turns. */
  sendOnSettle?: true;
  /** Restored after a reload without an attachment it can still send (an image with no inline
   * data, or a file from before files were saved to disk); held at the head, never sent partially. */
  attachmentsLost?: true;
};

type QueuedSendMetadata = {
  source?: typeof FLOW_DISPATCH_SOURCE;
  dispatchTaskId?: string;
  queuedAs: string;
};
type QueuedSendFields = { metadata: QueuedSendMetadata };

/** The metadata a queued item carries when it is sent. Its id tells main that these are words it heard
 * of when they were typed, and not new ones. */
export function queuedSendMetadata(item: AgentQueueItem): QueuedSendFields {
  const metadata: QueuedSendMetadata = { queuedAs: item.id };
  if (item.source) metadata.source = item.source;
  if (item.dispatchTaskId) metadata.dispatchTaskId = item.dispatchTaskId;
  return { metadata };
}

export function isInternalQueueItem(item: AgentQueueItem | undefined): boolean {
  return item?.approvedPlanContext !== undefined;
}

/** Images to load into the composer when editing a queued turn: a reload-restored image previews
 * from its inline data, and one with neither url nor data is dropped for the user to re-attach. */
export function editableQueuedImages(images: QueuedImage[] | undefined): QueuedImage[] {
  return (images ?? [])
    .filter((img) => img.url || img.base64Data)
    .map((img) =>
      img.url ? img : { ...img, url: `data:${img.mediaType};base64,${img.base64Data}` },
    );
}

export function generateQueueId(): string {
  return `queue_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
}

export function createQueueItem(
  id: string,
  message: string,
  images?: QueuedImage[],
  textContexts?: QueuedTextContext[],
  diffTextContexts?: QueuedDiffTextContext[],
  codeSelectionContexts?: QueuedCodeSelectionContext[],
  pastedTexts?: QueuedPastedText[],
): AgentQueueItem {
  return {
    id,
    message,
    images: images && images.length > 0 ? images : undefined,
    textContexts: textContexts && textContexts.length > 0 ? textContexts : undefined,
    diffTextContexts:
      diffTextContexts && diffTextContexts.length > 0 ? diffTextContexts : undefined,
    codeSelectionContexts:
      codeSelectionContexts && codeSelectionContexts.length > 0 ? codeSelectionContexts : undefined,
    pastedTexts: pastedTexts && pastedTexts.length > 0 ? pastedTexts : undefined,
    timestamp: new Date(),
    status: 'pending',
  };
}

/** A message the browser panel sends, queued as the user's own turn. Pictures travel only as
 * inline data, so the queue and the saved message never hold them twice. */
export function browserMessageQueueItem(message: BrowserComposerMessage): AgentQueueItem {
  return createQueueItem(
    generateQueueId(),
    message.text,
    message.images.map(({ dataUrl, filename }) => ({
      id: generateQueueId(),
      url: '',
      mediaType: 'image/jpeg',
      filename,
      base64Data: dataUrl.slice(dataUrl.indexOf(',') + 1),
    })),
    message.contexts.map(({ text, source }) => ({
      id: generateQueueId(),
      text,
      sourceMessageId: source,
    })),
  );
}

export function removeQueueItem(queue: AgentQueueItem[], itemId: string): AgentQueueItem[] {
  return queue.filter((item) => item.id !== itemId);
}

// Helper to convert UploadedImage to QueuedImage
export function toQueuedImage(img: UploadedImage): QueuedImage {
  return {
    id: img.id,
    url: img.url,
    mediaType: img.mediaType || 'image/png',
    filename: img.filename,
    base64Data: img.base64Data,
  };
}

// Helper to convert SelectedTextContext to QueuedTextContext
export function toQueuedTextContext(ctx: SelectedTextContext): QueuedTextContext {
  return {
    id: ctx.id,
    text: ctx.text,
    sourceMessageId: ctx.sourceMessageId,
  };
}

export function toQueuedDiffTextContext(ctx: DiffTextContext): QueuedDiffTextContext {
  return {
    id: ctx.id,
    text: ctx.text,
    filePath: ctx.filePath,
    lineNumber: ctx.lineNumber,
    lineType: ctx.lineType,
  };
}

export function toQueuedPastedText(pasted: QueuedPastedText): QueuedPastedText {
  return {
    id: pasted.id,
    filePath: pasted.filePath,
    filename: pasted.filename,
    size: pasted.size,
    preview: pasted.preview,
  };
}

// Helper to convert CodeSelectionContext to QueuedCodeSelectionContext
export function toQueuedCodeSelectionContext(
  ctx: CodeSelectionContext,
): QueuedCodeSelectionContext {
  return {
    id: ctx.id,
    text: ctx.text,
    filePath: ctx.filePath,
    fileName: ctx.fileName,
    language: ctx.language,
    startLine: ctx.startLine,
    endLine: ctx.endLine,
  };
}
