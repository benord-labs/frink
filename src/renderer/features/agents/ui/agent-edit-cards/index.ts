import { z } from 'zod';
import type { MessagePart } from '../../stores/message-store';

/** The shape the edit card draws, the one Claude's edits arrive in. */
type PatchHunk = { oldStart: number; newStart: number; lines: string[] };

/** A hunk's header and the lines under it: unchanged, added, removed, or empty between those. */
const HUNK = /^@@ -(\d+)\S* \+(\d+)\S* @@.*\n((?:[-+ \\].*(?:\n|$)|\n(?=[-+ \\]))*)/gm;

/** Reads the hunks of a text diff. Anything outside a hunk (file names, notes) is left out. */
function readHunks(diff: string): PatchHunk[] {
  return [...diff.matchAll(HUNK)].map(([, oldStart, newStart, body]) => ({
    oldStart: Number(oldStart),
    newStart: Number(newStart),
    lines: body
      .replace(/\n$/, '')
      .split('\n')
      .filter((line) => !line.startsWith('\\'))
      .map((line) => line || ' '),
  }));
}

function wholeFile(content: string, sign: '+' | '-'): PatchHunk[] {
  if (content === '') return [];
  const lines = content.replace(/\n$/, '').split('\n');
  return [{ oldStart: 1, newStart: 1, lines: lines.map((line) => sign + line) }];
}

const codexChangeSchema = z.object({
  path: z.string().min(1),
  diff: z.string().catch(''),
  kind: z.object({ type: z.string() }).nullish().catch(null),
});
const codexPatchSchema = z.object({ changes: z.array(codexChangeSchema).min(1) });

/** An edit answered with text and no patch of its own. */
const textAnswerSchema = z.object({
  output: z.string(),
  structuredPatch: z.undefined().optional(),
});

/** Codex sends the text of a file it adds or deletes, and a diff for one it changes. */
function codexHunks({ diff, kind }: z.infer<typeof codexChangeSchema>): PatchHunk[] {
  if (kind?.type === 'add') return wholeFile(diff, '+');
  if (kind?.type === 'delete') return wholeFile(diff, '-');
  return readHunks(diff);
}

/**
 * One part per card: Codex puts every file of a patch in one step, and Cursor answers an edit with
 * the diff as text. Both become the one-file edit the card already draws. Other steps pass through.
 */
export function editCardParts(part: MessagePart): MessagePart[] {
  if (part.type !== 'tool-Edit') return [part];
  const patch = codexPatchSchema.safeParse(part.input).data;
  if (patch) {
    return patch.changes.map((change, index) => ({
      ...part,
      toolCallId: part.toolCallId && `${part.toolCallId}:${index}`,
      input: { file_path: change.path, structuredPatch: codexHunks(change) },
    }));
  }

  const structuredPatch = readHunks(textAnswerSchema.safeParse(part.output).data?.output ?? '');
  if (structuredPatch.length === 0) return [part];
  return [{ ...part, input: { ...part.input, structuredPatch } }];
}
