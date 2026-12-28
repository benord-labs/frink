import log from 'electron-log';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { getPreference, setPreference } from '../db/repos/composer-settings';
import { freshDb, type TestDb } from '../db/test-utils/fresh-db';
import {
  type FrinkMcpServerConfig,
  getGlobalMcpServers,
  getMcpCredentials,
  removeGlobalMcpServer,
  setGlobalMcpServer,
  setMcpCredentials,
} from '../mcp';
import { onMcpCredentialsWritten, toggleGlobalMcpEnabled } from '../mcp/config';
import { resolveFrinkMcpServers } from '../mcp/runtime/resolve-frink-servers';
import { fetchMcpToolDescriptors } from '../mcp/tools-probe';
import { _resetMcpFailureCaptureForTests } from '../mcp/tools-probe/transport';
import * as sentry from '../sentry/init';
import { appsRouter } from '../trpc/routers/apps';
import { appHost } from './host';
import { appStorage } from './installed';
import { STOCKROOM_FILE, startTestApp, type TestApp, type TestAppOptions } from './test-app';
import { readOnlyTools } from './tools';
import {
  hasToolFiles,
  readToolFile,
  resetToolFiles,
  setWritable,
  writeToolFile,
} from './test-tool-files';

const TOKEN = 'test-app-token';
const SERVER = 'app_stockroom';
const TOKEN_HEADERS = { headers: { Authorization: `Bearer ${TOKEN}` } };
const NO_TOKEN_FILE = { ...STOCKROOM_FILE, mcp: { url: '/mcp', auth: 'none' } };
const NOTES_FILE = { version: 1, id: 'notes', name: 'Notes', page: '/' };
const caller = appsRouter.createCaller({ getWindow: () => null });

const retire = vi.fn<typeof appHost.retireRetainedSessions>();
const disposeChatBrowser = vi.fn<typeof appHost.disposeChatBrowser>();
Object.assign(appHost, { retireRetainedSessions: retire, disposeChatBrowser });

let db: TestDb;
let capture: MockInstance<typeof sentry.captureMainMessage>;
const running: TestApp[] = [];

async function start(options?: TestAppOptions): Promise<TestApp> {
  const app = await startTestApp(options);
  running.push(app);
  return app;
}

/** The app back at the same address with other settings. */
async function restart(app: TestApp, options: TestAppOptions): Promise<TestApp> {
  await app.close();
  return start({ ...options, port: Number(new URL(app.origin).port) });
}

const usersServer: FrinkMcpServerConfig = {
  name: 'Mine',
  type: 'custom',
  authType: 'bearer',
  command: '',
  url: 'https://mine.example/mcp',
};

beforeEach(() => {
  db = freshDb();
  appStorage.getDatabase = () => db;
  resetToolFiles();
  retire.mockReset();
  disposeChatBrowser.mockReset();
  capture = vi.spyOn(sentry, 'captureMainMessage');
  _resetMcpFailureCaptureForTests();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(running.splice(0).map((app) => app.close()));
});

describe('adding an app', () => {
  it('registers its tools with the token, and every chat and Flow agent gets them', async () => {
    const app = await start();
    const added = await caller.add({ address: app.origin, token: ` ${TOKEN}\n` });
    expect(added).toMatchObject({ id: 'stockroom', origin: app.origin, tools: 'on' });
    expect(await getGlobalMcpServers()).toEqual({
      [SERVER]: {
        name: 'Stockroom',
        description: 'Track what you buy and sell',
        type: 'custom',
        authType: 'bearer',
        command: '',
        url: `${app.origin}/mcp`,
        enabled: true,
        managedBy: 'app',
      },
    });
    const { servers } = await resolveFrinkMcpServers({ projectPath: '/project' });
    expect(servers?.[SERVER]).toMatchObject({ url: `${app.origin}/mcp`, ...TOKEN_HEADERS });
    expect(retire).toHaveBeenCalledWith('mcp-config-change');
  });

  it('works without a token: the app is listed and no server reaches chats', async () => {
    const app = await start();
    expect(await caller.add({ address: app.origin })).toMatchObject({ tools: 'needs_token' });
    expect(await caller.list()).toMatchObject([{ id: 'stockroom', tools: 'needs_token' }]);
    const { servers } = await resolveFrinkMcpServers({ projectPath: '/project' });
    expect(servers).toEqual({});
  });

  it('previews without saving anything', async () => {
    const app = await start();
    expect(await caller.preview({ address: app.origin })).toMatchObject({ name: 'Stockroom' });
    expect(await caller.list()).toEqual([]);
  });

  it('saves nothing when the token is wrong or malformed', async () => {
    const app = await start();
    await expect(caller.add({ address: app.origin, token: 'wrong' })).rejects.toThrow(
      /couldn't connect to the app's tools with that token/,
    );
    for (const token of ['two words', 'line\nbreak', '  ', 'pässword']) {
      const added = caller.add({ address: app.origin, token });
      await expect(added).rejects.toThrow(/doesn't look right/);
    }
    expect(await caller.list()).toEqual([]);
    expect(hasToolFiles()).toBe(false);
  });

  it('updates an app added again from the same address and keeps its place', async () => {
    const first = await start();
    const second = await start({ file: NOTES_FILE });
    await caller.add({ address: first.origin, token: TOKEN });
    await caller.add({ address: second.origin });
    const renamed = await restart(first, { file: { ...STOCKROOM_FILE, name: 'Stockroom 2' } });
    await caller.add({ address: renamed.origin });
    expect(await caller.list()).toMatchObject([
      { name: 'Stockroom 2', tools: 'on' },
      { name: 'Notes', tools: 'none' },
    ]);
  });

  it('refuses the same id from another address and never sends it the token', async () => {
    const app = await start();
    const impostor = await start();
    await caller.add({ address: app.origin, token: TOKEN });
    await expect(caller.add({ address: impostor.origin, token: TOKEN })).rejects.toThrow(
      'You already have an app called Stockroom from another address. Remove it first.',
    );
    expect(impostor.requests.filter(({ path }) => path === '/mcp')).toEqual([]);
    expect(await caller.list()).toMatchObject([{ origin: app.origin, tools: 'on' }]);
  });

  it('keeps both of two apps added at once, and only one of two sharing an id', async () => {
    const apps = [await start(), await start({ file: NOTES_FILE }), await start()];
    const results = await Promise.allSettled(
      apps.map(({ origin }) => caller.add({ address: origin })),
    );
    expect(results.filter(({ status }) => status === 'rejected')).toHaveLength(1);
    expect((await caller.list()).map(({ id }) => id).sort()).toEqual(['notes', 'stockroom']);
  });

  it('skips a stored record it cannot read', async () => {
    const app = await start();
    await caller.add({ address: app.origin });
    const [record] = getPreference<object[]>(db, 'apps.installed') ?? [];
    setPreference(db, 'apps.installed', [
      { id: 'broken' },
      { ...record, id: 'moved', origin: 'http://127.0.0.1:1/path' },
      record,
    ]);
    expect((await caller.list()).map(({ id }) => id)).toEqual(['stockroom']);
    setPreference(db, 'apps.installed', 'not a list');
    expect(await caller.list()).toEqual([]);
  });
});

describe("an app's tools", () => {
  it('are told apart by whether they say they only read', async () => {
    const app = await start();
    await caller.add({ address: app.origin, token: TOKEN });
    expect(await readOnlyTools('stockroom')).toEqual(['list_phones']);
    await app.close();
    expect(await readOnlyTools('stockroom')).toEqual([]);
    expect(await readOnlyTools('unknown')).toEqual([]);
  });

  it('turn back on after Settings turned them off, with the stored token', async () => {
    const app = await start();
    await caller.add({ address: app.origin, token: TOKEN });
    await toggleGlobalMcpEnabled(SERVER, false);
    expect(await caller.list()).toMatchObject([{ tools: 'off' }]);
    expect(await caller.connectTools({ id: 'stockroom' })).toMatchObject({ tools: 'on' });
    expect(await getMcpCredentials(SERVER)).toEqual(TOKEN_HEADERS);
  });

  it('need the token again once Settings deleted their server', async () => {
    const app = await start();
    await caller.add({ address: app.origin, token: TOKEN });
    await removeGlobalMcpServer(SERVER);
    expect(await caller.list()).toMatchObject([{ tools: 'needs_token' }]);
    await expect(caller.connectTools({ id: 'stockroom' })).rejects.toThrow(
      "Paste the app's token first.",
    );
    const connected = await caller.connectTools({ id: 'stockroom', token: TOKEN });
    expect(connected).toMatchObject({ tools: 'on' });
  });

  it('turn back on with no token when the app asks for none', async () => {
    const app = await start({ file: NO_TOKEN_FILE, token: null });
    expect(await caller.add({ address: app.origin })).toMatchObject({ tools: 'on' });
    await removeGlobalMcpServer(SERVER);
    expect(await caller.list()).toMatchObject([{ tools: 'off' }]);
    expect(await caller.connectTools({ id: 'stockroom' })).toMatchObject({ tools: 'on' });
  });

  it('keep the old token when a new one fails its check', async () => {
    const app = await start();
    await caller.add({ address: app.origin, token: TOKEN });
    await expect(caller.connectTools({ id: 'stockroom', token: 'wrong' })).rejects.toThrow(
      /couldn't connect/,
    );
    expect(await getMcpCredentials(SERVER)).toEqual(TOKEN_HEADERS);
    expect(await caller.list()).toMatchObject([{ tools: 'on' }]);
  });

  it('drop the token when the app stops asking for one, then the server when it has no tools', async () => {
    const app = await start();
    await caller.add({ address: app.origin, token: TOKEN });
    const open = await restart(app, { file: NO_TOKEN_FILE, token: null });
    expect(await caller.add({ address: open.origin })).toMatchObject({ tools: 'on' });
    expect(await getMcpCredentials(SERVER)).toBeUndefined();
    const bare = await restart(open, { file: { ...STOCKROOM_FILE, mcp: undefined } });
    expect(await caller.add({ address: bare.origin })).toMatchObject({ tools: 'none' });
    expect(await getGlobalMcpServers()).toEqual({});
    await expect(caller.connectTools({ id: 'stockroom' })).rejects.toThrow(
      /doesn't have any tools/,
    );
  });

  it('never use a token stored for the same id at another address', async () => {
    const app = await start();
    const elsewhere = { ...usersServer, url: 'http://127.0.0.1:1/mcp', managedBy: 'app' as const };
    await setGlobalMcpServer(SERVER, elsewhere);
    await setMcpCredentials(SERVER, { headers: { Authorization: 'Bearer other-token' } });
    expect(await caller.add({ address: app.origin })).toMatchObject({ tools: 'needs_token' });
    expect(await getGlobalMcpServers()).toEqual({});
    expect(await getMcpCredentials(SERVER)).toBeUndefined();
  });

  it('are listed as needing a token when the credential store cannot be read', async () => {
    const app = await start();
    await caller.add({ address: app.origin, token: TOKEN });
    writeToolFile('credentials.json', 'damaged');
    expect(await caller.list()).toMatchObject([{ id: 'stockroom', tools: 'needs_token' }]);
  });

  it('leave the app listed when they cannot be set up', async () => {
    const app = await start();
    await setMcpCredentials('other', TOKEN_HEADERS);
    setWritable('credentials.json', false);
    await expect(caller.add({ address: app.origin, token: TOKEN })).rejects.toThrow(
      "We couldn't set up the app's tools. Try again.",
    );
    expect(await caller.list()).toMatchObject([{ id: 'stockroom', tools: 'needs_token' }]);
  });

  it.each([0, 1])(
    'leave no token for another server when setup stops after %i config writes',
    async (configWrites) => {
      const app = await start();
      writeToolFile('config.json', '');
      const failConfigWrites = () => setWritable('config.json', false);
      if (configWrites === 0) failConfigWrites();
      // Setup stores the token between its first and its second config write.
      const unsubscribe = onMcpCredentialsWritten(failConfigWrites);
      await expect(caller.add({ address: app.origin, token: TOKEN })).rejects.toThrow(
        "We couldn't set up the app's tools. Try again.",
      );
      const { servers } = await resolveFrinkMcpServers({ projectPath: '/project' });
      expect(servers).toEqual({});
      unsubscribe();
      setWritable('config.json', true);
      await caller.remove({ id: 'stockroom' });
      expect(await getMcpCredentials(SERVER)).toBeUndefined();
    },
  );

  it('are not saved over a damaged settings file, whose servers stay in it', async () => {
    const app = await start();
    const damaged = '{ "version": 2, "servers": { "mine": {} }, }';
    writeToolFile('config.json', damaged);
    await expect(caller.add({ address: app.origin, token: TOKEN })).rejects.toThrow(
      "We couldn't set up the app's tools. Try again.",
    );
    expect(readToolFile('config.json')).toBe(damaged);
    expect(await getMcpCredentials(SERVER)).toBeUndefined();
  });

  it('cannot be turned on once the app is gone', async () => {
    await expect(caller.connectTools({ id: 'stockroom' })).rejects.toThrow(
      "That app isn't in Frink anymore.",
    );
  });
});

describe("a server of the user's own under the app's name", () => {
  it('blocks add and connectTools, and survives removing the app', async () => {
    const credentials = { headers: { Authorization: 'Bearer mine' } };
    const app = await start();
    await caller.add({ address: app.origin });
    await setGlobalMcpServer(SERVER, usersServer);
    await setMcpCredentials(SERVER, credentials);
    const taken = "Another tool server is already using this app's name.";
    await expect(caller.add({ address: app.origin, token: TOKEN })).rejects.toThrow(taken);
    await expect(caller.connectTools({ id: 'stockroom', token: TOKEN })).rejects.toThrow(taken);
    await caller.remove({ id: 'stockroom' });
    expect(await caller.list()).toEqual([]);
    expect(await getGlobalMcpServers()).toEqual({ [SERVER]: usersServer });
    expect(await getMcpCredentials(SERVER)).toEqual(credentials);
  });
});

describe('removing an app', () => {
  it('takes away its tools, then its record, then its page, and is fine to repeat', async () => {
    const app = await start();
    await caller.add({ address: app.origin, token: TOKEN });
    const leftWhenPageCloses: unknown[] = [];
    disposeChatBrowser.mockImplementationOnce((key: string) => {
      const config = readToolFile('config.json');
      leftWhenPageCloses.push(key, config.includes(SERVER), getPreference(db, 'apps.installed'));
    });
    await caller.remove({ id: 'stockroom' });
    expect(leftWhenPageCloses).toEqual(['app:stockroom', false, []]);
    expect(await getMcpCredentials(SERVER)).toBeUndefined();
    await expect(caller.remove({ id: 'stockroom' })).resolves.toEqual({ tokenLeft: false });
  });

  it.each([
    ['no token', NO_TOKEN_FILE, undefined, false],
    ['a token', STOCKROOM_FILE, TOKEN, true],
  ])(
    'works for an app with %s while the credential store cannot be read',
    async (_what, file, token, tokenLeft) => {
      const app = await start({ file, token: token ?? null });
      await caller.add({ address: app.origin, token });
      writeToolFile('credentials.json', 'damaged');
      expect(await caller.remove({ id: 'stockroom' })).toEqual({ tokenLeft });
      expect(await caller.list()).toEqual([]);
      expect(await getGlobalMcpServers()).toEqual({});
      expect(readToolFile('credentials.json')).toBe('damaged');
    },
  );

  it('keeps the app listed when its tools cannot be removed, and works on a retry', async () => {
    const app = await start();
    await caller.add({ address: app.origin, token: TOKEN });
    setWritable('credentials.json', false);
    await expect(caller.remove({ id: 'stockroom' })).rejects.toThrow(
      "We couldn't remove that app. Try again.",
    );
    expect(await caller.list()).toMatchObject([{ id: 'stockroom' }]);
    expect(disposeChatBrowser).not.toHaveBeenCalled();
    setWritable('credentials.json', true);
    await caller.remove({ id: 'stockroom' });
    expect(await caller.list()).toEqual([]);
    expect(await getMcpCredentials(SERVER)).toBeUndefined();
  });
});

describe('the token stays private', () => {
  const SECRET = 'very-secret-token';

  it('is in no result, error, log line or report, even when the app repeats it', async () => {
    const logs = (['info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(log, level));
    const echo = await start({
      routes: {
        '/mcp': (request, response) =>
          response.writeHead(401).end(`bad header ${request.headers.authorization}`),
      },
    });
    const failure = await caller.add({ address: echo.origin, token: SECRET }).then(
      () => null,
      (error: Error) => error,
    );
    const app = await start({ token: SECRET });
    const added = await caller.add({ address: app.origin, token: SECRET });
    const reports = capture.mock.calls;
    expect(added.tools).toBe('on');
    expect(JSON.stringify(reports)).toContain('[hidden]');
    const seen = JSON.stringify([
      [failure?.message, failure?.stack, String(failure?.cause)],
      added,
      await caller.list(),
      getPreference(db, 'apps.installed'),
      await getGlobalMcpServers(),
      reports,
      logs.map((spy) => spy.mock.calls),
    ]);
    expect(seen).not.toContain(SECRET);
  });

  it('is hidden when a line break makes the request itself fail', async () => {
    const headers = { Authorization: `Bearer ${SECRET}\nsecond-line` };
    const result = await fetchMcpToolDescriptors('http://127.0.0.1:1/mcp', headers, SERVER);
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('[hidden]') });
    const seen = JSON.stringify([result, capture.mock.calls]);
    expect(seen).not.toContain(SECRET);
    expect(seen).not.toContain('second-line');
  });

  it('is not sent along when the app redirects to another address', async () => {
    const other = await start();
    const app = await start({
      routes: {
        '/mcp': (_request, response) =>
          response.writeHead(307, { location: `${other.origin}/mcp` }).end(),
      },
    });
    await expect(caller.add({ address: app.origin, token: TOKEN })).rejects.toThrow(
      /couldn't connect/,
    );
    const sentTo = (target: TestApp) => target.requests.map(({ authorization }) => authorization);
    expect(sentTo(app)).toContain(`Bearer ${TOKEN}`);
    expect(sentTo(other).filter(Boolean)).toEqual([]);
    expect(sentTo(other).length).toBeGreaterThan(0);
  });
});
