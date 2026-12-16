/** Reads one agent's steps from the transcript the CLI writes for it under the chat's own config
 * dir: `projects/<cwd>/<session>/subagents/[workflows/<run>/]agent-<id>.jsonl`. */

import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import type {
  AgentTranscript,
  AgentTranscriptEntry,
} from '../../../../shared/types/wake-hold/agent-transcript';
import { claudeSessionConfigDir } from '../../claude/session-plan-paths';
import { z } from 'zod';
import { stepOf, text, toolInput } from './frames';
import { agentMessagesIn } from './messages';

/** The CLI's id alphabet; anything else could step out of the folder it names. */
const SAFE_ID = /^[A-Za-z0-9_-]+$/;
/** Enough for a few hundred steps; a long transcript shows its end. */
const TAIL_BYTES = 512 * 1024;
const MAX_ENTRIES = 300;
const MAX_TEXT = 4_000;
const MAX_OUTPUT = 1_500;

/** Where each agent's transcript was found, so a poll searches once. */
const found = new Map<string, string>();

export async function readAgentTranscript(
  subChatId: string,
  agentId: string,
  configDir = claudeSessionConfigDir(subChatId),
): Promise<AgentTranscript> {
  if (!configDir || !SAFE_ID.test(agentId)) return { ok: false, reason: 'not-found' };
  const key = `${subChatId}:${agentId}`;
  const path = found.get(key) ?? (await locate(configDir, `agent-${agentId}.jsonl`));
  if (!path || !(await isInside(configDir, path))) return { ok: false, reason: 'not-found' };
  found.set(key, path);
  try {
    const { content, truncatedHead } = await readTail(path);
    const entries = parseTranscript(content);
    return {
      ok: true,
      entries: entries.slice(-MAX_ENTRIES),
      truncatedHead: truncatedHead || entries.length > MAX_ENTRIES,
    };
  } catch {
    found.delete(key);
    return { ok: false, reason: 'unreadable' };
  }
}

/** Real directories only: a symlink anywhere on the way could point outside the chat's folder. */
async function dirs(path: string): Promise<string[]> {
  const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory()).map((entry) => join(path, entry.name));
}

/** The file resolves inside the chat's config dir, however its folders are linked. */
async function isInside(configDir: string, path: string): Promise<boolean> {
  const [root, file] = await Promise.all([realpath(configDir), realpath(path)]).catch(() => []);
  return Boolean(root && file?.startsWith(root + sep));
}

async function isFile(path: string): Promise<boolean> {
  const stat = await lstat(path).catch(() => null);
  return Boolean(stat?.isFile());
}

async function locate(configDir: string, file: string): Promise<string | null> {
  for (const project of await dirs(join(configDir, 'projects'))) {
    for (const session of await dirs(project)) {
      const subagents = join(session, 'subagents');
      if (await isFile(join(subagents, file))) return join(subagents, file);
      for (const run of await dirs(join(subagents, 'workflows'))) {
        if (await isFile(join(run, file))) return join(run, file);
      }
    }
  }
  return null;
}

/** The end of the file, from the first whole line inside the window. */
async function readTail(path: string): Promise<{ content: string; truncatedHead: boolean }> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const { size } = await handle.stat();
    const start = Math.max(0, size - TAIL_BYTES);
    const buffer = Buffer.alloc(size - start);
    await handle.read(buffer, 0, buffer.length, start);
    const raw = buffer.toString('utf8');
    if (start === 0) return { content: raw, truncatedHead: false };
    const firstBreak = raw.indexOf('\n');
    return { content: firstBreak === -1 ? '' : raw.slice(firstBreak + 1), truncatedHead: true };
  } finally {
    await handle.close();
  }
}

const optionalText = z.string().optional().catch(undefined);
const ResultPartSchema = z.object({ text: optionalText });

const BlockSchema = z.object({
  type: z.string(),
  text: optionalText,
  id: optionalText,
  name: optionalText,
  input: z.unknown().optional(),
  tool_use_id: optionalText,
  is_error: z.boolean().optional().catch(undefined),
  content: z
    .union([z.string(), z.array(ResultPartSchema.nullable().catch(null))])
    .optional()
    .catch(undefined),
});
type Block = z.infer<typeof BlockSchema>;

/** Context a hook handed the agent; Frink's messages from the user arrive this way. */
const AttachmentSchema = z.object({
  type: z.string(),
  content: z.array(z.string().catch('')).catch([]),
});

const LineSchema = z.object({
  type: z.string(),
  uuid: optionalText,
  attachment: AttachmentSchema.optional().catch(undefined),
  /** The CLI's own injections (reminders, skill bodies) are meta; a relayed message also has an origin. */
  isMeta: z.boolean().optional().catch(undefined),
  isCompactSummary: z.boolean().optional().catch(undefined),
  origin: z.unknown().optional(),
  message: z
    .object({ content: z.union([z.string(), z.array(BlockSchema.nullable().catch(null))]) })
    .optional()
    .catch(undefined),
});

/** The agent's own words, tool calls and results, and the messages it was sent; everything else in
 * the file is skipped. */
export function parseTranscript(content: string): AgentTranscriptEntry[] {
  const entries: AgentTranscriptEntry[] = [];
  for (const line of content.split('\n')) {
    const record = line.trim() ? parseLine(line) : undefined;
    if (!record) continue;
    const id = record.uuid ?? String(entries.length);
    entries.push(...contextEntries(record, id), ...messageEntries(record, id));
  }
  return entries;
}

type Line = z.infer<typeof LineSchema>;

const SPEAKERS: ReadonlySet<string> = new Set(['assistant', 'user']);

/** The user's messages Frink handed the agent through a hook, read back as messages it was sent. */
function contextEntries(record: Line, id: string): AgentTranscriptEntry[] {
  if (record.attachment?.type !== 'hook_additional_context') return [];
  return record.attachment.content
    .flatMap(agentMessagesIn)
    .map((words, index) => ({ kind: 'user', id: `${id}:${index}`, text: words }));
}

/** One message's blocks, minus the text the CLI injects itself (reminders, skill bodies, summaries). */
function messageEntries(record: Line, id: string): AgentTranscriptEntry[] {
  if (!record.message || !SPEAKERS.has(record.type)) return [];
  const injected = isInjected(record);
  const { content: body } = record.message;
  if (!Array.isArray(body)) {
    const words = record.type === 'user' && !injected ? text(body, MAX_TEXT) : undefined;
    return words ? [{ kind: 'user', id, text: words }] : [];
  }
  return body.flatMap((block, index) =>
    block && !(injected && block.type === 'text')
      ? asEntries(entryOf(block, record.type, `${id}:${index}`))
      : [],
  );
}

/** Meta lines are the CLI's own; a relayed message is meta too but carries an origin. */
function isInjected(record: Line): boolean {
  return (
    record.isCompactSummary === true || (record.isMeta === true && record.origin === undefined)
  );
}

function asEntries(entry: AgentTranscriptEntry | null): AgentTranscriptEntry[] {
  return entry ? [entry] : [];
}

function parseLine(line: string): Line | undefined {
  try {
    return LineSchema.safeParse(JSON.parse(line)).data;
  } catch {
    return undefined;
  }
}

function entryOf(block: Block, role: string, fallbackId: string): AgentTranscriptEntry | null {
  if (block.type === 'text') {
    const words = text(block.text, MAX_TEXT);
    if (!words) return null;
    return { kind: role === 'user' ? 'user' : 'text', id: fallbackId, text: words };
  }
  if (block.type === 'tool_use' && block.id && block.name) {
    return { kind: 'tool', id: block.id, ...stepOf(block.name, toolInput(block)) };
  }
  if (block.type === 'tool_result' && block.tool_use_id) {
    return {
      kind: 'tool-result',
      id: block.tool_use_id,
      output: resultText(block.content),
      isError: block.is_error === true,
    };
  }
  return null;
}

function resultText(content: Block['content']): string {
  if (content === undefined) return '';
  if (!Array.isArray(content)) return text(content, MAX_OUTPUT) ?? '';
  const joined = content.map((part) => part?.text ?? '').join('\n');
  return text(joined, MAX_OUTPUT) ?? '';
}

export function __resetAgentTranscriptsForTest(): void {
  found.clear();
}
