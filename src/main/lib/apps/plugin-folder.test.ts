import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createProject } from '../db/repos/projects';
import { freshDb, type TestDb } from '../db/test-utils/fresh-db';
import { appRunsFrom, appStorage, installedApps, saveApp } from './installed';
import { findFolderApps, readPluginFolder } from './plugin-folder';
import { makeAppFolder, newFolder, STOCKROOM_FILE } from './test-app';

const FILE = 'frink-app.json';
const START = { start: 'bun run start' };
let db: TestDb;

beforeEach(() => {
  db = freshDb();
  appStorage.getDatabase = () => db;
});

const readRun = async (run: { setup?: string | null; start?: string }) =>
  (await readPluginFolder(makeAppFolder({ run })))?.commands;

describe("reading an app folder's file", () => {
  it('gives what the owner is shown, without the icon', async () => {
    const folder = makeAppFolder({ run: { setup: ' bun install ', ...START } });
    expect(await readPluginFolder(folder)).toEqual({
      folder,
      id: 'stockroom',
      name: 'Stockroom',
      description: 'Track what you buy and sell',
      page: '/',
      mcp: { url: '/mcp', auth: 'bearer' },
      commands: { setup: 'bun install', start: 'bun run start' },
    });
  });

  it('takes no setup and an empty one alike, and commands of up to 500 characters', async () => {
    for (const setup of [undefined, null, '', '  ']) {
      expect(await readRun({ setup, ...START })).toEqual({ setup: null, ...START });
    }
    expect(await readRun({ start: 'x'.repeat(500) })).toBeDefined();
    expect(await readRun({ start: 'x'.repeat(501) })).toBeUndefined();
    expect(await readRun({ start: ' ' })).toBeUndefined();
  });

  it.each([
    ['a line break', 'bun run start\necho more'],
    ['a line separator', 'bun run\u2028start'],
    ['an invisible character', 'bun\u200brun'],
    ['a reordering character', 'bun \u202e run'],
    ['a control character', 'bun\u001b[2Krun'],
  ])('refuses a command with %s', async (_what, line) => {
    expect(await readRun({ start: line })).toBeUndefined();
    expect(await readRun({ setup: line, ...START })).toBeUndefined();
  });

  it('refuses a file that has a mistake, is missing or names no start command', async () => {
    const folder = makeAppFolder();
    for (const text of ['{', '[]', JSON.stringify(STOCKROOM_FILE)]) {
      writeFileSync(join(folder, FILE), text);
      expect(await readPluginFolder(folder)).toBeNull();
    }
    renameSync(join(folder, FILE), join(folder, 'other.json'));
    expect(await readPluginFolder(folder)).toBeNull();
    expect(await readPluginFolder(join(folder, 'gone'))).toBeNull();
  });

  interface BotSection {
    sites?: string[];
    why?: string;
    tells?: Record<string, string> | null;
    reads?: string[] | null;
  }
  const readBot = async (bot: BotSection) =>
    (await readPluginFolder(makeAppFolder({ file: { ...STOCKROOM_FILE, bot } })))?.bot;

  it('takes what an app tells in plain words, with or without sites', async () => {
    const why = 'Keep you posted';
    const tells = { bought: ' You bought\na phone ', 'sold-2': 'You sold a phone' };
    expect(await readBot({ sites: [], why, tells })).toEqual({
      sites: [],
      why,
      tells: { bought: 'You bought a phone', 'sold-2': 'You sold a phone' },
    });
    const sites = ['https://shop.example'];
    for (const none of [undefined, null, {}]) {
      expect(await readBot({ sites, why, tells: none })).toEqual({ sites, why });
    }
  });

  it('takes the sites an app reads, once each, without any other wish', async () => {
    const why = 'Show you new listings';
    const reads = ['https://www.example.com/new', 'https://www.example.com', 'http://shop.example'];
    expect(await readBot({ reads, why })).toEqual({
      sites: [],
      why,
      reads: ['https://www.example.com', 'http://shop.example'],
    });
    const sites = ['https://shop.example'];
    for (const none of [undefined, null, []]) {
      expect(await readBot({ sites, why, reads: none })).toEqual({ sites, why });
    }
    const many = Array.from({ length: 6 }, (_, n) => `https://${n}.example.com`);
    for (const wrong of [[], many, ['www.example.com'], ['file:///etc/hosts']]) {
      expect(await readBot({ reads: wrong, why })).toBeUndefined();
    }
    expect(await readBot({ reads })).toBeUndefined();
  });

  it.each([
    ['neither sites nor news', {}],
    ['an id that is none', { 'Bought it': 'You bought a phone' }],
    ['an id that is too long', { ['a'.repeat(33)]: 'You bought a phone' }],
    ['no words', { bought: ' ' }],
    ['more than ten', Object.fromEntries([...'abcdefghijk'].map((id) => [id, 'News']))],
  ])('refuses a bot with %s', async (_what, tells) => {
    expect(await readBot({ sites: [], why: 'x', tells })).toBeUndefined();
  });

  it('refuses a file over 64 KB', async () => {
    const folder = makeAppFolder({ file: { ...STOCKROOM_FILE, extra: 'x'.repeat(64 * 1024) } });
    expect(await readPluginFolder(folder)).toBeNull();
  });

  it('refuses a link, a folder or a pipe in place of the file, without waiting', async () => {
    const target = join(makeAppFolder(), FILE);
    const swaps = [
      (path: string) => symlinkSync(target, path),
      (path: string) => mkdirSync(path),
      (path: string) => execFileSync('mkfifo', [path]),
    ];
    for (const put of swaps) {
      const folder = makeAppFolder();
      renameSync(join(folder, FILE), join(folder, 'moved.json'));
      put(join(folder, FILE));
      expect(await readPluginFolder(folder)).toBeNull();
    }
  });
});

function linkTo(folder: string): string {
  const link = join(newFolder(), 'app');
  symlinkSync(folder, link);
  return link;
}

function saveLocal(id: string, folder: string): void {
  const commands = { setup: null, ...START };
  const app = { id, name: id, description: '', page: '/', icon: null, mcp: null };
  const local = { folder, commands, hasRun: true, setupDue: false };
  saveApp({ ...app, origin: 'http://127.0.0.1:20001', local });
}

it("lists apps in the owner's projects once, without broken, added and virtual ones", async () => {
  const app = makeAppFolder({ file: { ...STOCKROOM_FILE, id: 'notes' } });
  const added = makeAppFolder();
  const broken = makeAppFolder();
  writeFileSync(join(broken, FILE), '{');
  saveLocal('stockroom', added);
  const paths = [app, linkTo(app), added, broken, '/no/such/folder', 'virtual://folders/1'];
  for (const path of paths) await createProject(db, { name: 'P', path });
  expect(await findFolderApps()).toMatchObject([{ folder: app, id: 'notes' }]);
});

describe('an added app', () => {
  it('saved before Frink could run apps still loads', () => {
    saveLocal('stockroom', '/apps/stockroom');
    const [{ local: _local, ...old }] = installedApps();
    // SAFETY: the record as an earlier version wrote it, without `local`.
    saveApp(old as Parameters<typeof saveApp>[0]);
    expect(installedApps()).toEqual([{ ...old, local: null }]);
  });

  it('is found by the folder it runs from, or one above it, but not a sibling', () => {
    const folder = makeAppFolder();
    for (const name of ['inner', 'inn']) mkdirSync(join(folder, name));
    saveLocal('stockroom', join(folder, 'inner'));
    expect(appRunsFrom(folder)).toBe(true);
    expect(appRunsFrom(linkTo(folder))).toBe(true);
    expect(appRunsFrom(join(folder, 'inner'))).toBe(true);
    expect(appRunsFrom(join(folder, 'inn'))).toBe(false);
    expect(appRunsFrom(join(folder, 'gone'))).toBe(false);
  });
});
