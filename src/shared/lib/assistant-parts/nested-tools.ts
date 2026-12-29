import { isSubagentTaskPart } from '../../subagent-parts';

/** What nesting reads of a part. */
type NestablePart = { type: string; toolCallId?: string; toolName?: string };

/** `nestedToolIds` has every nested part, whichever parent it is under. */
type NestedTools<Part> = { nestedToolsMap: Map<string, Part[]>; nestedToolIds: Set<string> };

/** Hop limit when walking a subagent chain to its card — deeper than any real dispatch nests. */
const MAX_SUBAGENT_DEPTH = 8;

/**
 * Group a message's parts into subagent parents and their nested children.
 *
 * A subagent's children (`tool-Task`/`tool-Agent`) arrive with a composite
 * `"<parentToolCallId>:<childId>"` toolCallId (built upstream from the SDK's
 * `parent_tool_use_id`). A part counts as nested only when the prefix before the
 * first `:` matches a subagent parent's toolCallId in THIS message — so a regular
 * tool whose id merely contains a colon is never swallowed, and parallel
 * subagents in one message keep their children in separate buckets.
 *
 * Grandchildren attribute to the TOP-level parent, so a sub-subagent's work renders flat under the
 * top card rather than as a true 2-level tree. They reach it two ways: an `a:b:c` id splits to `a`
 * directly, while a sub-Task dispatched mid-turn names only its immediate parent (`b:c`, because
 * upstream cannot resolve `b` to `a:b` without an id map that a wake burst would empty). The
 * last-segment lookup below closes that gap here, where the whole message is in hand.
 */
export function buildNestedToolsMap<Part extends NestablePart>(
  parts: readonly Part[],
): NestedTools<Part> {
  const nestedToolsMap = new Map<string, Part[]>();
  const nestedToolIds = new Set<string>();
  const taskPartIds = new Set(
    parts.filter((p) => isSubagentTaskPart(p) && p.toolCallId).map((p) => p.toolCallId),
  );
  /** A nested subagent's own id (`a:b`) keyed by the raw id its children name it with (`b`). */
  const subTaskByRawId = new Map<string, string>();
  for (const taskId of taskPartIds) {
    if (!taskId?.includes(':')) continue;
    subTaskByRawId.set(taskId.slice(taskId.lastIndexOf(':') + 1), taskId);
  }

  for (const part of parts) {
    if (part.toolCallId?.includes(':')) {
      const parentId = resolveTopLevelTaskId(
        part.toolCallId.split(':')[0],
        taskPartIds,
        subTaskByRawId,
      );
      // Unresolvable stays visible in the timeline: hiding a part whose bucket no card reads would
      // delete it from the UI outright, which is worse than showing it in the wrong place.
      if (parentId) {
        const bucket = nestedToolsMap.get(parentId);
        if (bucket) bucket.push(part);
        else nestedToolsMap.set(parentId, [part]);
        nestedToolIds.add(part.toolCallId);
      }
    }
  }

  return { nestedToolsMap, nestedToolIds };
}

/**
 * Walk a part's parent chain up to the top-level card that actually renders it, or undefined when
 * the chain leads nowhere in this message. Chains are shallow, so the hop count is bounded rather
 * than relying on the ids to be acyclic.
 */
function resolveTopLevelTaskId(
  prefix: string,
  taskPartIds: Set<string | undefined>,
  subTaskByRawId: Map<string, string>,
): string | undefined {
  let current = prefix;
  for (let hop = 0; hop < MAX_SUBAGENT_DEPTH; hop++) {
    if (taskPartIds.has(current) && !current.includes(':')) return current;
    const owningTask = taskPartIds.has(current) ? current : subTaskByRawId.get(current);
    if (!owningTask) return undefined;
    current = owningTask.split(':')[0];
  }
  return undefined;
}
