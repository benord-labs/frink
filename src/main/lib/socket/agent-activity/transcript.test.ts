import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatAgentMessages } from './messages';
import { __resetAgentTranscriptsForTest, readAgentTranscript } from './transcript';
import { createTranscriptState, foldTranscriptLine, transcriptSnapshot } from './transcript-parts';

/** A real workflow agent's transcript, trimmed: request logs, hook attachments, a thought, two
 * commands with plain-text results, a rejected StructuredOutput and the accepted one. */
const WORKFLOW_AGENT = readFileSync(
  new URL('./__fixtures__/workflow-agent.jsonl', import.meta.url),
  'utf8',
);

let root: string;

type Block = Record<
  string,
  string | boolean | string[] | Record<string, string | boolean> | Record<string, string>[]
>;
const line = (record: {
  type: string;
  uuid?: string;
  timestamp?: string;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  message?: { content: Block[] | string };
  attachment?: Block;
}) => JSON.stringify(record);
const assistant = (content: Block[]) =>
  line({ type: 'assistant', uuid: 'u1', message: { content } });
const user = (content: Block[] | string, uuid = 'u2') =>
  line({ type: 'user', uuid, message: { content } });
const bash = (id: string, command: string) =>
  assistant([{ type: 'tool_use', id, name: 'Bash', input: { command } }]);
const result = (id: string, content: string) =>
  user([{ type: 'tool_result', tool_use_id: id, content, is_error: false }], `r-${id}`);

function fold(content: string) {
  const state = createTranscriptState();
  for (const text of content.split('\n')) foldTranscriptLine(state, text);
  return { messages: transcriptSnapshot(state) };
}

function writeAgent(dir: string, id: string, content = WORKFLOW_AGENT): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `agent-${id}.jsonl`), content);
}

const sessionDir = () => join(root, 'projects', '-repo', 'sess-1', 'subagents');

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'agent-transcript-'));
});

afterEach(() => {
  __resetAgentTranscriptsForTest();
  rmSync(root, { recursive: true, force: true });
});

describe('agent transcripts', () => {
  it('reads a workflow agent the way the chat shows its own turn, its answer as the response', () => {
    const { messages } = fold(WORKFLOW_AGENT);
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(messages[0].parts[0].text).toMatch(/^\[Workflow harness/);

    const work = messages[1];
    expect(work.metadata?.durationMs).toBe(
      Date.parse('2026-12-18T12:16:20.189Z') - Date.parse('2026-12-18T12:13:35.227Z'),
    );
    expect(work.parts.map((part) => part.type)).toEqual([
      'step-start',
      'tool-Bash',
      'tool-Thinking',
      'tool-Bash',
      'tool-StructuredOutput',
      'text',
    ]);
    expect(work.parts[1]).toMatchObject({
      state: 'output-available',
      output: { stdout: expect.stringMatching(/^advanceToNextThread\.ts\n/) },
    });
    expect(work.parts[4]).toMatchObject({
      state: 'output-error',
      errorText: expect.stringContaining('must be array'),
    });
    const reply = work.parts.at(-1)?.text ?? '';
    expect(reply).toMatch(/^Ref App treats agents as threads/);
    expect(reply).toContain('\n\n- **layout:** 1. Status line above the composer');
    expect(reply).not.toContain('summary');
  });

  it('shows a message Frink handed the agent between its steps, and none of the CLI’s own text', () => {
    const context = (text: string) =>
      line({
        type: 'attachment',
        uuid: 'h1',
        attachment: { type: 'hook_additional_context', hookEvent: 'PostToolUse', content: [text] },
      });
    const { messages } = fold(
      [
        user('Find where the token is refreshed.', 'brief'),
        line({ type: 'user', isMeta: true, message: { content: '<system-reminder>x' } }),
        line({ type: 'user', isCompactSummary: true, message: { content: 'Continued' } }),
        bash('t1', 'bun test'),
        context(formatAgentMessages(['Skip the mobile tests'])),
        context('lint: 3 warnings'),
        result('t1', '3 passed'),
        assistant([{ type: 'text', text: 'Skipping them.' }]),
      ].join('\n'),
    );
    expect(
      messages.map((message) => [message.role, message.parts.map((part) => part.type)]),
    ).toEqual([
      ['user', ['text']],
      ['assistant', ['step-start', 'tool-Bash']],
      ['user', ['text']],
      ['assistant', ['text']],
    ]);
    expect(messages[1].parts[1]).toMatchObject({ output: { stdout: '3 passed' } });
    expect(messages[2].parts[0].text).toBe('Skip the mobile tests');
  });

  it('reads a handback whose message is the JSON of its report, and skips a broken line', () => {
    const report = JSON.stringify({ kind: 'review', summary: 'Ship it.', findings: ['x'] });
    const { messages } = fold(
      [
        assistant([
          { type: 'tool_use', id: 't1', name: 'SubagentHandback', input: { message: report } },
        ]),
        result('t1', '{"success":true}'),
        '{"type":"assistant", broken',
      ].join('\n'),
    );
    expect(messages[0].parts.at(-1)).toEqual({
      type: 'text',
      text: 'Ship it.\n\n- **kind:** review',
    });
  });

  it('keeps the summary when a handback message is JSON with no text of its own', () => {
    const input = { summary: 'Fixed the bug', message: JSON.stringify({ count: 3 }) };
    const { messages } = fold(
      [
        assistant([{ type: 'tool_use', id: 't1', name: 'StructuredOutput', input }]),
        result('t1', '{"success":true}'),
      ].join('\n'),
    );
    expect(messages[0].parts.at(-1)).toMatchObject({
      type: 'text',
      text: expect.stringMatching(/^Fixed the bug/),
    });
  });

  it('keeps the end of a long output and never an image’s bytes', () => {
    const image = { type: 'image', source: 'base64-bytes' };
    const { messages } = fold(
      [
        bash('t1', 'bun run build'),
        result('t1', `start\n${'x'.repeat(20_000)}\nBuilt in 4s`),
        assistant([{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'a.png' } }]),
        user([{ type: 'tool_result', tool_use_id: 't2', content: [image] }]),
      ].join('\n'),
    );
    const [, run, read] = messages[0].parts;
    const stdout = String(Object(run.output).stdout);
    expect(stdout.length).toBeLessThanOrEqual(8 * 1024 + 1);
    expect(stdout).toMatch(/^…x+\nBuilt in 4s$/);
    expect(JSON.stringify(read)).not.toContain('base64-bytes');
  });

  it('leaves out the earliest steps of a long agent where they were, never a message it was sent', () => {
    const step = (n: number) =>
      assistant([{ type: 'tool_use', id: `t${n}`, name: 'Read', input: { file_path: `${n}.ts` } }]);
    const steps = Array.from({ length: 450 }, (_, n) => step(n));
    steps.splice(10, 0, user('Skip the mobile tests.', 'mid'));
    const { messages } = fold([user('Read every file.', 'brief'), ...steps].join('\n'));
    expect(
      messages.map((message) => [
        message.parts[0]?.text ?? message.parts.length,
        message.metadata?.omittedSteps,
      ]),
    ).toEqual([
      ['Read every file.', undefined],
      [0, 11],
      ['Skip the mobile tests.', undefined],
      [400, 40],
    ]);
    expect(messages[3].parts.at(-1)).toMatchObject({ input: { file_path: '449.ts' } });
  });

  it('times a stretch of work from the message before it, and reads lines in any key order', () => {
    const at = (seconds: number) => new Date(Date.UTC(2026, 11, 18, 12, 0, seconds)).toISOString();
    const { messages } = fold(
      [
        line({ type: 'user', uuid: 'brief', timestamp: at(0), message: { content: 'Run it.' } }),
        line({ type: 'attachment', timestamp: at(30), attachment: { type: 'skill_listing' } }),
        JSON.stringify({ data: { n: 1 }, type: 'progress', timestamp: at(40) }),
        line({ ...JSON.parse(bash('t1', 'bun test')), timestamp: at(50) }),
        line({ ...JSON.parse(result('t1', '3 passed')), timestamp: at(60) }),
        JSON.stringify({
          attachment: { type: 'file' },
          type: 'user',
          message: { content: 'Lint too.' },
        }),
      ].join('\n'),
    );
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
    expect(messages[1].metadata?.durationMs).toBe(60_000);
    expect(messages[2].parts[0].text).toBe('Lint too.');
  });

  it('finds a transcript by agent id alone, in the session folder or a workflow’s', async () => {
    writeAgent(sessionDir(), 'a1');
    writeAgent(join(sessionDir(), 'workflows', 'wf_123'), 'a2');

    const direct = await readAgentTranscript('sub-chat-0001', 'a1', root);
    const member = await readAgentTranscript('sub-chat-0001', 'a2', root);
    expect(direct.ok && direct.messages).toHaveLength(2);
    expect(member.ok && member.messages).toHaveLength(2);
    await expect(readAgentTranscript('sub-chat-0001', 'missing', root)).resolves.toEqual({
      ok: false,
      reason: 'not-found',
    });
  });

  it('reads only whole lines, picks up the rest on the next poll, and answers every poll in full', async () => {
    const cut = WORKFLOW_AGENT.length - 40;
    writeAgent(sessionDir(), 'a1', WORKFLOW_AGENT.slice(0, cut));
    const early = await readAgentTranscript('sub-chat-0001', 'a1', root);
    expect(early.ok && early.messages[1].parts.at(-1)).toMatchObject({
      type: 'tool-StructuredOutput',
      state: 'input-available',
    });

    appendFileSync(join(sessionDir(), 'agent-a1.jsonl'), WORKFLOW_AGENT.slice(cut));
    const done = await readAgentTranscript('sub-chat-0001', 'a1', root);
    const types = (transcript: typeof done) =>
      transcript.ok && transcript.messages.map((message) => message.parts.map((part) => part.type));
    expect(types(done)).toEqual([
      ['text'],
      ['step-start', 'tool-Bash', 'tool-Thinking', 'tool-Bash', 'tool-StructuredOutput', 'text'],
    ]);
    await expect(readAgentTranscript('sub-chat-0001', 'a1', root)).resolves.toEqual(done);
  });

  it('reads a long file a chunk at a time, once for polls that overlap', async () => {
    const big = [
      user('Build it.', 'brief'),
      ...Array.from({ length: 300 }, (_, n) => [
        bash(`t${n}`, `echo ${n}`),
        result(`t${n}`, 'y'.repeat(4_000)),
      ]).flat(),
      bash('long', 'cat build.log'),
      result('long', `${'z'.repeat(1_500_000)}\nend`),
    ].join('\n');
    writeAgent(sessionDir(), 'a1', `${big}\n`);
    const read = () => readAgentTranscript('sub-chat-0001', 'a1', root);
    const [first, second] = await Promise.all([read(), read()]);
    expect(second).toEqual(first);
    expect(first.ok && first.messages).toEqual(fold(big).messages);
  });

  it('reads a rewritten, shorter file again from the start', async () => {
    writeAgent(sessionDir(), 'a1');
    await readAgentTranscript('sub-chat-0001', 'a1', root);
    const shorter = [user('Run the tests.', 'brief'), bash('t1', 'bun test')].join('\n');
    writeAgent(sessionDir(), 'a1', `${shorter}\n`);
    const reread = await readAgentTranscript('sub-chat-0001', 'a1', root);
    expect(reread.ok && reread.messages).toEqual(fold(shorter).messages);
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
});
