/**
 * Shared index math for serialized `@[id]` mention tokens (see agents-mentions-editor `buildMentionsInto`).
 */

/** Exclusive end offset in `serialized` for one `RegExpExecArray` mention match. */
export function serializedMentionMatchEndIndex(match: RegExpExecArray): number {
  return (match.index ?? 0) + (match[0]?.length ?? 0);
}
