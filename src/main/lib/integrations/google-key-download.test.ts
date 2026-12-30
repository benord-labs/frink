import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as sentry from '../sentry/init';
import { watchForGoogleKey } from './google-key-download';

const POLL_MS = 5;
let folder: string;
let stop: AbortController;

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'google-key-'));
  stop = new AbortController();
});
afterEach(async () => {
  stop.abort();
  await rm(folder, { recursive: true, force: true });
});

describe('watchForGoogleKey', () => {
  it('reports a new key once, and leaves older keys, shortcuts and other files alone', async () => {
    const old = path.join(folder, 'client_secret_old.json');
    await writeFile(old, 'old');
    await utimes(old, new Date(0), new Date(0));
    const onKey = vi.fn();
    const watching = watchForGoogleKey(folder, stop.signal, onKey, POLL_MS);

    await writeFile(path.join(folder, 'notes.json'), 'notes');
    await symlink(path.join(folder, 'notes.json'), path.join(folder, 'client_secret_link.json'));
    await writeFile(path.join(folder, 'client_secret_new.json'), '');
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 6));
    expect(onKey).not.toHaveBeenCalled();

    await writeFile(path.join(folder, 'client_secret_new.json'), 'new');
    await vi.waitFor(() => expect(onKey).toHaveBeenCalled());
    await writeFile(path.join(folder, 'client_secret_new (1).json'), 'second');
    await vi.waitFor(() => expect(onKey).toHaveBeenCalledWith('second'));
    expect(onKey.mock.calls).toEqual([['new'], ['second']]);

    stop.abort();
    await expect(watching).resolves.toBeUndefined();
  });

  it('reads a file again when its text changes, as when it was caught half written', async () => {
    const onKey = vi.fn();
    void watchForGoogleKey(folder, stop.signal, onKey, POLL_MS);
    const file = path.join(folder, 'client_secret_new.json');
    await writeFile(file, 'ha');
    await vi.waitFor(() => expect(onKey).toHaveBeenCalledWith('ha'));
    await writeFile(file, 'half');
    await vi.waitFor(() => expect(onKey).toHaveBeenCalledWith('half'));
  });

  it('says once that the folder cannot be read, reports it without the path, and takes a key once it can', async () => {
    const capture = vi.spyOn(sentry, 'captureMainMessage');
    const downloads = path.join(folder, 'Downloads');
    const onKey = vi.fn();
    void watchForGoogleKey(downloads, stop.signal, onKey, POLL_MS);
    await vi.waitFor(() => expect(onKey).toHaveBeenCalledWith(null));
    await mkdir(downloads);
    await writeFile(path.join(downloads, 'client_secret_new.json'), 'new');
    await vi.waitFor(() => expect(onKey).toHaveBeenCalledWith('new'));
    expect(onKey.mock.calls).toEqual([[null], ['new']]);
    expect(capture).toHaveBeenCalledOnce();
    expect(capture.mock.calls[0]?.[0]).toBe('Google key watch could not read Downloads: ENOENT');
  });

  it.runIf(process.platform !== 'win32')('does not report a folder the user refused', async () => {
    const capture = vi.spyOn(sentry, 'captureMainMessage').mockClear();
    const refused = path.join(folder, 'refused');
    await mkdir(refused, { mode: 0o000 });
    const onKey = vi.fn();
    void watchForGoogleKey(refused, stop.signal, onKey, POLL_MS);
    await vi.waitFor(() => expect(onKey).toHaveBeenCalledWith(null));
    expect(capture).not.toHaveBeenCalled();
  });
});
