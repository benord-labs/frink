import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { join } from 'node:path';
import log from 'electron-log';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import type { AppCommands, AppRunState } from '../../../../shared/types/apps';
import { keyOf, readProcessTable } from '../../agent-runner/process-settlement';
import { stub } from '../../browser/test-stub';
import type { BrowserPage, BrowserRegistry, BrowserSession } from '../../browser/types';
import { getPreference, setPreference } from '../../db/repos/composer-settings';
import { createProject } from '../../db/repos/projects';
import { freshDb, type TestDb } from '../../db/test-utils/fresh-db';
import { getGlobalMcpServers, getMcpCredentials, setGlobalMcpServer } from '../../mcp';
import { toggleGlobalMcpEnabled } from '../../mcp/config';
import { resolveFrinkMcpServers } from '../../mcp/runtime/resolve-frink-servers';
import * as sentry from '../../sentry/init';
import { appsRouter } from '../../trpc/routers/apps';
import { appHost } from '../host';
import { appStorage, findApp } from '../installed';
import {
  makeAppFolder,
  nodeCommand,
  STOCKROOM_FILE,
  SERVER,
  startTestApp,
  type TestApp,
  writeAppFile,
} from '../test-app';
import { readToolFile, resetToolFiles, writeToolFile } from '../test-tool-files';
import { resetAppRunnerForTests, startInstalledApps, stopAllApps, stopApp } from '.';
import { TIMING } from './attempt';
import { noteRunning } from './leftovers';
import { choosePort, originAt, portOf } from './port';

const SERVER_NAME = 'app_stockroom';
/** Real processes on a busy machine. */
const WAIT = { timeout: 15_000, interval: 20 };
const LONG_AGO = 'Thu Jan  1 00:00:00 1970';
const caller = appsRouter.createCaller({ getWindow: () => null });

const host = {
  retireRetainedSessions: vi.fn<typeof appHost.retireRetainedSessions>(),
  disposeChatBrowser: vi.fn<typeof appHost.disposeChatBrowser>(),
  ensureLoginShellEnv: vi.fn<typeof appHost.ensureLoginShellEnv>(),
  refreshLoginShellEnv: vi.fn<typeof appHost.refreshLoginShellEnv>(),
  pickFolder: vi.fn<typeof appHost.pickFolder>(),
};
const session = stub<BrowserSession>({
  pages: [],
  openPage: async () => stub<BrowserPage>({}),
});
const registry = stub<BrowserRegistry>({ ensureSession: async () => session });
Object.assign(appHost, host, { getBrowserRegistry: () => registry });

let db: TestDb;
let capture: MockInstance<typeof sentry.captureMainMessage>;
const strangers: Server[] = [];
const byAddress: TestApp[] = [];
const spawned: ChildProcess[] = [];

const read = (folder: string, name: string): string =>
  existsSync(join(folder, name)) ? readFileSync(join(folder, name), 'utf8') : '';
const pidOf = (folder: string, name = 'pid'): number => Number(read(folder, name));
const setupsIn = (folder: string): number => read(folder, 'setups').length;
const forgetPid = (folder: string) => writeFileSync(join(folder, 'pid'), '');

function isAlive(pid: number): boolean {
  if (!(pid > 1)) throw new Error('No process was started');
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

/** Ends the app's process the way a crash would. */
function crash(folder: string): void {
  const pid = pidOf(folder);
  if (!isAlive(pid)) throw new Error('The app is not running');
  process.kill(pid, 'SIGKILL');
}

const gone = (pid: number) => vi.waitFor(() => expect(isAlive(pid)).toBe(false), WAIT);
/** Already stopped: macOS still answers for an ended process for a moment. */
const ended = (pid: number) => vi.waitFor(() => expect(isAlive(pid)).toBe(false), 2_000);
const hasPid = (folder: string, name?: string) =>
  vi.waitFor(() => expect(pidOf(folder, name)).toBeGreaterThan(1), WAIT);

async function currentState(): Promise<AppRunState | undefined> {
  return (await caller.list())[0]?.local?.state;
}

async function reaches(phase: AppRunState['phase']): Promise<AppRunState | undefined> {
  let state: AppRunState | undefined;
  await vi.waitFor(async () => {
    state = await currentState();
    expect(state).toMatchObject({ phase });
  }, WAIT);
  return state;
}

async function stopsWith(message: string | RegExp): Promise<void> {
  expect(await reaches('stopped')).toMatchObject({ message: expect.stringMatching(message) });
}

function commandsOf(folder: string): AppCommands {
  const { setup = null, start } = JSON.parse(read(folder, 'frink-app.json')).run;
  return { setup, start };
}
const add = (folder: string) => caller.addFolder({ folder, commands: commandsOf(folder) });

async function addRunning(options?: Parameters<typeof makeAppFolder>[0]): Promise<string> {
  const folder = makeAppFolder(options);
  await add(folder);
  await reaches('running');
  return folder;
}

const originNow = (): string => findApp('stockroom')?.origin ?? '';
const portNow = (): number => portOf(originNow());
const tokenNow = async (): Promise<string> =>
  (await getMcpCredentials(SERVER_NAME))?.headers?.Authorization.replace('Bearer ', '') ?? '';

/** Another program on the port. It counts what it is sent. */
async function strangerOn(port: number): Promise<{ bytes: number }> {
  const got = { bytes: 0 };
  const server = createServer((socket) => {
    socket.on('data', (data) => (got.bytes += data.length));
    socket.on('error', () => undefined);
  });
  strangers.push(server);
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  return got;
}

const strangersLeave = () =>
  Promise.all(strangers.splice(0).map((server) => new Promise((done) => server.close(done))));

const writes = (file: string, text: string) =>
  `const fs = await import('node:fs'); fs.appendFileSync('${file}', ${text});\n`;
const COUNT_SETUP = writes('setups', "'1'");
const HANG = `${writes('pid', 'String(process.pid)')} setInterval(() => {}, 1000);`;
const HANGING_SETUP = {
  run: { setup: nodeCommand('hang.mjs') },
  files: { 'hang.mjs': HANG },
};
const HANGING_START = { files: { 'server.mjs': HANG } };
const WITH_SETUP = {
  run: { setup: nodeCommand('setup.mjs') },
  files: { 'setup.mjs': COUNT_SETUP },
};

beforeEach(() => {
  db = freshDb();
  appStorage.getDatabase = () => db;
  resetToolFiles();
  for (const fake of Object.values(host)) fake.mockReset();
  capture = vi.spyOn(sentry, 'captureMainMessage');
  Object.assign(TIMING, { readyTries: 200, readyPollMs: 50, portWaitMs: 300 });
});

afterEach(async () => {
  await stopAllApps();
  resetAppRunnerForTests();
  await strangersLeave();
  await Promise.all(byAddress.splice(0).map((app) => app.close()));
  for (const child of spawned.splice(0)) child.kill('SIGKILL');
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('adding an app from its folder', { timeout: 60_000 }, () => {
  it('sets it up, starts it and connects its tools', async () => {
    const folder = makeAppFolder(WITH_SETUP);
    const added = await add(folder);
    expect(added.local).toEqual({ folder, state: { phase: 'setting_up' } });
    await reaches('running');
    expect(setupsIn(folder)).toBe(1);
    const [item] = await caller.list();
    expect(item).toMatchObject({ tools: 'on', icon: expect.stringMatching(/^data:image\/png/) });
    const { servers } = await resolveFrinkMcpServers({ projectPath: '/project' });
    expect(servers?.[SERVER_NAME]).toMatchObject({
      url: `${originNow()}/mcp`,
      headers: { Authorization: `Bearer ${await tokenNow()}` },
    });
    await expect(caller.open({ id: 'stockroom' })).resolves.toBeUndefined();
  });

  it('gives it a port and a token, setup neither, and nothing of Frink to either', async () => {
    for (const key of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'AGENTS_PANE_ID', 'PORT']) {
      vi.stubEnv(key, 'planted');
    }
    const files = { 'setup.mjs': writes('setup-env.json', 'JSON.stringify(process.env)') };
    const folder = await addRunning({ ...WITH_SETUP, files });
    const setupEnv = JSON.parse(read(folder, 'setup-env.json'));
    const startEnv = JSON.parse(read(folder, 'start-env.json'));
    expect(startEnv).toMatchObject({ PORT: String(portNow()), FRINK_APP_TOKEN: await tokenNow() });
    expect(startEnv.FRINK_APP_TOKEN).toHaveLength(43);
    expect(setupEnv.PATH).toBeTruthy();
    expect(setupEnv).not.toHaveProperty('PORT');
    expect(setupEnv).not.toHaveProperty('FRINK_APP_TOKEN');
    expect([...Object.values(setupEnv), ...Object.values(startEnv)]).not.toContain('planted');
  });

  it('refuses commands other than those shown, a bad folder and an app it already has', async () => {
    const folder = makeAppFolder();
    const commands = { setup: null, start: 'something else' };
    await expect(caller.addFolder({ folder, commands })).rejects.toThrow(
      'What this app asks for just changed. Check it again.',
    );
    await expect(caller.addFolder({ folder: '/no/such', commands })).rejects.toThrow(
      "Frink can't run the app in that folder. Its frink-app.json is missing or has a mistake in it.",
    );
    expect(await caller.list()).toEqual([]);
    await add(folder);
    await expect(add(makeAppFolder())).rejects.toThrow(
      'You already have Stockroom. Remove it first, then add it again.',
    );
  });

  it('keeps one app per id whichever way it is added', async () => {
    await addRunning();
    const elsewhere = await startTestApp();
    byAddress.push(elsewhere);
    for (const address of [elsewhere.origin, originNow()]) {
      await expect(caller.add({ address })).rejects.toThrow('You already have Stockroom.');
    }
    await caller.remove({ id: 'stockroom' });
    await caller.add({ address: elsewhere.origin });
    await expect(add(makeAppFolder())).rejects.toThrow('You already have Stockroom.');
    expect(await caller.list()).toMatchObject([{ origin: elsewhere.origin, local: null }]);
  });

  it('shows the app in a folder the user picks, and adds nothing yet', async () => {
    const folder = makeAppFolder();
    host.pickFolder.mockResolvedValueOnce(folder);
    expect(await caller.chooseFolder()).toEqual({
      folder,
      id: 'stockroom',
      name: 'Stockroom',
      description: 'Track what you buy and sell',
      commands: commandsOf(folder),
    });
    host.pickFolder.mockResolvedValueOnce(null);
    expect(await caller.chooseFolder()).toBeNull();
    host.pickFolder.mockResolvedValueOnce('/no/such');
    await expect(caller.chooseFolder()).rejects.toThrow("Frink can't run the app in that folder.");
    expect(await caller.list()).toEqual([]);
  });

  it('is refused on Windows, where nothing is found, picked or started', async () => {
    const folder = await addRunning();
    await stopAllApps();
    resetAppRunnerForTests();
    forgetPid(folder);
    const platform = process.platform;
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    try {
      const refusal = "Frink can't run apps on Windows yet.";
      await expect(add(makeAppFolder())).rejects.toThrow(refusal);
      await expect(caller.chooseFolder()).rejects.toThrow(refusal);
      expect(host.pickFolder).not.toHaveBeenCalled();
      await createProject(db, { name: 'P', path: makeAppFolder() });
      expect(await caller.found()).toEqual([]);
      startInstalledApps();
      await stopAllApps();
      expect(read(folder, 'pid')).toBe('');
    } finally {
      Object.defineProperty(process, 'platform', { value: platform, configurable: true });
    }
    expect(await caller.found()).toHaveLength(1);
  });
});

describe('an app that does not start', { timeout: 60_000 }, () => {
  it('says when setup fails, and runs setup again on Try again', async () => {
    const files = { 'setup.mjs': "console.log('no network'); process.exitCode = 3;" };
    const folder = makeAppFolder({ ...WITH_SETUP, files });
    await add(folder);
    await stopsWith("Stockroom couldn't finish setting up.");
    expect(await caller.output({ id: 'stockroom' })).toBe('no network');
    expect(read(folder, 'pid')).toBe('');
    await expect(caller.open({ id: 'stockroom' })).rejects.toThrow("Stockroom isn't running.");
    writeFileSync(join(folder, 'setup.mjs'), COUNT_SETUP);
    await caller.start({ id: 'stockroom' });
    await reaches('running');
    expect(setupsIn(folder)).toBe(1);
  });

  it('names a missing program and looks for it again on Try again', async () => {
    const message =
      "Stockroom needs frink-no-such-program, but it isn't on this computer. Install it, then try again.";
    await add(makeAppFolder({ run: { start: 'frink-no-such-program serve' } }));
    await stopsWith(message);
    expect(host.refreshLoginShellEnv).not.toHaveBeenCalled();
    await caller.start({ id: 'stockroom' });
    await stopsWith(message);
    expect(host.refreshLoginShellEnv).toHaveBeenCalledOnce();
  });

  it('runs setup again after a start that failed, but not on Restart', async () => {
    const folder = await addRunning(WITH_SETUP);
    const first = pidOf(folder);
    await caller.start({ id: 'stockroom' });
    await gone(first);
    await reaches('running');
    expect(setupsIn(folder)).toBe(1);
    writeFileSync(join(folder, 'server.mjs'), 'process.exitCode = 1;');
    await caller.start({ id: 'stockroom' });
    await stopsWith('Stockroom stopped before it was ready.');
    expect(setupsIn(folder)).toBe(1);
    writeFileSync(join(folder, 'server.mjs'), SERVER);
    await caller.start({ id: 'stockroom' });
    await reaches('running');
    expect(setupsIn(folder)).toBe(2);
  });

  it('is stopped when other devices could reach it', async () => {
    const files = { 'server.mjs': SERVER.replace("host: '127.0.0.1'", "host: '0.0.0.0'") };
    const folder = makeAppFolder({ files });
    await add(folder);
    await stopsWith(/^Stockroom was open to other devices on your network/);
    await gone(pidOf(folder));
  });

  it.each([
    [
      'never listens',
      HANG,
      /^Stockroom didn't answer in time at 127\.0\.0\.1:\d+, the address Frink gave it\.$/,
    ],
    [
      'answers with something else',
      SERVER.replace("JSON.parse(readFileSync('frink-app.json', 'utf8'))", '{}'),
      "Stockroom started, but it didn't answer the way Frink expects.",
    ],
  ])('gives up on one that %s, and leaves nothing running', async (_what, server, message) => {
    TIMING.readyTries = 30;
    const folder = makeAppFolder({ files: { 'server.mjs': server } });
    await add(folder);
    await stopsWith(message);
    await gone(pidOf(folder));
  });

  it('ends what a start command left in the background when it finished', async () => {
    const files = {
      'start.mjs': `
        const { spawn } = await import('node:child_process');
        spawn(process.execPath, ['hang.mjs'], { stdio: 'ignore' }).unref();
        setTimeout(() => {}, 500);
      `,
      'hang.mjs': HANG,
    };
    const folder = makeAppFolder({ run: { start: nodeCommand('start.mjs') }, files });
    await add(folder);
    await stopsWith('Stockroom stopped before it was ready.');
    await gone(pidOf(folder));
  });

  it('says when the credential store cannot be read, and starts nothing', async () => {
    const folder = await addRunning();
    await stopApp('stockroom');
    forgetPid(folder);
    writeToolFile('credentials.json', 'damaged');
    await caller.start({ id: 'stockroom' });
    await stopsWith(/^Frink couldn't read its saved passwords, so Stockroom can't start\./);
    expect(read(folder, 'pid')).toBe('');
  });

  it('says when its folder, its file or the app in it is not the one that was added', async () => {
    const folder = await addRunning();
    const tryAgain = async (message: RegExp) => {
      await caller.start({ id: 'stockroom' });
      await stopsWith(message);
    };
    writeAppFile(folder, { file: { ...STOCKROOM_FILE, id: 'notes' } });
    await tryAgain(/^There's a different app in Stockroom's folder now\./);
    writeFileSync(join(folder, 'frink-app.json'), '{');
    await tryAgain(/^Stockroom's frink-app\.json is missing or has a mistake/);
    renameSync(folder, `${folder}-moved`);
    await tryAgain(/^Stockroom's folder isn't at .* anymore\./);
  });
});

describe('cancelling', { timeout: 60_000 }, () => {
  it.each([
    ['setup', HANGING_SETUP],
    ['start', HANGING_START],
  ])('stops the %s and everything it runs', async (_what, options) => {
    const folder = makeAppFolder(options);
    await add(folder);
    await hasPid(folder);
    await caller.cancel({ id: 'stockroom' });
    await stopsWith('You stopped Stockroom before it was ready.');
    await gone(pidOf(folder));
    expect(findApp('stockroom')?.local?.hasRun).toBe(false);
  });

  it('does nothing to an app that is running', async () => {
    const folder = await addRunning();
    await caller.cancel({ id: 'stockroom' });
    expect(await currentState()).toEqual({ phase: 'running' });
    expect(isAlive(pidOf(folder))).toBe(true);
  });
});

describe('an app that stops by itself', { timeout: 90_000 }, () => {
  it('is started again at the same address, three times, then left alone', async () => {
    const folder = await addRunning();
    const before = [originNow(), await tokenNow()];
    for (let restart = 1; restart <= 3; restart++) {
      const pid = pidOf(folder);
      host.disposeChatBrowser.mockClear();
      crash(folder);
      await vi.waitFor(() => expect(pidOf(folder)).not.toBe(pid), WAIT);
      expect(host.disposeChatBrowser).toHaveBeenCalledWith('app:stockroom');
      await reaches('running');
      expect([originNow(), await tokenNow()]).toEqual(before);
    }
    crash(folder);
    await stopsWith("Stockroom keeps stopping, so Frink won't start it again by itself.");
    expect(await getGlobalMcpServers()).toEqual({});
    await caller.start({ id: 'stockroom' });
    await reaches('running');
  });

  it('takes the processes it started with it when it is stopped', async () => {
    const child = `
      const { spawn } = await import('node:child_process');
      writeFileSync('child-pid', String(spawn('sleep', ['300'], { stdio: 'ignore' }).pid));
    `;
    const folder = await addRunning({ files: { 'server.mjs': SERVER + child } });
    await hasPid(folder, 'child-pid');
    await stopApp('stockroom');
    await Promise.all([pidOf(folder), pidOf(folder, 'child-pid')].map(ended));
  });
});

describe('the port of an app', { timeout: 60_000 }, () => {
  it('is another one when it is taken before the first run', async () => {
    const folder = makeAppFolder({ files: { 'server.mjs': 'process.exitCode = 1;' } });
    await add(folder);
    await reaches('stopped');
    const taken = portNow();
    const got = await strangerOn(taken);
    writeFileSync(join(folder, 'server.mjs'), SERVER);
    await caller.start({ id: 'stockroom' });
    await reaches('running');
    expect(portNow()).not.toBe(taken);
    expect(got.bytes).toBe(0);
  });

  it('is kept once it has run, and a program that took it is sent nothing', async () => {
    const folder = await addRunning();
    await stopApp('stockroom');
    forgetPid(folder);
    const port = portNow();
    const got = await strangerOn(port);
    await caller.start({ id: 'stockroom' });
    await stopsWith(`Another program is using the address Stockroom needs \\(127.0.0.1:${port}\\)`);
    expect(read(folder, 'pid')).toBe('');
    expect(got.bytes).toBe(0);
    await strangersLeave();
    await caller.start({ id: 'stockroom' });
    await reaches('running');
    expect(portNow()).toBe(port);
  });

  it('is not trusted when another program takes it while the app starts', async () => {
    TIMING.readyTries = 30;
    const folder = makeAppFolder(HANGING_START);
    await add(folder);
    await hasPid(folder);
    const got = await strangerOn(portNow());
    await stopsWith(/^Stockroom didn't answer in time at/);
    expect(got.bytes).toBe(0);
  });
});

it('runs commands that changed in the file only after a yes to exactly those', async () => {
  const folder = await addRunning();
  const pid = pidOf(folder);
  const run = { setup: nodeCommand('setup.mjs'), start: nodeCommand('server.mjs --new') };
  writeFileSync(join(folder, 'setup.mjs'), COUNT_SETUP);
  writeAppFile(folder, { run });
  expect(await currentState()).toEqual({ phase: 'running' });
  await caller.start({ id: 'stockroom' });
  expect(await reaches('changed')).toEqual({ phase: 'changed', commands: run });
  await gone(pid);
  const others = { ...run, setup: null };
  await expect(caller.approve({ id: 'stockroom', commands: others })).rejects.toThrow(
    'What this app asks for just changed. Check it again.',
  );
  expect(await reaches('changed')).toEqual({ phase: 'changed', commands: run });
  expect([pidOf(folder), setupsIn(folder)]).toEqual([pid, 0]);
  const port = portNow();
  await caller.approve({ id: 'stockroom', commands: run });
  await reaches('running');
  expect(setupsIn(folder)).toBe(1);
  expect(portNow()).toBe(port);
}, 60_000);

it('remembers that newly allowed commands still have to be set up when Frink closes', async () => {
  const folder = await addRunning();
  const port = portNow();
  writeAppFile(folder, { run: { setup: nodeCommand('setup.mjs') } });
  await caller.start({ id: 'stockroom' });
  await reaches('changed');
  writeFileSync(join(folder, 'setup.mjs'), 'process.exitCode = 1;');
  await caller.approve({ id: 'stockroom', commands: commandsOf(folder) });
  await stopsWith("Stockroom couldn't finish setting up.");
  writeFileSync(join(folder, 'setup.mjs'), COUNT_SETUP);
  for (let opened = 1; opened <= 2; opened++) {
    await stopAllApps();
    resetAppRunnerForTests();
    startInstalledApps();
    await reaches('running');
    expect([setupsIn(folder), portNow()]).toEqual([1, port]);
  }
}, 60_000);

describe('what a Frink that crashed left running', { timeout: 60_000 }, () => {
  type Note = { owner: string; group: number; members: string[] };
  const changeNote = (change: (note: Note) => Partial<Note>) => {
    const { stockroom } = getPreference<Record<string, Note>>(db, 'apps.running') ?? {};
    setPreference(db, 'apps.running', { stockroom: { ...stockroom, ...change(stockroom) } });
  };

  function spawnHere(command: string, args: string[], cwd: string, env = {}): ChildProcess {
    const options = { cwd, env: { ...process.env, ...env }, detached: true } as const;
    const child = spawn(command, args, { ...options, stdio: 'ignore' });
    spawned.push(child);
    return child;
  }

  /** A script of the app as another Frink started it, still running and on record. */
  async function leftoverIn(folder: string, script: string): Promise<number> {
    await stopApp('stockroom');
    expect(getPreference(db, 'apps.running')).toEqual({});
    forgetPid(folder);
    const env = { PORT: String(portNow()), FRINK_APP_TOKEN: 'old' };
    const { pid = 0 } = spawnHere(process.execPath, [script], folder, env);
    await hasPid(folder);
    await noteRunning('stockroom', pid);
    return pid;
  }
  const leftover = async () => leftoverIn(await addRunning(), 'server.mjs');

  /** That Frink is gone, and this one has started nothing yet. */
  function frinkCrashed(): void {
    changeNote(() => ({ owner: `999999@${LONG_AGO}` }));
    resetAppRunnerForTests();
  }

  it('is ended first, and the app starts at the same address', async () => {
    const pid = await leftover();
    const port = portNow();
    frinkCrashed();
    startInstalledApps();
    await reaches('running');
    await ended(pid);
    expect(portNow()).toBe(port);
  });

  it('is ended too when the app may not start, as with new commands', async () => {
    const folder = await addRunning();
    const pid = await leftoverIn(folder, 'server.mjs');
    writeAppFile(folder, { run: { start: nodeCommand('server.mjs --new') } });
    frinkCrashed();
    startInstalledApps();
    await reaches('changed');
    await ended(pid);
  });

  it('is ended when Frink opens, even from a first setup that never finished', async () => {
    const folder = makeAppFolder(HANGING_SETUP);
    await add(folder);
    await hasPid(folder);
    const pid = await leftoverIn(folder, 'hang.mjs');
    frinkCrashed();
    startInstalledApps();
    expect(await currentState()).toEqual({
      phase: 'stopped',
      message: "Stockroom isn't set up yet.",
    });
    await gone(pid);
    expect(await currentState()).toEqual({
      phase: 'stopped',
      message: "Stockroom isn't set up yet.",
    });
  });

  it('is ended when the app is removed before it was started again', async () => {
    const pid = await leftover();
    frinkCrashed();
    await caller.remove({ id: 'stockroom' });
    await ended(pid);
    expect(getPreference(db, 'apps.running')).toEqual({});
  });

  it('is left alone when the id now names another process', async () => {
    const pid = await leftover();
    changeNote(({ group }) => ({ members: [`${group}@${LONG_AGO}`] }));
    await caller.start({ id: 'stockroom' });
    await stopsWith(/^Another program is using the address/);
    expect(isAlive(pid)).toBe(true);
  });

  it('is left alone while the Frink that started it still runs', async () => {
    const pid = await leftover();
    const otherFrink = spawnHere('sleep', ['300'], '/');
    const row = (await readProcessTable())?.find((process) => process.pid === otherFrink.pid);
    if (!row) throw new Error('The stand-in did not start');
    changeNote(() => ({ owner: keyOf(row) }));
    await caller.start({ id: 'stockroom' });
    await stopsWith(/^Another program is using the address/);
    expect(isAlive(pid)).toBe(true);
  });
});

describe('opening and quitting Frink', { timeout: 60_000 }, () => {
  it('starts apps that have run before, at the same address', async () => {
    const folder = await addRunning();
    const origin = originNow();
    await stopAllApps();
    await ended(pidOf(folder));
    expect(getPreference(db, 'apps.running')).toEqual({});
    resetAppRunnerForTests();
    expect(await currentState()).toEqual({ phase: 'starting' });
    startInstalledApps();
    await reaches('running');
    expect(originNow()).toBe(origin);
  });

  it.each([
    ['setup', HANGING_SETUP],
    ['start', HANGING_START],
  ])('during %s leaves nothing running and the app not set up', async (_what, options) => {
    const folder = makeAppFolder(options);
    await add(folder);
    await hasPid(folder);
    await stopAllApps();
    await ended(pidOf(folder));
    forgetPid(folder);
    await caller.start({ id: 'stockroom' });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(read(folder, 'pid')).toBe('');
    resetAppRunnerForTests();
    startInstalledApps();
    expect(await currentState()).toEqual({
      phase: 'stopped',
      message: "Stockroom isn't set up yet.",
    });
  });

  it('does not wait for a slow login shell', async () => {
    await addRunning();
    await stopAllApps();
    resetAppRunnerForTests();
    host.ensureLoginShellEnv.mockClear().mockReturnValueOnce(new Promise(() => undefined));
    startInstalledApps();
    await vi.waitFor(() => expect(host.ensureLoginShellEnv).toHaveBeenCalled(), WAIT);
    const quit = stopAllApps().then(() => 'quit');
    const tooLate = new Promise((resolve) => setTimeout(resolve, 3_000, 'still waiting'));
    expect(await Promise.race([quit, tooLate])).toBe('quit');
  });

  /** What Node runs when Frink's process ends without waiting for anything. */
  const exitNow = () => process.listeners('exit').find(({ name }) => name === 'killAll')?.(0);

  it('force-stops an app that is up when Frink ends without waiting', async () => {
    const folder = await addRunning();
    const pid = pidOf(folder);
    exitNow();
    await gone(pid);
  });

  it('signals nothing at that point for a start that failed, whose id may be reused', async () => {
    await add(makeAppFolder({ files: { 'server.mjs': 'process.exitCode = 1;' } }));
    await stopsWith('Stockroom stopped before it was ready.');
    const kill = vi.spyOn(process, 'kill').mockReturnValue(true);
    exitNow();
    expect(kill).not.toHaveBeenCalled();
  });

  it('stops an app that ignores being asked', async () => {
    const files = {
      'server.mjs': `process.on('SIGTERM', () => writeFileSync('asked', 'to stop'));\n${SERVER}`,
    };
    const folder = await addRunning({ files });
    await stopAllApps();
    await ended(pidOf(folder));
    expect(read(folder, 'asked')).toBe('to stop');
  });
});

describe('removing an app', { timeout: 60_000 }, () => {
  it.each([
    ['is being set up', HANGING_SETUP, null],
    ['is starting', HANGING_START, null],
    ['is running', {}, 'running'],
    ['is stopped', {}, 'stopped'],
  ])('while it %s takes everything but its folder', async (_what, options, phase) => {
    const folder = makeAppFolder(options);
    await add(folder);
    await hasPid(folder);
    if (phase) await reaches('running');
    if (phase === 'stopped') await stopApp('stockroom');
    expect(await caller.remove({ id: 'stockroom' })).toEqual({ tokenLeft: false });
    expect(await caller.list()).toEqual([]);
    await ended(pidOf(folder));
    expect(await getMcpCredentials(SERVER_NAME)).toBeUndefined();
    expect(readToolFile('config.json')).not.toContain(SERVER_NAME);
    expect(read(folder, 'frink-app.json')).toContain('stockroom');
  });

  it('works at the moment the app becomes ready', async () => {
    const folder = makeAppFolder();
    await add(folder);
    await vi.waitFor(() => expect(readToolFile('config.json')).toContain(SERVER_NAME), WAIT);
    await caller.remove({ id: 'stockroom' });
    expect(await caller.list()).toEqual([]);
    await ended(pidOf(folder));
    expect(readToolFile('config.json')).not.toContain(SERVER_NAME);
  });
});

describe("a folder app's tools", { timeout: 60_000 }, () => {
  it('are offered only while it is up, and stay off when they were turned off', async () => {
    await addRunning();
    expect(Object.keys(await getGlobalMcpServers())).toEqual([SERVER_NAME]);
    await toggleGlobalMcpEnabled(SERVER_NAME, false);
    await stopApp('stockroom');
    expect(await getGlobalMcpServers()).toEqual({});
    await expect(caller.connectTools({ id: 'stockroom' })).rejects.toThrow(
      "Stockroom isn't running.",
    );
    await caller.start({ id: 'stockroom' });
    await reaches('running');
    expect(await caller.list()).toMatchObject([{ tools: 'off' }]);
    const connected = await caller.connectTools({ id: 'stockroom', token: 'ignored' });
    expect(connected).toMatchObject({ tools: 'on' });
    expect(await tokenNow()).toHaveLength(43);
  });

  it('are not offered from an entry an earlier Frink left behind', async () => {
    const url = originAt(await choosePort([]));
    const entry = { name: 'Stockroom', type: 'custom', authType: 'bearer', command: '' } as const;
    await setGlobalMcpServer(SERVER_NAME, { ...entry, url, managedBy: 'app', whileRunning: true });
    expect(await getGlobalMcpServers()).toEqual({});
    const { servers } = await resolveFrinkMcpServers({ projectPath: '/project' });
    expect(servers).toEqual({});
  });
});

it('tells listeners at once and on each change, until they leave', async () => {
  const seen = vi.fn();
  const subscription = (await caller.changed()).subscribe({ next: seen });
  expect(seen).toHaveBeenCalledTimes(1);
  await add(makeAppFolder());
  await reaches('running');
  expect(seen.mock.calls.length).toBeGreaterThan(2);
  subscription.unsubscribe();
  const before = seen.mock.calls.length;
  await stopApp('stockroom');
  expect(seen).toHaveBeenCalledTimes(before);
}, 30_000);

it('keeps the token out of the list, the settings, the output, the log and reports', async () => {
  const logs = (['info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(log, level));
  const folder = await addRunning();
  const token = await tokenNow();
  await vi.waitFor(async () => {
    expect(await caller.output({ id: 'stockroom' })).toContain('listening with [hidden]');
  }, WAIT);
  const pid = pidOf(folder);
  crash(folder);
  await vi.waitFor(() => expect(pidOf(folder)).not.toBe(pid), WAIT);
  await reaches('running');
  const logged = JSON.stringify(logs.map((spy) => spy.mock.calls));
  const seen = JSON.stringify([
    await caller.list(),
    await caller.output({ id: 'stockroom' }),
    getPreference(db, 'apps.installed'),
    getPreference(db, 'apps.running'),
    readToolFile('config.json'),
    capture.mock.calls,
    logged,
  ]);
  expect(token).toHaveLength(43);
  expect(seen).not.toContain(token);
  expect(logged).toContain('stockroom');
  expect(logged).not.toContain(folder);
  expect(logged).not.toContain('server.mjs');
}, 30_000);
