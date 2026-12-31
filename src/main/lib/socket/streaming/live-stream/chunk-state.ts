import { z } from 'zod';
import type { LiveStreamRecord } from './types';

export const MAX_ERROR_CHARS = 4_000;

const TEXT_CLOSE_CHUNK_TYPES = new Set(['text-start', 'text-end', 'start-step']);

const textChunkSchema = z.object({
  type: z.string(),
  toolCallId: z.string().optional().catch(undefined),
  delta: z.string().optional().catch(undefined),
});

/** Whether the reply is in the middle of a text once `chunk` is in. */
export function nextTextOpen<Chunk>(previous: boolean, chunk: Chunk): boolean {
  const { data } = textChunkSchema.safeParse(chunk);
  if (!data) return previous;
  const { type, toolCallId, delta } = data;
  if (type === 'text-delta') return previous || !!delta;
  if (TEXT_CLOSE_CHUNK_TYPES.has(type)) return false;
  // A sub-agent's own tool call, with a `:` in its id, leaves the text above it open.
  const isRootToolInput = type === 'tool-input-available' && toolCallId?.includes(':') === false;
  return isRootToolInput ? false : previous;
}

/** Chunks a provider emits to close a stream — an `error` behind these still ended the turn. */
export const STREAM_CLOSING_CHUNK_TYPES: ReadonlySet<string> = new Set([
  'finish',
  'finish-step',
  'text-end',
]);

const chunkSchema = z.object({
  type: z.string(),
  errorText: z.string().optional(),
  debugInfo: z.object({ resetsAt: z.number().optional() }).optional().catch(undefined),
});

type TurnError = Pick<LiveStreamRecord, 'error' | 'resetsAt'>;

/** The error a turn is ending on: a provider other than Claude reports it as a chunk and then
 * finishes as usual. Any chunk of further work clears it. */
export function nextError<Chunk>({ error, resetsAt }: TurnError, chunk: Chunk): TurnError {
  const { data } = chunkSchema.safeParse(chunk);
  if (data?.type === 'error') {
    const text = data.errorText?.slice(0, MAX_ERROR_CHARS) || undefined;
    return { error: text, resetsAt: data.debugInfo?.resetsAt };
  }
  const isClosing = data && STREAM_CLOSING_CHUNK_TYPES.has(data.type);
  return isClosing ? { error, resetsAt } : { error: undefined, resetsAt: undefined };
}
