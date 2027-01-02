import { z } from 'zod';
import type { UIMessageChunk } from '../claude/types';

/** Far past any real tool result; parts beyond these are dropped, never saved unchecked. */
export const MAX_CHECKED_NODES = 100_000;
export const MAX_CHECKED_DEPTH = 100;
export const UNCHECKED_PART = '[Not saved: too large to check for images]';

type Json = z.infer<ReturnType<typeof z.json>>;
type JsonObject = { [key: string]: Json };

const mcpImage = z.object({ type: z.literal('image'), data: z.string() });
const anthropicImage = z.object({
  type: z.literal('image'),
  source: z.object({ data: z.string() }),
});

/** What Claude's Read tool returns for an image file. */
const readImage = z.object({ type: z.literal('image'), file: z.object({ base64: z.string() }) });

/** Objects and arrays visited so far. */
type Walk = { nodes: number };

type ImagePlaceholder = { type: 'image'; omitted: true; mimeType?: Json };

function placeholder(mimeType: Json | undefined): ImagePlaceholder {
  const block: ImagePlaceholder = { type: 'image', omitted: true };
  if (mimeType !== undefined) block.mimeType = mimeType;
  return block;
}

/** The placeholder for an image block: MCP `{type, data, mimeType}`, Anthropic
 * `{type, source: {data}}` or Claude Read `{type, file: {base64, type}}`. */
function omittedImage(block: JsonObject): ImagePlaceholder | null {
  if (block.type !== 'image') return null;
  if (mcpImage.safeParse(block).success) return placeholder(block.mimeType);
  const { source, file } = block;
  if (readImage.safeParse(block).success && isJsonObject(file)) return placeholder(file.type);
  if (!anthropicImage.safeParse(block).success || !isJsonObject(source)) return null;
  return placeholder(source.media_type);
}

// Arrays and JSON objects are the only JSON values that are objects; strings and numbers are not.
function isJsonObject(value: Json | undefined): value is JsonObject {
  return value instanceof Object && !Array.isArray(value);
}

function stripArray(values: Json[], depth: number, walk: Walk): Json[] {
  let next: Json[] | null = null;
  for (let index = 0; index < values.length; index += 1) {
    const stripped = stripValue(values[index], depth + 1, walk);
    if (stripped === values[index]) continue;
    next ??= [...values];
    next[index] = stripped;
  }
  return next ?? values;
}

function stripObject(value: JsonObject, depth: number, walk: Walk): JsonObject {
  let next: JsonObject | null = null;
  for (const [key, child] of Object.entries(value)) {
    const stripped = stripValue(child, depth + 1, walk);
    if (stripped === child) continue;
    next ??= { ...value };
    next[key] = stripped;
  }
  return next ?? value;
}

function stripValue(value: Json, depth: number, walk: Walk): Json {
  if (!(value instanceof Object)) return value;
  walk.nodes += 1;
  if (depth > MAX_CHECKED_DEPTH || walk.nodes > MAX_CHECKED_NODES) return UNCHECKED_PART;
  if (Array.isArray(value)) return stripArray(value, depth, walk);
  return omittedImage(value) ?? stripObject(value, depth, walk);
}

/** Replaces base64 image blocks in a tool result with a small placeholder, so pixels never reach
 * the saved transcript. Returns the same chunk object when there is nothing to strip. */
export function stripInlineImageData(chunk: UIMessageChunk): UIMessageChunk {
  if (chunk.type !== 'tool-output-available') return chunk;
  // SAFETY: tool results are JSON; any other value is only tested with Array.isArray and
  // instanceof, so it passes through unchanged. Read in place to keep the chunk's identity.
  const json = chunk.output as Json;
  const output = stripValue(json, 0, { nodes: 0 });
  return output === json ? chunk : { ...chunk, output };
}
