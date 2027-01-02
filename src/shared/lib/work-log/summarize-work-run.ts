import { isSubagentTaskPart, NARRATION_PART_TYPES } from '../../subagent-parts';

/** Only the fields the summary reads: how the step ended, and the file a read or an edit touched, or
 * the files of a Codex patch. */
type SummaryPart = {
  type: string;
  toolName?: string;
  state?: string;
  input?: { file_path?: unknown; notebook_path?: unknown; changes?: unknown };
};

type Parts = readonly SummaryPart[];

const MAX_CLAUSES = 2;

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** Files touched, not calls made: three edits to one file read as "Edited 1 file". */
function distinctFiles(parts: Parts): number {
  return new Set(
    parts.flatMap((part, i): unknown[] => {
      const { file_path: file, notebook_path: notebook, changes } = part.input ?? {};
      if (!Array.isArray(changes) || changes.length === 0) return [file ?? notebook ?? i];
      return changes.map((change: { path?: unknown } | null) => change?.path ?? i);
    }),
  ).size;
}

/** A failed edit changed no file, so it is not counted among those that did. */
function editLabel(parts: Parts): string {
  const done = parts.filter(({ state }) => state !== 'output-error');
  if (done.length > 0) return `Edited ${plural(distinctFiles(done), 'file')}`;
  return `Tried to edit ${plural(distinctFiles(parts), 'file')}`;
}

/** Each action's phrase and rank: lower leads, so what changed things outranks what only looked. */
const ACTIONS = {
  command: { rank: 0, label: (parts: Parts) => `Ran ${plural(parts.length, 'command')}` },
  edit: { rank: 0, label: editLabel },
  agent: { rank: 0, label: (parts: Parts) => `Ran ${plural(parts.length, 'agent')}` },
  read: { rank: 1, label: (parts: Parts) => `Read ${plural(distinctFiles(parts), 'file')}` },
  search: {
    rank: 1,
    label: (parts: Parts) =>
      parts.length === 1 ? 'Searched code' : `Searched code ${parts.length} times`,
  },
  'web-search': { rank: 1, label: () => 'Searched the web' },
  'web-fetch': { rank: 1, label: (parts: Parts) => `Fetched ${plural(parts.length, 'page')}` },
  todo: { rank: 2, label: () => 'Updated to-dos' },
  other: { rank: 2, label: (parts: Parts) => `Used ${plural(parts.length, 'tool')}` },
} satisfies Record<string, { rank: number; label: (parts: Parts) => string }>;

type WorkAction = keyof typeof ACTIONS;

const ACTION_BY_TYPE = new Map<string, WorkAction>([
  ['tool-Bash', 'command'],
  ['tool-Edit', 'edit'],
  ['tool-Write', 'edit'],
  ['tool-NotebookEdit', 'edit'],
  ['tool-Read', 'read'],
  ['tool-Grep', 'search'],
  ['tool-Glob', 'search'],
  ['tool-WebSearch', 'web-search'],
  ['tool-WebFetch', 'web-fetch'],
  ['tool-TodoWrite', 'todo'],
  ['tool-TaskCreate', 'todo'],
  ['tool-TaskUpdate', 'todo'],
  ['tool-TaskList', 'todo'],
  ['tool-TaskGet', 'todo'],
]);

function actionOf(part: SummaryPart): WorkAction {
  return isSubagentTaskPart(part) ? 'agent' : (ACTION_BY_TYPE.get(part.type) ?? 'other');
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/** A finished run's line when the agent's own words name nothing: its two weightiest actions, in
 * the order they happened. */
export function summarizeWorkRun(parts: Parts): string {
  // Thinking narrates the work rather than doing it, so it names only a run that did nothing else.
  const work = parts.filter((part) => !NARRATION_PART_TYPES.has(part.type));
  if (work.length === 0) return 'Thought';

  const buckets = new Map<WorkAction, SummaryPart[]>();
  for (const part of work) {
    const action = actionOf(part);
    const bucket = buckets.get(action);
    if (bucket) bucket.push(part);
    else buckets.set(action, [part]);
  }
  const ranked = [...buckets.entries()]
    .map(([action, bucket], order) => ({ action, bucket, order }))
    .sort((a, b) => ACTIONS[a.action].rank - ACTIONS[b.action].rank || a.order - b.order);
  const shown = ranked.slice(0, MAX_CLAUSES).sort((a, b) => a.order - b.order);
  return shown
    .map(({ action, bucket }, i) => {
      const label = ACTIONS[action].label(bucket);
      return i === 0 ? label : lowerFirst(label);
    })
    .join(', ');
}
