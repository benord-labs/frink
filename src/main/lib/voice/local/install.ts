import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, statSync } from 'node:fs';
import { mkdir, readdir, rename, rm, statfs } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { DownloadState } from '../../../../shared/types/voice';
import { plainReason, VoiceError } from '../speech';
import type { Engine, LocalFiles, PinnedFile } from './files';

type InstallPlan = {
  engine: Engine;
  /** Everything else, in the order it downloads. */
  files: PinnedFile[];
  /** What the engine makes in the folder by itself. */
  keep?: string[];
  /** Room needed on top of what is left to download. */
  spareBytes: number;
  /** Starts the sentence that says how much room is needed. */
  name: string;
};

export type InstalledFiles = {
  library: string;
  model: string;
  pronunciation: string;
  /** Where the engine unpacks the pronunciation data on first use. */
  cache: string;
  backend: string;
};

type Watch = (state: DownloadState) => void;
type Download = {
  received: number;
  cancel: AbortController;
  watchers: Set<Watch>;
  done: Promise<void>;
};

const run = promisify(execFile);

const sizeOf = (path: string): number => statSync(path, { throwIfNoEntry: false })?.size ?? 0;

/** Windows' own tar reads zip archives; another tar earlier on the PATH may not. */
const tarCommand = () =>
  process.platform === 'win32'
    ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar';

/** Downloads `file` to `target`, going on from an earlier try, and keeps it only if it verifies. */
async function fetchFile(
  file: PinnedFile,
  target: string,
  signal: AbortSignal,
  onReceived: (bytes: number) => void,
): Promise<void> {
  const part = `${target}.part`;
  const have = sizeOf(part);
  if (have < file.size) {
    const headers = have ? { Range: `bytes=${have}-` } : undefined;
    const response = await fetch(file.url, { signal, headers });
    if (!response.ok || !response.body)
      throw new Error(`${file.url} answered with ${response.status}`);
    const resumed = response.status === 206;
    let received = resumed ? have : 0;
    const counted = async function* (chunks: AsyncIterable<Uint8Array>) {
      for await (const chunk of chunks) {
        received += chunk.length;
        onReceived(received);
        yield chunk;
      }
    };
    const output = createWriteStream(part, { flags: resumed ? 'a' : 'w' });
    await pipeline(response.body, counted, output, { signal });
  }
  const hash = createHash('sha256');
  await pipeline(createReadStream(part), hash, { signal });
  if (hash.digest('hex') !== file.sha256) {
    await rm(part);
    throw new VoiceError('The download was damaged. Try again.');
  }
  await rename(part, target);
}

const STOPPED =
  'The download stopped. Check your internet connection and free disk space, then try again.';

/** An engine and its models in `root`: downloaded only on request, and used only once verified. */
export function createInstall(root: string, plan: InstallPlan | { reason: string }) {
  if ('reason' in plan) {
    const unsupported: DownloadState = { kind: 'unsupported', reason: plan.reason };
    const state = () => unsupported;
    const change = async () => unsupported;
    return { state, download: state, cancel: change, remove: change, installed: () => null };
  }

  const { engine, files, keep = [], spareBytes, name } = plan;
  const downloads = [engine, ...files];
  const total = (these: PinnedFile[]) => these.reduce((sum, file) => sum + file.size, 0);
  const size = total(downloads);
  const at = (file: PinnedFile) => join(root, basename(file.url));
  const engineFolder = join(root, `engine-${engine.sha256.slice(0, 12)}`);
  const library = join(engineFolder, engine.library);
  const isInstalled = (file: PinnedFile) => existsSync(file === engine ? library : at(file));
  /** Windows keeps a file busy for a moment after the process using it ends. */
  const clear = () => rm(root, { recursive: true, force: true, maxRetries: 10 });
  const isReady = () => downloads.every(isInstalled);

  let active: Download | null = null;
  let failure: string | null = null;

  function state(): DownloadState {
    if (active) return { kind: 'downloading', received: active.received, size };
    if (isReady()) return { kind: 'ready', size };
    return failure ? { kind: 'failed', reason: failure, size } : { kind: 'missing', size };
  }

  async function unpackEngine(signal: AbortSignal): Promise<void> {
    const staging = `${engineFolder}.part`;
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging);
    await run(tarCommand(), ['-xf', at(engine), '-C', staging], { signal, windowsHide: true });
    // What is left of an engine that lost its library would block the rename.
    await rm(engineFolder, { recursive: true, force: true });
    await rename(staging, engineFolder);
    await rm(at(engine));
  }

  async function install(signal: AbortSignal, onReceived: (bytes: number) => void): Promise<void> {
    await mkdir(root, { recursive: true });
    const disk = await statfs(root);
    const room = total(downloads.filter((file) => !isInstalled(file))) + spareBytes;
    if (disk.bavail * disk.bsize < room)
      throw new VoiceError(
        `${name} needs ${Math.ceil(room / 1e6)} MB of free disk space. Make room, then try again.`,
      );
    let before = 0;
    for (const file of downloads) {
      const start = before;
      if (!isInstalled(file)) {
        await fetchFile(file, at(file), signal, (bytes) => onReceived(start + bytes));
        if (file === engine) await unpackEngine(signal);
      }
      before += file.size;
      onReceived(before);
    }
    const kept = new Set([
      basename(engineFolder),
      ...files.map((file) => basename(at(file))),
      ...keep,
    ]);
    for (const entry of await readdir(root))
      if (!kept.has(entry)) await rm(join(root, entry), { recursive: true });
  }

  /** Starts the download, or follows the one already running. */
  function download(watch: Watch = () => {}): DownloadState {
    if (active) active.watchers.add(watch);
    if (active || isReady()) return state();
    failure = null;
    const started: Download = {
      received: 0,
      cancel: new AbortController(),
      watchers: new Set([watch]),
      done: Promise.resolve(),
    };
    const { signal } = started.cancel;
    active = started;
    const tell = () => {
      for (const each of started.watchers) each(state());
    };
    const onReceived = (bytes: number) => {
      const percent = (value: number) => Math.floor((value * 100) / size);
      const moved = percent(bytes) !== percent(started.received);
      started.received = bytes;
      if (moved) tell();
    };
    started.done = install(signal, onReceived)
      .catch((cause: unknown) => {
        if (!signal.aborted) failure = plainReason(cause, STOPPED);
      })
      .then(async () => {
        if (signal.aborted) await clear();
        active = null;
        tell();
      });
    return state();
  }

  async function cancel(): Promise<DownloadState> {
    active?.cancel.abort();
    await active?.done;
    return state();
  }

  async function remove(): Promise<DownloadState> {
    await cancel();
    await clear();
    failure = null;
    return state();
  }

  const installed = () => (isReady() ? { library, backend: engine.backend, at } : null);
  return { state, download, cancel, remove, installed };
}

/** The local voice's files. */
export function createLocalInstall(root: string, files: LocalFiles | { reason: string }) {
  if ('reason' in files) return { ...createInstall(root, files), installed: () => null };
  const { engine, model, pronunciation } = files;
  const install = createInstall(root, {
    engine,
    files: [pronunciation, model],
    keep: ['cache'],
    // The whole download again: the engine arrives packed, and unpacks its data on first use.
    spareBytes: engine.size + model.size + pronunciation.size,
    name: 'The voice',
  });
  const installed = (): InstalledFiles | null => {
    const found = install.installed();
    return (
      found && {
        library: found.library,
        model: found.at(model),
        pronunciation: found.at(pronunciation),
        cache: join(root, 'cache'),
        backend: found.backend,
      }
    );
  };
  return { ...install, installed };
}
