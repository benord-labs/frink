import {
  CHAT_ARTIFACT_PART_TYPE,
  type ChatArtifact,
  type ChatArtifactPart,
} from '../../../shared/types/chat-artifacts';
import type { UIMessageChunk } from '../claude/types';
import { chatArtifactFiles, chatArtifactsRoot, isSubChatArtifactPath } from './store';
import { stripInlineImageData } from './strip-inline-images';

/** Per execution; past this the oldest queued card is dropped (its files stay named in the tool text). */
const MAX_QUEUED = 32;
/** Bounds queues whose stream ended without a finish chunk or an abort. */
const MAX_OPEN = 64;

/** Queued parts per live execution. An execution with no entry is not live and publishes nothing. */
const queues = new Map<string, ChatArtifactPart[]>();

function openQueue(executionId: string, signal?: AbortSignal): void {
  if (queues.has(executionId)) return;
  queues.set(executionId, []);
  signal?.addEventListener('abort', () => queues.delete(executionId), { once: true });
  if (queues.size > MAX_OPEN) queues.delete(queues.keys().next().value ?? executionId);
}

function takeQueued(executionId: string): ChatArtifactPart[] {
  const queue = queues.get(executionId);
  return queue ? queue.splice(0) : [];
}

/** Ends turn `executionId`, or every turn with no id, however it ended: cards it never showed are
 * discarded and later publishes refused, so their tools report the card as not shown. */
export function endChatArtifacts(executionId?: string): void {
  if (executionId) queues.delete(executionId);
  else queues.clear();
}

/** Queues an artifact for the live turn `executionId`, whose chunk loop emits it as a saved part.
 * False when the turn is not live or a file lies outside the sub-chat's artifact folder. */
export function publishChatArtifact(
  executionId: string,
  subChatId: string,
  artifact: ChatArtifact,
  root = chatArtifactsRoot(),
): boolean {
  const queue = queues.get(executionId);
  if (!queue) return false;
  const files = chatArtifactFiles(artifact);
  if (!files.every((file) => isSubChatArtifactPath(file.path, subChatId, root))) return false;
  queue.push({ type: CHAT_ARTIFACT_PART_TYPE, id: artifact.id, data: artifact });
  if (queue.length > MAX_QUEUED) queue.shift();
  return true;
}

/** Emits queued artifact parts before each chunk and strips inline images. Flushes what is left at
 * the end; an early stop (abort) or a throw discards it. */
export async function* withChatArtifacts(
  stream: AsyncIterable<UIMessageChunk>,
  executionId: string | undefined,
): AsyncGenerator<UIMessageChunk> {
  if (executionId) openQueue(executionId);
  try {
    for await (const chunk of stream) {
      if (executionId) yield* takeQueued(executionId);
      yield stripInlineImageData(chunk);
    }
    if (executionId) yield* takeQueued(executionId);
  } finally {
    if (executionId) queues.delete(executionId);
  }
}

/** The turn fields the synchronous wrapper reads; Claude's turn execution record has them. */
type ArtifactExecution = { executionContextId?: string; abortController: AbortController };

/** The synchronous form for Claude's per-message transform: opens on the first message, flushes
 * ahead of the turn's `finish` and closes after it; abort or endChatArtifacts discards. */
export function* withChatArtifactsSync(
  chunks: Iterable<UIMessageChunk>,
  execution: ArtifactExecution,
): Generator<UIMessageChunk> {
  const { executionContextId: executionId, abortController } = execution;
  if (executionId && !abortController.signal.aborted)
    openQueue(executionId, abortController.signal);
  for (const chunk of chunks) {
    if (executionId) yield* takeQueued(executionId);
    yield stripInlineImageData(chunk);
    if (executionId && chunk.type === 'finish') queues.delete(executionId);
  }
}
