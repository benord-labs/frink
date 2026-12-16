import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatAgentMessages } from './messages';
import { __resetAgentTranscriptsForTest, parseTranscript, readAgentTranscript } from './transcript';

let root: string;

type Block = Record<
  string,
  string | boolean | Record<string, string | boolean> | { type: string; text: string }[]
>;
const line = (record: {
  type: string;
  uuid?: string;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  message?: { content: Block[] | string };
  attachment?: Block;
}) => JSON.stringify(record);
const assistant = (content: Block[]) =>
  line({ type: 'assistant', uuid: 'u1', message: { content } });
const user = (content: Block[] | string) =>
  line({ type: 'user', uuid: 'u2', message: { content } });

const TRANSCRIPT = [
  user('Find where the token is refreshed.'),
  line({ type: 'attachment', attachment: { type: 'skill_listing' } }),
  assistant([
    { type: 'thinking', thinking: 'hm' },
    { type: 'text', text: 'Looking at refresh.ts first.' },
  ]),
  assistant([
    {
      type: 'tool_use',
      id: 't1',
      name: 'Bash',
      input: { command: 'bun test', description: 'Run the auth tests', run_in_background: false },
    },
  ]),
  user([
    {
      type: 'tool_result',
      tool_use_id: 't1',
      content: [{ type: 'text', text: '3 passed' }],
      is_error: false,
    },
  ]),
  assistant([
    { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'src/auth/lock.ts' } },
  ]),
  user([{ type: 'tool_result', tool_use_id: 't2', content: 'ENOENT', is_error: true }]),
  '{"type":"assistant", broken',
].join('\n');

function writeAgent(dir: string, id: string, content = TRANSCRIPT): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `agent-${id}.jsonl`), content);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'agent-transcript-'));
});

afterEach(() => {
  __resetAgentTranscriptsForTest();
  rmSync(root, { recursive: true, force: true });
});

describe('agent transcripts', () => {
  it('reads an agent’s messages, tool calls and results, skipping everything else', () => {
    expect(parseTranscript(TRANSCRIPT)).toEqual([
      { kind: 'user', id: 'u2', text: 'Find where the token is refreshed.' },
      { kind: 'text', id: 'u1:1', text: 'Looking at refresh.ts first.' },
      {
        kind: 'tool',
        id: 't1',
        name: 'Bash',
        input: { command: 'bun test', description: 'Run the auth tests' },
      },
      { kind: 'tool-result', id: 't1', output: '3 passed', isError: false },
      { kind: 'tool', id: 't2', name: 'Read', input: { file_path: 'src/auth/lock.ts' } },
      { kind: 'tool-result', id: 't2', output: 'ENOENT', isError: true },
    ]);
  });

  it('finds a transcript by agent id alone, in the session folder or a workflow’s', async () => {
    const session = join(root, 'projects', '-repo', 'sess-1', 'subagents');
    writeAgent(session, 'a1');
    writeAgent(join(session, 'workflows', 'wf_123'), 'a2');

    const direct = await readAgentTranscript('sub-chat-0001', 'a1', root);
    const member = await readAgentTranscript('sub-chat-0001', 'a2', root);
    expect(direct.ok && direct.entries).toHaveLength(6);
    expect(member.ok && member.entries).toHaveLength(6);
    await expect(readAgentTranscript('sub-chat-0001', 'missing', root)).resolves.toEqual({
      ok: false,
      reason: 'not-found',
    });
  });

  it('refuses an unsafe id and never follows a symlinked folder out of the chat', async () => {
    await expect(readAgentTranscript('sub-chat-0001', '../a1', root)).resolves.toMatchObject({
      ok: false,
    });
    const outside = mkdtempSync(join(tmpdir(), 'agent-outside-'));
    try {
      writeAgent(join(outside, 'sess', 'subagents'), 'a3');
      mkdirSync(join(root, 'projects', '-repo'), { recursive: true });
      symlinkSync(join(outside, 'sess'), join(root, 'projects', '-repo', 'sess'));
      await expect(readAgentTranscript('sub-chat-0001', 'a3', root)).resolves.toMatchObject({
        ok: false,
      });
      writeAgent(join(outside, 'linked'), 'a6');
      mkdirSync(join(root, 'projects', '-repo', 'sess-2'), { recursive: true });
      symlinkSync(join(outside, 'linked'), join(root, 'projects', '-repo', 'sess-2', 'subagents'));
      await expect(readAgentTranscript('sub-chat-0001', 'a6', root)).resolves.toMatchObject({
        ok: false,
      });
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('hides the CLI’s own injected text, but keeps a meta record’s tool results', () => {
    const injected = line({
      type: 'user',
      uuid: 'm1',
      isMeta: true,
      message: { content: '<system-reminder>Your final report is delivered</system-reminder>' },
    });
    const skill = line({
      type: 'user',
      uuid: 'm2',
      isMeta: true,
      message: {
        content: [
          { type: 'text', text: 'Base directory for this skill: /x' },
          { type: 'tool_result', tool_use_id: 't9', content: 'loaded' },
        ],
      },
    });
    const summary = line({
      type: 'user',
      uuid: 'm3',
      isCompactSummary: true,
      message: { content: 'This session is being continued' },
    });
    expect(parseTranscript([injected, skill, summary].join('\n'))).toEqual([
      { kind: 'tool-result', id: 't9', output: 'loaded', isError: false },
    ]);
  });

  it('says earlier steps are left out when a short file holds too many entries', async () => {
    const step = (n: number) =>
      assistant([{ type: 'tool_use', id: `t${n}`, name: 'Read', input: { file_path: 'a.ts' } }]);
    const many = Array.from({ length: 320 }, (_, n) => step(n)).join('\n');
    writeAgent(join(root, 'projects', '-repo', 'sess-1', 'subagents'), 'a5', many);
    const transcript = await readAgentTranscript('sub-chat-0001', 'a5', root);
    expect(transcript.ok && transcript.entries).toHaveLength(300);
    expect(transcript.ok && transcript.truncatedHead).toBe(true);
  });

  it('reads only the end of a long transcript, from its first whole line', async () => {
    const filler = assistant([{ type: 'text', text: 'x'.repeat(2_000) }]);
    const long = [...Array.from({ length: 400 }, () => filler), TRANSCRIPT].join('\n');
    writeAgent(join(root, 'projects', '-repo', 'sess-1', 'subagents'), 'a4', long);
    const transcript = await readAgentTranscript('sub-chat-0001', 'a4', root);
    expect(transcript.ok && transcript.truncatedHead).toBe(true);
    expect(transcript.ok && transcript.entries.at(-1)).toMatchObject({
      kind: 'tool-result',
      id: 't2',
    });
  });

  it('shows a message Frink handed the agent as a message it was sent, and no other hook context', () => {
    const context = (text: string) =>
      JSON.stringify({
        type: 'attachment',
        uuid: 'h1',
        attachment: { type: 'hook_additional_context', hookEvent: 'PostToolUse', content: [text] },
      });
    expect(
      parseTranscript(
        [context(formatAgentMessages(['Skip the mobile tests'])), context('lint: 3 warnings')].join(
          '\n',
        ),
      ),
    ).toEqual([{ kind: 'user', id: 'h1:0', text: 'Skip the mobile tests' }]);
  });
});
