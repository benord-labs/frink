import { existsSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { runCodexAgent } from '../../agent-runner/codex';
import type { UIMessageChunk } from '../../claude/types';
import { type HelperJob, collectAnswer, runCodexHelper } from './codex-helper';

const mocks = vi.hoisted(() => ({
  run: vi.fn<typeof runCodexAgent>(),
  dispose: vi.fn(async (..._args: unknown[]) => undefined),
  available: true,
}));
vi.mock('../../agent-runner/codex', () => ({ runCodexAgent: mocks.run }));
vi.mock('../../agent-runner/codex/app-server-registry', () => ({
  disposeCodexAppServerSessionAndWait: mocks.dispose,
}));
vi.mock('../../agent-runner/codex/usage', () => ({ codexCatalogForModel: async () => null }));
vi.mock('../../credentials/detect-codex', () => ({
  detectCodexAccount: async () => ({ available: mocks.available }),
}));

async function* stream(...chunks: UIMessageChunk[]): AsyncGenerator<UIMessageChunk, void> {
  yield* chunks;
}
const say = (id: string, delta: string): UIMessageChunk => ({ type: 'text-delta', id, delta });
const draw = (toolCallId: string): UIMessageChunk => ({
  type: 'tool-input-start',
  toolCallId,
  toolName: 'ImageGeneration',
});
const drawn = (toolCallId: string, path: string | null): UIMessageChunk => ({
  type: 'tool-output-available',
  toolCallId,
  output: { path },
});

const job = (over: Partial<HelperJob> = {}): HelperJob => ({
  task: 'Put it on a clean desk.',
  pictures: ['/shop/phone.jpg'],
  texts: [{ name: 'notes.txt', text: 'Crack in the corner.' }],
  signal: new AbortController().signal,
  ...over,
});

beforeEach(() => {
  mocks.available = true;
  mocks.dispose.mockClear();
  mocks.run.mockReset().mockImplementation(() => stream(say('a', 'Done.')));
});

describe('collectAnswer', () => {
  it('takes the last words and every saved picture', async () => {
    const answer = await collectAnswer(
      stream(
        say('a', 'Working on it.'),
        draw('p1'),
        drawn('p1', '/codex/one.png'),
        drawn('other', '/etc/passwd'),
        say('b', 'Here '),
        say('b', 'it is.'),
        say('c', ' '),
      ),
    );
    expect(answer).toEqual({ text: 'Here it is.', pictures: ['/codex/one.png'] });
  });

  it('forgets a failed try once a later one gives the picture', async () => {
    const failed: UIMessageChunk = {
      type: 'tool-output-error',
      toolCallId: 'p1',
      errorText: 'Image generation failed',
    };
    const second = [draw('p2'), drawn('p2', '/codex/two.png')];
    expect(await collectAnswer(stream(draw('p1'), failed, ...second))).toEqual({
      text: '',
      pictures: ['/codex/two.png'],
    });
    expect(await collectAnswer(stream(draw('p1'), ...second, failed))).toMatchObject({
      pictures: ['/codex/two.png'],
      problem: 'Image generation failed',
    });
  });

  it('passes on why there is no picture', async () => {
    const errorText = 'Image generation limit reached, resets 5 Jan, 10:00';
    const answer = await collectAnswer(
      stream(draw('p1'), { type: 'tool-output-error', toolCallId: 'p1', errorText }),
    );
    expect(answer).toEqual({ text: '', pictures: [], problem: errorText });
    expect(await collectAnswer(stream({ type: 'error', errorText: 'Codex is not here' }))).toEqual({
      text: '',
      pictures: [],
      problem: 'Codex is not here',
    });
  });
});

describe('runCodexHelper', () => {
  it('runs a Codex of its own with no tools, says no to every request, then clears up', async () => {
    let folder = '';
    mocks.run.mockImplementation((params) => {
      folder = params.cwd;
      expect(existsSync(folder)).toBe(true);
      return stream(say('a', 'Done.'));
    });
    expect(await runCodexHelper(job())).toEqual({ text: 'Done.', pictures: [] });
    const [params] = mocks.run.mock.calls[0];
    expect(params).toMatchObject({
      helper: { pictures: ['/shop/phone.jpg'] },
      canonicalMcpServers: {},
      sessionKey: expect.stringMatching(/^helper-/),
    });
    expect(params.resumeThreadId).toBeUndefined();
    expect(params.prompt).toContain('Put it on a clean desk.');
    expect(params.prompt).toContain('Crack in the corner.');
    for (const off of [
      '--disable apps',
      '--disable hooks',
      '--disable memories',
      '--disable plugins',
      '--config web_search="disabled"',
      '--config developer_instructions=""',
    ]) {
      expect(params.configArgs?.join(' ')).toContain(off);
    }
    expect(params.prompt).toContain('AGENTS.md');
    expect(
      await params.checkApproval({ toolName: 'Bash', input: { command: 'rm -rf .' } }),
    ).toMatchObject({ allowed: false });
    expect(mocks.dispose).toHaveBeenCalledWith(folder, params.credentialId, params.sessionKey);
    expect(existsSync(folder)).toBe(false);
  });

  it('starts nothing while Codex is not signed in', async () => {
    mocks.available = false;
    expect((await runCodexHelper(job())).problem).toMatch(/not signed in/);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it('stops the run when its signal does', async () => {
    const stop = new AbortController();
    let run: AbortSignal | undefined;
    mocks.run.mockImplementation(async function* ({ abortController }) {
      run = abortController.signal;
      await new Promise((resolve) => run?.addEventListener('abort', resolve));
    });
    const answer = runCodexHelper(job({ signal: stop.signal }));
    await vi.waitFor(() => expect(run).toBeDefined());
    stop.abort();
    expect(await answer).toEqual({ text: '', pictures: [] });
  });

  it('waits for the very process it stopped, whatever lets go of it first', async () => {
    const stop = new AbortController();
    const order: string[] = [];
    let closed = () => {};
    mocks.dispose.mockImplementationOnce(() => {
      order.push('close');
      return new Promise((resolve) => (closed = () => resolve(undefined)));
    });
    let folder = '';
    mocks.run.mockImplementation(async function* ({ cwd, abortController }) {
      folder = cwd;
      await new Promise((resolve) => abortController.signal.addEventListener('abort', resolve));
      order.push('let go');
    });
    const answer = runCodexHelper(job({ signal: stop.signal }));
    await vi.waitFor(() => expect(folder).not.toBe(''));
    stop.abort();
    await vi.waitFor(() => expect(order).toEqual(['close', 'let go']));
    expect(existsSync(folder)).toBe(true);
    closed();
    await answer;
    expect(existsSync(folder)).toBe(false);
  });

  it('starts nothing once it was stopped', async () => {
    expect(await runCodexHelper(job({ signal: AbortSignal.abort() }))).toEqual({
      text: '',
      pictures: [],
    });
    expect(mocks.run).not.toHaveBeenCalled();
  });
});
