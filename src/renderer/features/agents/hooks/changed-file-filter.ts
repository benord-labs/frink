import { z } from 'zod';
import type { MessagePart as StoreMessagePart } from '../stores/message-store';
import { getEditToolDenialState } from '../ui/agent-edit-permission';

type PartialMessagePart = Pick<StoreMessagePart, 'type' | 'state' | 'output' | 'errorText'>;

export function shouldSkipChangedFilePart(part: PartialMessagePart): boolean {
  if (getEditToolDenialState(part as StoreMessagePart).permissionDenied) return true;
  const output = (part.output ?? {}) as Record<string, unknown>;
  if (output.success === false) return true;
  return part.state === 'output-error';
}

/** Plans and other files the agent keeps for itself, which are no change to the person's work. */
export function isAgentOwnFile(path: string): boolean {
  return path.includes('claude-sessions') || path.includes('Application Support');
}

/** The files one edit names: Codex lists a whole patch under `changes`, the others name one file. */
const editInputSchema = z.union([
  z
    .object({ changes: z.array(z.object({ path: z.string().min(1) })) })
    .transform(({ changes }) => changes.map(({ path }) => path)),
  z.object({ file_path: z.string().min(1) }).transform((input) => [input.file_path]),
  z.object({ notebook_path: z.string().min(1) }).transform((input) => [input.notebook_path]),
]);

/** Claude deletes with a command; the other agents say so in a step of its own. */
const FILE_CHANGES = new Set(['tool-Edit', 'tool-Write', 'tool-NotebookEdit', 'tool-Delete']);

/** The files a message's finished edits touched, once per edit. */
export function changedPaths(parts: readonly StoreMessagePart[]): string[] {
  return parts.flatMap((part) => {
    if (!FILE_CHANGES.has(part.type)) return [];
    if (part.output === undefined && part.result === undefined) return [];
    if (shouldSkipChangedFilePart(part)) return [];
    return (editInputSchema.safeParse(part.input).data ?? []).filter(
      (path) => !isAgentOwnFile(path),
    );
  });
}
