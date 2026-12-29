export type CollapsiblePart = { type?: string; text?: string; toolCallId?: string };

/** Last text-after-tools index, or -1 while the message has no settled trailing text. */
export function findFinalTextIndex(parts: readonly CollapsiblePart[]): number {
  let lastToolIndex = -1;
  let lastTextIndex = -1;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    // A nested part ("parent:child") shows in its subagent's card only. Counting it would keep the
    // whole turn open while a subagent still works after the answer.
    if (part.toolCallId?.includes(':')) continue;
    if (part.type?.startsWith('tool-')) lastToolIndex = i;
    if (part.type === 'text' && part.text?.trim()) lastTextIndex = i;
  }
  return lastToolIndex !== -1 && lastTextIndex > lastToolIndex ? lastTextIndex : -1;
}
