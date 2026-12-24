import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DownloadState } from '../../../../shared/types/voice';
import type { LocalFiles } from './files';
import { createInstall, createLocalInstall } from './install';

let dir: string;
let root: string;
let server: http.Server;
let bodies: Map<string, Buffer>;
/** Every request, with the byte it asked to start from. */
let asked: { name: string; from: number }[];
/** Sends this many bytes of the model, then leaves the connection open. */
let stallModelAt: number | null;

const bodyOf = (name: string): Buffer => bodies.get(name) ?? Buffer.alloc(0);

function engineArchive(): Buffer {
  const folder = join(dir, 'engine');
  mkdirSync(join(folder, 'libs'), { recursive: true });
  writeFileSync(join(folder, 'libs', 'engine.lib'), 'library');
  execFileSync('tar', ['-czf', 'engine.tar.gz', '-C', 'engine', '.'], { cwd: dir });
  return readFileSync(join(dir, 'engine.tar.gz'));
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'frink-voice-test-'));
  root = join(dir, 'voice');
  asked = [];
  stallModelAt = null;
  bodies = new Map([
    ['engine.tar.gz', engineArchive()],
    ['model.gguf', Buffer.alloc(200_000, 'model')],
    ['words.bin', Buffer.from('words')],
  ]);
  server = http.createServer((request, response) => {
    const name = basename(request.url ?? '');
    const from = Number(/bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0);
    asked.push({ name, from });
    const body = bodyOf(name).subarray(from);
    response.writeHead(from ? 206 : 200, { 'content-length': body.length });
    if (name === 'model.gguf' && stallModelAt) response.write(body.subarray(0, stallModelAt));
    else response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});

afterEach(() => {
  server.closeAllConnections();
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

function pinned(name: string) {
  // SAFETY: a server listening on a TCP port reports an AddressInfo.
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/${name}`,
    size: bodyOf(name).length,
    sha256: createHash('sha256').update(bodyOf(name)).digest('hex'),
  };
}

const allFiles = (): LocalFiles => ({
  engine: { ...pinned('engine.tar.gz'), library: join('libs', 'engine.lib'), backend: 'cpu' },
  model: pinned('model.gguf'),
  pronunciation: pinned('words.bin'),
});

/** Downloads to the end; resolves with every state the window was told. */
function finish(
  install: Pick<ReturnType<typeof createInstall>, 'download'>,
): Promise<DownloadState[]> {
  const told: DownloadState[] = [];
  return new Promise((resolve) => {
    install.download((state) => {
      told.push(state);
      if (state.kind !== 'downloading') resolve(told);
    });
  });
}

/** Downloads until the model has begun to arrive, then stalls. */
function untilModelStalls(install: ReturnType<typeof createLocalInstall>): Promise<void> {
  stallModelAt = 100_000;
  return new Promise((resolve) => {
    install.download((state) => {
      if (state.kind === 'downloading' && state.received > 50_000) resolve();
    });
  });
}

describe('local voice download', () => {
  it('fetches nothing until asked, then tells its progress and is ready', async () => {
    const files = allFiles();
    const size = files.engine.size + files.model.size + files.pronunciation.size;
    const install = createLocalInstall(root, files);
    expect(install.state()).toEqual({ kind: 'missing', size });
    expect(install.installed()).toBeNull();
    expect(asked).toEqual([]);

    const told = await finish(install);
    const received = told.flatMap((state) => (state.kind === 'downloading' ? state.received : []));
    expect(received).toEqual(received.toSorted((a, b) => a - b));
    expect(received.at(-1)).toBe(size);
    expect(told.at(-1)).toEqual({ kind: 'ready', size });

    const installed = createLocalInstall(root, files).installed();
    expect(readFileSync(installed?.library ?? '', 'utf8')).toBe('library');
    expect(readFileSync(installed?.model ?? '')).toEqual(bodyOf('model.gguf'));
  });

  it('throws away a file that does not match its hash', async () => {
    const files = allFiles();
    bodies.set('model.gguf', Buffer.alloc(200_000, 'other'));
    const install = createLocalInstall(root, files);
    const told = await finish(install);
    expect(told.at(-1)).toMatchObject({
      kind: 'failed',
      reason: 'The download was damaged. Try again.',
    });
    expect(install.installed()).toBeNull();
    expect(existsSync(join(root, 'model.gguf.part'))).toBe(false);
  });

  it('goes on from where a broken connection left off', async () => {
    const install = createLocalInstall(root, allFiles());
    const broken = new Promise<DownloadState>((resolve) => {
      stallModelAt = 100_000;
      install.download((state) => {
        if (state.kind === 'failed') resolve(state);
        else if (state.kind === 'downloading' && state.received > 50_000)
          server.closeAllConnections();
      });
    });
    expect(await broken).toMatchObject({ reason: expect.stringContaining('internet connection') });

    stallModelAt = null;
    asked = [];
    expect((await finish(install)).at(-1)).toMatchObject({ kind: 'ready' });
    expect(asked).toEqual([{ name: 'model.gguf', from: expect.any(Number) }]);
    expect(asked[0].from).toBeGreaterThan(0);
  });

  it('downloads the engine again when only its library has gone', async () => {
    const install = createLocalInstall(root, allFiles());
    await finish(install);
    rmSync(install.installed()?.library ?? '');
    expect(install.state()).toMatchObject({ kind: 'missing' });
    asked = [];
    expect((await finish(install)).at(-1)).toMatchObject({ kind: 'ready' });
    expect(asked).toEqual([{ name: 'engine.tar.gz', from: 0 }]);
  });

  it('leaves nothing behind when cancelled, and can start again', async () => {
    const install = createLocalInstall(root, allFiles());
    await untilModelStalls(install);
    expect(await install.cancel()).toMatchObject({ kind: 'missing' });
    expect(existsSync(root)).toBe(false);
    stallModelAt = null;
    expect((await finish(install)).at(-1)).toMatchObject({ kind: 'ready' });
  });

  it('runs one download, which a second window can follow', async () => {
    const install = createLocalInstall(root, allFiles());
    await untilModelStalls(install);
    const second = finish(install);
    await install.cancel();
    expect((await second).at(-1)).toMatchObject({ kind: 'missing' });
    expect(asked.filter(({ name }) => name === 'model.gguf')).toHaveLength(1);
  });

  it('removes every file', async () => {
    const install = createLocalInstall(root, allFiles());
    await finish(install);
    expect(await install.remove()).toMatchObject({ kind: 'missing' });
    expect(existsSync(root)).toBe(false);
  });

  it('asks for room on the disk before downloading', async () => {
    const files = allFiles();
    const install = createLocalInstall(root, { ...files, model: { ...files.model, size: 1e17 } });
    expect((await finish(install)).at(-1)).toMatchObject({
      kind: 'failed',
      reason: expect.stringContaining('free disk space'),
    });
    expect(asked).toEqual([]);
  });

  it('asks only for the room that is still missing, plus what it was told to spare', async () => {
    const { engine, model } = allFiles();
    const huge = { ...model, size: 1e17 };
    mkdirSync(root);
    writeFileSync(join(root, 'model.gguf'), 'already here');
    const plan = { engine, files: [huge], name: 'Dictation' };
    const install = createInstall(root, { ...plan, spareBytes: 1 });
    expect((await finish(install)).at(-1)).toMatchObject({ kind: 'ready' });
    expect(install.installed()?.at(huge)).toBe(join(root, 'model.gguf'));

    rmSync(root, { recursive: true });
    const full = createInstall(root, { ...plan, files: [model], spareBytes: 1e17 });
    expect((await finish(full)).at(-1)).toMatchObject({
      reason: expect.stringMatching(/^Dictation needs/),
    });
  });

  it('stays unsupported with its reason where the voice cannot run', async () => {
    const install = createLocalInstall(root, { reason: 'No voice here.' });
    const unsupported = { kind: 'unsupported', reason: 'No voice here.' };
    expect(install.state()).toEqual(unsupported);
    expect(install.download(() => {})).toEqual(unsupported);
    expect(await install.remove()).toEqual(unsupported);
    expect(install.installed()).toBeNull();
  });
});
