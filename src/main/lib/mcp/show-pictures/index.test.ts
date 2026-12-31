import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserToolContext } from '../browser-tools/runtime';
import { type ShowPicturesDeps, showPictures } from './index';

const electron = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({
  app: { getPath: () => electron.userData, isPackaged: false },
  nativeImage: {
    createFromBuffer: (bytes: Buffer) => ({
      getSize: () =>
        bytes.includes('broken') ? { width: 0, height: 0 } : { width: 640, height: 480 },
    }),
  },
}));

/** Not on Windows, nor on every Linux image. */
const canMakePipes = !spawnSync('mkfifo', ['--version']).error;
const JPEG = Buffer.from('\xff\xd8\xff photo', 'latin1');
const PNG = Buffer.from('\x89PNG\r\n\x1a\n drawing', 'latin1');

let root: string;
let project: string;
let ctx: BrowserToolContext;
const publish = vi.fn<ShowPicturesDeps['publish']>();
const checkFileRead = vi.fn<ShowPicturesDeps['checkFileRead']>();
const toJpeg = vi.fn<ShowPicturesDeps['toJpeg']>();

let appFolders: string[];

const show = (paths: string[], caption?: string) =>
  showPictures({ paths, ...(caption && { caption }) }, ctx, {
    artifactsDir: (id) => path.join(root, 'chat-artifacts', id),
    attachedDir: async (id) => path.join(root, 'attached', id),
    checkFileRead,
    appFolders: () => appFolders,
    toJpeg,
    publish,
  });

async function file(name: string, data: string | Buffer, folder = project): Promise<string> {
  const full = path.join(folder, name);
  await writeFile(full, data);
  return full;
}

/** What went in the chat, in order. */
const shown = () => publish.mock.calls.map(([, , artifact]) => artifact);
async function shownBytes(): Promise<Buffer> {
  const [artifact] = shown();
  if (artifact?.kind !== 'picture') throw new Error('No picture was shown');
  return readFile(artifact.view.path);
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'show-pictures-')));
  project = path.join(root, 'stockroom');
  await mkdir(project);
  electron.userData = root;
  appFolders = [];
  ctx = {
    executionId: 'e1',
    chatId: 'c1',
    subChatId: 'subchat000001',
    projectPath: project,
    mode: 'agent',
  };
  publish.mockReset().mockReturnValue(true);
  checkFileRead.mockReset().mockResolvedValue(null);
  toJpeg.mockReset().mockResolvedValue(JPEG);
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe('show_pictures', () => {
  it('shows a photo an added app keeps, in a chat without a project', async () => {
    electron.userData = path.join(root, 'documents');
    ctx = { ...ctx, projectPath: os.homedir() };
    const photo = await file('phone.jpg', JPEG);
    expect(await show([photo])).toMatchObject({ isError: true });
    appFolders = [project];
    expect((await show([photo])).isError).toBeFalsy();
    expect(shown()).toHaveLength(1);
    await mkdir(path.join(project, '.keys'));
    const hidden = await file('.keys/phone.jpg', JPEG);
    expect(await show([hidden])).toMatchObject({ isError: true });
  });

  it('puts a copy of the photo in the chat, so it still shows once the file is gone', async () => {
    const photo = await file('blue-phone.JPG', JPEG);
    const result = await show([photo], 'Your original');
    await rm(photo);

    expect(result).toMatchObject({ isError: false });
    expect(shown()).toMatchObject([
      { kind: 'picture', caption: 'Your original', view: { mime: 'image/jpeg', width: 640 } },
    ]);
    expect(await shownBytes()).toEqual(JPEG);
    expect(toJpeg).not.toHaveBeenCalled();
  });

  it('shows several in the order asked for', async () => {
    await show([await file('b.png', PNG), await file('a.jpg', JPEG)]);
    const types = shown().map((each) => each.kind === 'picture' && each.view.mime);
    expect(types).toEqual(['image/png', 'image/jpeg']);
  });

  it.each([
    ['an iPhone photo', 'IMG_1.HEIC', Buffer.from('ftypheic')],
    ['a GIF', 'a.gif', Buffer.from('GIF89a')],
    ['one too big to read back', 'big.jpg', Buffer.concat([JPEG, Buffer.alloc(7_000_001)])],
  ])('shows %s as a JPEG copy', async (_what, name, bytes) => {
    expect((await show([await file(name, bytes)])).isError).toBe(false);
    // By size, as comparing millions of bytes one by one is slow.
    expect(toJpeg.mock.calls[0]?.[0]).toHaveLength(bytes.length);
    expect(await shownBytes()).toEqual(JPEG);
  });

  it('goes by what is in the file, not its name', async () => {
    const result = await show([await file('notes.jpg', 'just words')]);
    expect(result).toMatchObject({ isError: true });
    expect(result.content[0]?.text).toContain('notes.jpg is not a picture');
    expect(publish).not.toHaveBeenCalled();
  });

  it('shows the good ones and says which it could not', async () => {
    const broken = await file('broken.png', Buffer.concat([PNG, Buffer.from('broken')]));
    const result = await show([await file('a.jpg', JPEG), broken]);
    expect(result.isError).toBe(false);
    expect(result.content[0]?.text).toMatch(/now sees the picture\.\nbroken\.png is not a picture/);
  });

  it('shows nothing from outside the chat’s folders, or that a rule keeps from the agent', async () => {
    const elsewhere = await file('private.jpg', JPEG, root);
    expect((await show([elsewhere])).content[0]?.text).toContain('cannot show it');

    checkFileRead.mockResolvedValue('A rule blocks this file.');
    const blocked = await show([await file('a.jpg', JPEG)]);
    expect(blocked.content[0]?.text).toBe('A rule blocks this file.');
    expect(publish).not.toHaveBeenCalled();
  });

  it.skipIf(!canMakePipes)('does not wait for a pipe', async () => {
    const pipe = path.join(project, 'pipe.png');
    execFileSync('mkfifo', [pipe]);
    expect((await show([pipe])).content[0]?.text).toContain('pipe.png is not a file');
  });

  it('shows nothing from a folder that was swapped after the check', async () => {
    const folder = path.join(project, 'photos');
    const outside = path.join(root, 'outside');
    await mkdir(folder);
    await mkdir(outside);
    await file('a.jpg', Buffer.concat([JPEG, Buffer.from('private')]), outside);
    const photo = await file('a.jpg', JPEG, folder);
    checkFileRead.mockImplementation(async () => {
      await rename(folder, path.join(project, 'moved'));
      await symlink(outside, folder);
      return null;
    });
    expect((await show([photo])).content[0]?.text).toContain('changed while it was being checked');
    expect(publish).not.toHaveBeenCalled();
  });

  it('says so when the turn is already over', async () => {
    publish.mockReturnValue(false);
    expect(await show([await file('a.jpg', JPEG)])).toMatchObject({ isError: true });
  });
});
