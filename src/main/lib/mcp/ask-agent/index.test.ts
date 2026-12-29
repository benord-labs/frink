import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkUpload } from '../browser-tools/act-tools';
import type { BrowserToolContext } from '../browser-tools/runtime';
import type { McpToolResult } from '../tool-result';
import type { HelperAnswer, HelperJob } from './codex-helper';
import { type AskAgentDeps, askAgent } from './index';

const electron = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => {
  const image = {
    getSize: () => ({ width: 640, height: 480 }),
    resize: () => image,
    toJPEG: () => Buffer.from('small copy'),
  };
  return {
    app: { getPath: () => electron.userData, isPackaged: false },
    nativeImage: { createFromBuffer: () => image },
  };
});
const run = vi.hoisted(() => vi.fn<(job: HelperJob) => Promise<HelperAnswer>>());
vi.mock('./codex-helper', () => ({ runCodexHelper: run }));

let root: string;
let project: string;
let ctx: BrowserToolContext;
const publish = vi.fn<AskAgentDeps['publish']>();
const checkFileRead = vi.fn<AskAgentDeps['checkFileRead']>();

const deps = (over: Partial<AskAgentDeps> = {}): AskAgentDeps => ({
  filesMs: 60_000,
  limitMs: 60_000,
  artifactsDir: (id) => path.join(root, 'chat-artifacts', id),
  attachedDir: async (id) => path.join(root, 'attached', id),
  checkFileRead,
  publish,
  ...over,
});
const ask = (args: Record<string, unknown> = {}, over: Partial<AskAgentDeps> = {}) =>
  askAgent({ agent: 'codex', task: 'Put it on a clean desk.', ...args }, ctx, deps(over));
/** Settles once `signal` stops, also when it already has. */
const stopped = (signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) resolve();
    signal?.addEventListener('abort', () => resolve());
  });
const words = (result: McpToolResult) => result.content[0]?.text ?? '';
const payload = (result: McpToolResult) => JSON.parse(words(result));

async function file(name: string, data: string | Buffer = 'data'): Promise<string> {
  const full = path.join(project, name);
  await writeFile(full, data);
  return full;
}

/** A picture where Codex leaves its own, outside every folder the chat may use. */
async function codexPicture(name = 'made.png'): Promise<string> {
  const full = path.join(root, 'codex-home', name);
  await writeFile(full, `pixels of ${name}`);
  return full;
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'ask-agent-')));
  project = path.join(root, 'stockroom');
  await mkdir(project);
  await mkdir(path.join(root, 'codex-home'));
  electron.userData = root;
  ctx = {
    executionId: 'e1',
    chatId: 'c1',
    subChatId: 'subchat000001',
    projectPath: project,
    mode: 'agent',
    runtime: 'claude',
  };
  run.mockReset().mockResolvedValue({ text: 'Done.', pictures: [] });
  publish.mockReset().mockReturnValue(true);
  checkFileRead.mockReset().mockResolvedValue(null);
});
afterEach(() => rm(root, { recursive: true, force: true }));

// A 1x1 PNG, for the computer's own converter to turn into an iPhone photo.
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('ask_agent', () => {
  it.runIf(process.platform === 'darwin')('hands over an iPhone photo as a JPEG copy', async () => {
    const photo = path.join(project, 'IMG_0001.HEIC');
    const png = await file('photo.png', Buffer.from(PNG, 'base64'));
    execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', png, '--out', photo]);
    const before = await readFile(photo);
    const seen: Array<{ picture: string; start: string }> = [];
    run.mockImplementation(async ({ pictures: [picture] }) => {
      seen.push({ picture, start: (await readFile(picture)).toString('hex', 0, 3) });
      return { text: 'Done.', pictures: [] };
    });
    expect((await ask({ files: [photo] })).isError).toBe(false);
    expect(seen).toEqual([{ picture: expect.stringMatching(/1\.jpg$/), start: 'ffd8ff' }]);
    await expect(readFile(seen[0].picture)).rejects.toThrow('ENOENT');
    expect(await readFile(photo)).toEqual(before);
  });

  it('hands over the task and files, and returns pictures the same chat can upload', async () => {
    const photo = await file('phone.jpg');
    const notes = await file('notes.txt', 'Crack in the top left corner.');
    const made = await codexPicture();
    let sent = '';
    run.mockImplementation(async ({ pictures: [picture] }) => {
      sent = await readFile(picture, 'utf8');
      return { text: 'The phone is on a desk.', pictures: [made] };
    });
    const result = await ask({ files: [photo, notes] });

    expect(run.mock.calls[0][0]).toMatchObject({
      task: 'Put it on a clean desk.',
      pictures: [expect.stringMatching(/1\.jpg$/)],
      texts: [{ name: 'notes.txt', text: 'Crack in the top left corner.' }],
    });
    expect(sent).toBe('data');
    expect(result.isError).toBe(false);
    const { answer, pictures } = payload(result);
    expect(answer).toBe('The phone is on a desk.');
    expect(pictures).toHaveLength(1);
    expect(await readFile(pictures[0], 'utf8')).toBe('pixels of made.png');
    expect(result.content[1]).toMatchObject({ type: 'image', mimeType: 'image/jpeg' });
    expect(publish).toHaveBeenCalledWith(
      'e1',
      'subchat000001',
      expect.objectContaining({
        kind: 'picture',
        madeBy: 'Codex',
        view: expect.objectContaining({ path: pictures[0], width: 640, height: 480 }),
      }),
    );
    expect(await checkUpload(ctx, deps(), pictures)).toEqual({ paths: pictures });
    expect(await checkUpload(ctx, deps(), [made])).toHaveProperty('refused');
    expect(await readFile(photo, 'utf8')).toBe('data');
  });

  it('never writes over an earlier picture', async () => {
    const made = await codexPicture();
    run.mockResolvedValue({ text: 'Done.', pictures: [made] });
    const [first] = payload(await ask()).pictures;
    const [second] = payload(await ask()).pictures;
    expect(first).not.toBe(second);
  });

  it.each([
    ['a missing file', () => path.join(project, 'gone.png'), /There is no file at/],
    ['a relative path', () => 'phone.jpg', /full path/],
    ['a folder', () => project, /is not a file/],
    [
      'a file outside the project',
      () => codexPicture(),
      /outside this chat's project folder.*helper.*put a copy in the project folder/,
    ],
    ['a picture it cannot open', () => file('phone.heic', Buffer.from([0xff, 0xfe])), /PNG, JPEG/],
  ])('refuses %s before it starts a helper', async (_what, make, reason) => {
    const result = await ask({ files: [await make()] });
    expect(result.isError).toBe(true);
    expect(words(result)).toMatch(reason);
    expect(run).not.toHaveBeenCalled();
  });

  it('sends nothing the chat may not read', async () => {
    checkFileRead.mockResolvedValue('User denied permission');
    const result = await ask({ files: [await file('phone.jpg')] });
    expect(words(result)).toBe('User denied permission');
    expect(run).not.toHaveBeenCalled();
  });

  it('sends nothing that was put in the place of a file it may send', async () => {
    const photo = await file('phone.jpg');
    const other = await codexPicture('private.jpg');
    checkFileRead.mockImplementation(async () => {
      await rm(photo);
      await symlink(other, photo);
      return null;
    });
    expect((await ask({ files: [photo] })).isError).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });

  it('starts no helper when the files are allowed too late', async () => {
    checkFileRead.mockImplementation(async (asked) => {
      await stopped(asked.abortSignal);
      return null;
    });
    const result = await ask({ files: [await file('phone.jpg')] }, { filesMs: 5 });
    expect(result.isError).toBe(true);
    expect(words(result)).toMatch(/not allowed within 4 minutes, so Codex was not asked/);
    expect(run).not.toHaveBeenCalled();
  });

  it('starts no helper in Plan mode, on its own provider, or outside a turn', async () => {
    ctx.mode = 'plan';
    expect(words(await ask())).toMatch(/Plan mode/);
    ctx = { ...ctx, mode: 'agent', runtime: 'codex' };
    expect(words(await ask())).toMatch(/already runs on Codex/);
    expect(words(await askAgent({ agent: 'codex', task: 'x' }, null, deps()))).toMatch(/live chat/);
    expect(words(await ask({ agent: 'someone' }))).toMatch(/Invalid arguments/);
    expect(run).not.toHaveBeenCalled();
  });

  it('runs three at once for a chat, and frees a place when one ends', async () => {
    const finish: Array<() => void> = [];
    run.mockImplementation(
      () => new Promise((resolve) => finish.push(() => resolve({ text: 'ok', pictures: [] }))),
    );
    const working = [ask(), ask(), ask()];
    await vi.waitFor(() => expect(finish).toHaveLength(3));
    expect(words(await ask())).toMatch(/3 helpers are already working/);
    for (const done of finish) done();
    await Promise.all(working);
    run.mockResolvedValue({ text: 'ok', pictures: [] });
    expect((await ask()).isError).toBe(false);
  });

  it('stops the helper with the chat', async () => {
    const stop = new AbortController();
    ctx.abortSignal = stop.signal;
    run.mockImplementation(({ signal }) =>
      stopped(signal).then(() => ({ text: '', pictures: [] })),
    );
    const asked = ask();
    await vi.waitFor(() => expect(run).toHaveBeenCalled());
    stop.abort();
    expect(words(await asked)).toBe('Codex was stopped.');
  });

  it('gives up at the time limit, and keeps a picture made by then', async () => {
    const made = await codexPicture();
    const until = (pictures: string[]) => {
      run.mockImplementation(({ signal }) => stopped(signal).then(() => ({ text: '', pictures })));
    };
    until([]);
    expect(await ask({}, { limitMs: 5 })).toMatchObject({
      isError: true,
      content: [{ text: 'Codex did not finish in 5 minutes, so it was stopped.' }],
    });
    until([made]);
    const late = await ask({}, { limitMs: 5 });
    expect(payload(late)).toMatchObject({ note: expect.stringMatching(/did not finish/) });
    expect(payload(late).pictures).toHaveLength(1);
  });

  it('says plainly what went wrong', async () => {
    const limit = 'Image generation limit reached, resets 5 Jan, 10:00';
    run.mockResolvedValue({ text: 'I could not make it.', pictures: [], problem: limit });
    const failed = await ask();
    expect(failed.isError).toBe(true);
    expect(words(failed)).toBe(`${limit}\n\nI could not make it.`);

    run.mockResolvedValue({ text: '', pictures: [] });
    expect(words(await ask())).toBe('Codex ended without an answer or a picture.');

    run.mockResolvedValue({ text: 'It looks fine.', pictures: [] });
    expect(payload(await ask())).toEqual({
      answer: 'It looks fine.',
      pictures: [],
      note: 'Codex made no picture.',
    });

    run.mockRejectedValue(new Error('no space left'));
    expect(words(await ask())).toBe('The helper could not finish that: no space left');
  });

  it('tells the agent when the user did not get the card', async () => {
    publish.mockReturnValue(false);
    run.mockResolvedValue({ text: 'Done.', pictures: [await codexPicture()] });
    expect(payload(await ask()).note).toMatch(/did not get this as a card/);
  });
});
