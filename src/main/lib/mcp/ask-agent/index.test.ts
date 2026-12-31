import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readSubAgentLink } from '../../../../shared/lib/sub-agent-result';
import type { SubAgentReading } from '../../../../shared/types/sub-agents';
import { setHomeTools } from '../../bot/home/registry';
import * as database from '../../db';
import { getSubAgent, updateSubAgent } from '../../db/repos/sub-agents';
import { seedParent, seedSubAgent } from '../../db/repos/sub-agents/test-fixtures';
import { projects } from '../../db/schema';
import { freshDb, type TestDb } from '../../db/test-utils/fresh-db';
import type { startSubAgent } from '../../sub-agents';
import { checkUpload } from '../browser-tools/act-tools';
import type { BrowserToolContext } from '../browser-tools/runtime';
import type { McpToolResult } from '../tool-result';
import type { AgentToolDeps } from './ask';
import type { AgentToolName } from './definition';
import { callAgentTool } from './index';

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

type Engine = Awaited<ReturnType<AgentToolDeps['engine']>>;

const LINK = {
  id: 's1',
  chatId: 'child',
  agent: 'codex',
  model: null,
  title: 'Clean desk photo',
};
const READING: SubAgentReading = {
  state: 'done',
  answer: 'The lamp is on a desk.',
  pictures: [],
  files: [],
  problem: null,
  picturesShown: false,
  isAsking: false,
};

const engine = {
  startSubAgent: vi.fn<Engine['startSubAgent']>(),
  followUp: vi.fn<Engine['followUp']>(),
  readSubAgent: vi.fn<Engine['readSubAgent']>(),
  stopSubAgent: vi.fn<Engine['stopSubAgent']>(),
  listSubAgents: vi.fn<Engine['listSubAgents']>(),
};
const publish = vi.fn<AgentToolDeps['publish']>();
const checkFileRead = vi.fn<AgentToolDeps['checkFileRead']>();

let db: TestDb;
let root: string;
let project: string;
let ctx: BrowserToolContext;

const deps = (over: Partial<AgentToolDeps> = {}): AgentToolDeps => ({
  engine: async () => engine,
  lookups: {
    isSignedIn: async (id) => id !== 'copilot' && id !== 'cursor',
    pickerRows: async (id) => {
      if (id === 'opencode') return [];
      if (id === 'codex') return [{ id: 'codex-sol-high', name: 'GPT Sol' }];
      return [
        { id: 'opus', name: 'Opus' },
        { id: 'opus-high', name: 'Opus' },
        { id: 'opus-high-ultra', name: 'Opus', ultra: true },
      ];
    },
  },
  filesMs: 60_000,
  artifactsDir: (id) => path.join(root, 'chat-artifacts', id),
  attachedDir: async (id) => path.join(root, 'attached', id),
  checkFileRead,
  publish,
  ...over,
});
const call = (
  name: AgentToolName,
  args: Record<string, unknown> = {},
  over: Partial<AgentToolDeps> = {},
) => callAgentTool(name, args, ctx, deps(over));
const ask = (args: Record<string, unknown> = {}, over: Partial<AgentToolDeps> = {}) =>
  call('ask_agent', { task: 'Put it on a clean desk.', ...args }, over);
const words = (result: McpToolResult) => result.content[0]?.text ?? '';
const payload = (result: McpToolResult) => {
  expect(result.isError, words(result)).toBe(false);
  return JSON.parse(words(result));
};
const refused = async (asked: Promise<McpToolResult>) => {
  const result = await asked;
  expect(result.isError).toBe(true);
  expect(engine.startSubAgent).not.toHaveBeenCalled();
  expect(engine.followUp).not.toHaveBeenCalled();
  return words(result);
};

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
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'ask-agent-')));
  project = path.join(root, 'stockroom');
  await mkdir(project);
  await mkdir(path.join(root, 'codex-home'));
  electron.userData = root;
  const { chatId, subChatId } = seedParent(db, 'parentchat');
  ctx = { executionId: 'e1', chatId, subChatId, projectPath: project, mode: 'agent' };
  engine.startSubAgent.mockReset().mockResolvedValue(LINK);
  engine.followUp.mockReset().mockResolvedValue(LINK);
  engine.readSubAgent.mockReset().mockResolvedValue(READING);
  engine.stopSubAgent.mockReset().mockResolvedValue({ state: 'stopped' });
  engine.listSubAgents.mockReset().mockResolvedValue([]);
  publish.mockReset().mockReturnValue(true);
  checkFileRead.mockReset().mockResolvedValue(null);
});
afterEach(async () => {
  setHomeTools(null);
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

// A 1x1 PNG, for the computer's own converter to turn into an iPhone photo.
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('list_agents', () => {
  it('names who can be asked, without Ultra models, and what this chat started', async () => {
    const view = {
      ...LINK,
      subChatId: 'child-1',
      parentChatId: 'parentchat',
      parentSubChatId: 'parentchat-1',
      problem: null,
      startedAt: 1,
      endedAt: null,
    };
    engine.listSubAgents.mockResolvedValue([{ ...view, state: 'needs_permission' }]);
    const { agents, subAgents } = payload(await call('list_agents'));
    expect(agents).toEqual([
      { agent: 'claude-code', name: 'Claude Code', models: { Opus: ['opus', 'opus-high'] } },
      { agent: 'codex', name: 'Codex', models: { 'GPT Sol': ['codex-sol-high'] } },
      expect.objectContaining({ agent: 'opencode', models: {}, note: expect.any(String) }),
    ]);
    expect(engine.listSubAgents).toHaveBeenCalledWith('parentchat-1');
    const { chatId: _chatId, ...shown } = LINK;
    expect(subAgents).toEqual([{ ...shown, state: 'needs_permission' }]);
  });
});

describe('ask_agent', () => {
  it('starts a job and answers at once with the link its card opens', async () => {
    const result = await ask({
      agent: 'codex',
      model: 'codex-sol-high',
      title: 'Clean desk photo',
    });
    expect(engine.startSubAgent).toHaveBeenCalledWith(ctx, {
      task: 'Put it on a clean desk.',
      agent: 'codex',
      model: 'codex-sol-high',
      title: 'Clean desk photo',
      files: [],
      projectId: null,
      sending: null,
    });
    expect(result.content).toHaveLength(1);
    expect(payload(result)).toMatchObject({
      state: 'working',
      next: expect.stringMatching(/woken/),
    });
    expect(readSubAgentLink(result)).toEqual(LINK);
    expect(readSubAgentLink(result.content)).toEqual(LINK);
  });

  it("asks this chat's own provider when none is named", async () => {
    payload(await ask());
    expect(engine.startSubAgent.mock.calls[0][1]).toMatchObject({
      agent: 'claude-code',
      model: null,
    });
  });

  it.each([
    ['a provider that is signed out', { agent: 'copilot' }, /not signed in.*claude-code, codex/],
    [
      'a model it does not have',
      { agent: 'codex', model: 'opus' },
      /no model opus.*codex-sol-high/,
    ],
    ['an Ultra model', { model: 'opus-high-ultra' }, /no model opus-high-ultra.*"opus-high"\]/],
    ['a model Frink cannot know yet', { agent: 'opencode', model: 'x' }, /first chat on it/],
    ['a project, outside the bot', { project_id: 'shop' }, /Only the bot's own chat/],
    ['a provider Frink does not know', { agent: 'someone' }, /Invalid arguments/],
    ['too many files', { files: ['/1', '/2', '/3', '/4', '/5', '/6'] }, /Invalid arguments/],
    ['an unknown field', { worktree: 'new' }, /Invalid arguments/],
  ])('refuses %s', async (_what, args, reason) => {
    expect(await refused(ask(args))).toMatch(reason);
  });

  it('refuses in Plan mode, also when it began in the middle of the turn, and for follow-ups', async () => {
    const { id } = seedSubAgent(db, 'parentchat', {}, { state: 'done' });
    ctx.mode = 'plan';
    expect(await refused(ask())).toMatch(/Plan mode/);
    ctx = { ...ctx, mode: 'agent', isPlanPhase: () => true };
    expect(await refused(ask())).toMatch(/Plan mode/);
    expect(await refused(ask({ id }))).toMatch(/Plan mode/);
    ctx.isPlanPhase = () => false;
    payload(await ask());
  });

  it('refuses in a Flow, once the chat was stopped, and outside a turn', async () => {
    expect(words(await callAgentTool('ask_agent', { task: 'x' }, null, deps()))).toMatch(/live/);
    ctx.isFlowDrivenTurn = true;
    expect(await refused(ask())).toMatch(/Flow/);
    ctx = { ...ctx, isFlowDrivenTurn: false, abortSignal: AbortSignal.abort() };
    expect(await refused(ask())).toMatch(/stopped/);
  });

  it("works in the project the bot names, from the bot's own chat", async () => {
    db.insert(projects).values({ id: 'shop', name: 'Stockroom', path: project }).run();
    const own = { shownAbove: () => null, limit: () => null, heard: () => undefined, tools: [], call: () => null };
    const home = { prompt: () => '', ...own };
    setHomeTools({ subChatId: ctx.subChatId, ...home });
    expect(await refused(ask({ project_id: 'gone', sending: 'draft' }))).toMatch(/no project gone/);
    payload(await ask({ project_id: 'shop', sending: 'draft' }));
    expect(engine.startSubAgent.mock.calls[0][1]).toMatchObject({ projectId: 'shop' });
  });

  it('has the bot say what may be sent with every job, and nobody else', async () => {
    const { id } = seedSubAgent(db, 'parentchat', {}, { state: 'done' });
    expect(await refused(ask({ sending: 'send' }))).toMatch(/Only the bot's own chat/);
    expect(await refused(ask({ id, sending: 'send' }))).toMatch(/Only the bot's own chat/);
    const own = { shownAbove: () => null, limit: () => null, heard: () => undefined, tools: [] };
    setHomeTools({ subChatId: ctx.subChatId, prompt: () => '', call: () => null, ...own });
    expect(await refused(ask())).toMatch(/draft, show or send/);
    expect(await refused(ask({ id }))).toMatch(/draft, show or send/);
    payload(await ask({ sending: 'draft' }));
    expect(engine.startSubAgent.mock.calls[0][1]).toMatchObject({ sending: 'draft' });
    payload(await ask({ id, sending: 'show' }));
    expect(engine.followUp.mock.calls[0][1]).toMatchObject({ sending: 'show' });
  });

  it('has three at work for a chat, and six in Frink', async () => {
    for (const _ of [1, 2, 3]) seedSubAgent(db, 'parentchat');
    expect(await refused(ask())).toMatch(/3 sub-agents already work/);
    seedParent(db, 'other');
    ctx = { ...ctx, chatId: 'other', subChatId: 'other-1' };
    payload(await ask());
    for (const _ of [1, 2]) seedSubAgent(db, 'other');
    payload(await ask());
    seedParent(db, 'third');
    seedSubAgent(db, 'third');
    engine.startSubAgent.mockClear();
    expect(await refused(ask())).toMatch(/6 sub-agents already work/);
  });

  it('does not let several asked at once take the same last place', async () => {
    seedSubAgent(db, 'parentchat');
    engine.startSubAgent.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      const { id, chatId } = seedSubAgent(db, 'parentchat');
      return { ...LINK, id, chatId };
    });
    const asked = await Promise.all([ask(), ask(), ask()]);
    expect(asked.filter(({ isError }) => isError)).toHaveLength(1);
  });

  it('passes on why the engine did not start it, and starts the next one all the same', async () => {
    engine.startSubAgent.mockResolvedValueOnce({ refused: 'That login was removed.' });
    expect(words(await ask())).toBe('That login was removed.');
    engine.startSubAgent.mockRejectedValueOnce(new Error('no space left'));
    expect(words(await ask())).toBe('That did not work: no space left');
    payload(await ask());
  });
});

describe('a follow-up', () => {
  it('goes to a sub-agent this tab started, once its job is over', async () => {
    const { id } = seedSubAgent(db, 'parentchat');
    expect(await refused(ask({ id }))).toMatch(/still at work/);
    updateSubAgent(db, id, { state: 'cut_off' });
    payload(await ask({ id, task: 'Now without the shadow.' }));
    const next = { id, task: 'Now without the shadow.', files: [], sending: null };
    expect(engine.followUp).toHaveBeenCalledWith(ctx, next);
    expect(engine.startSubAgent).not.toHaveBeenCalled();
  });

  it("changes nothing about it, and never reaches another chat's", async () => {
    const { id } = seedSubAgent(db, 'parentchat', {}, { state: 'done' });
    expect(await refused(ask({ id, model: 'opus' }))).toMatch(/pass only `task`, `files` and `sending`/);
    seedParent(db, 'other');
    ctx = { ...ctx, chatId: 'other', subChatId: 'other-1' };
    expect(await refused(ask({ id }))).toMatch(/no sub-agent/);
    for (const name of ['check_agent', 'stop_agent'] as const) {
      expect(words(await call(name, { id }))).toMatch(/no sub-agent/);
    }
    expect(engine.readSubAgent).not.toHaveBeenCalled();
    expect(engine.stopSubAgent).not.toHaveBeenCalled();
  });
});

describe('the files of a job', () => {
  /** What the engine finds at the paths it is given, while it starts the job. */
  function readsWhatItGets() {
    const seen: Array<{ file: string; data: Buffer }> = [];
    const start: typeof startSubAgent = async (_caller, { files }) => {
      for (const given of files) seen.push({ file: given, data: await readFile(given) });
      return LINK;
    };
    engine.startSubAgent.mockImplementation(start);
    return seen;
  }

  it('are handed over as copies under their own names, gone afterwards', async () => {
    const seen = readsWhatItGets();
    const photo = await file('phone.jpg', 'pixels');
    const sheet = await file('prices.pdf', Buffer.from([0xff, 0xfe]));
    payload(await ask({ files: [photo, sheet] }));
    expect(seen.map(({ file: given }) => path.basename(given))).toEqual([
      'phone.jpg',
      'prices.pdf',
    ]);
    expect(seen[0].data.toString()).toBe('pixels');
    expect(seen[0].file).not.toBe(photo);
    await expect(readFile(seen[0].file)).rejects.toThrow('ENOENT');
    expect(await readFile(photo, 'utf8')).toBe('pixels');
  });

  it.runIf(process.platform === 'darwin')('are a JPEG for an iPhone photo', async () => {
    const seen = readsWhatItGets();
    const photo = path.join(project, 'IMG_0001.HEIC');
    const png = await file('photo.png', Buffer.from(PNG, 'base64'));
    execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', png, '--out', photo]);
    payload(await ask({ files: [photo] }));
    expect(path.basename(seen[0].file)).toBe('IMG_0001.jpg');
    expect(seen[0].data.toString('hex', 0, 3)).toBe('ffd8ff');
  });

  it.each([
    ['a missing file', () => path.join(project, 'gone.png'), /There is no file at/],
    ['a relative path', () => 'phone.jpg', /full path/],
    ['a folder', () => project, /is not a file/],
    [
      'a file outside the project',
      () => codexPicture(),
      /outside this chat's project folder.*sub-agent.*put a copy in the project folder/,
    ],
    [
      'a file that is too big',
      () => file('film.mov', Buffer.alloc(20 * 1024 * 1024 + 1)),
      /too big.*20 MB/,
    ],
  ])('are refused when one is %s', async (_what, make, reason) => {
    expect(await refused(ask({ files: [await make()] }))).toMatch(reason);
  });

  it('are refused when the chat may not read one', async () => {
    checkFileRead.mockResolvedValue('User denied permission');
    const files = [await file('phone.jpg')];
    expect(await refused(ask({ files }))).toBe('User denied permission');
  });

  it('are refused when another was put in the place of one that was allowed', async () => {
    const photo = await file('phone.jpg');
    const other = await codexPicture('private.jpg');
    checkFileRead.mockImplementation(async () => {
      await rm(photo);
      await symlink(other, photo);
      return null;
    });
    await refused(ask({ files: [photo] }));
  });

  it('are refused when they are allowed too late', async () => {
    checkFileRead.mockImplementation(
      ({ abortSignal }) =>
        new Promise((resolve) => {
          if (abortSignal?.aborted) resolve(null);
          abortSignal?.addEventListener('abort', () => resolve(null));
        }),
    );
    const files = [await file('phone.jpg')];
    expect(await refused(ask({ files }, { filesMs: 5 }))).toMatch(/not allowed within 4 minutes/);
  });

  it('start nothing when the agent began to plan while the owner was asked', async () => {
    checkFileRead.mockImplementation(async () => {
      ctx.mode = 'plan';
      return null;
    });
    expect(await refused(ask({ files: [await file('phone.jpg')] }))).toMatch(/Plan mode/);
  });
});

describe('check_agent', () => {
  it('waits as long as asked, and says to end the turn while the job goes on', async () => {
    const { id } = seedSubAgent(db, 'parentchat');
    engine.readSubAgent.mockResolvedValue({ ...READING, state: 'working', answer: '' });
    const working = payload(await call('check_agent', { id, wait_seconds: 45 }));
    expect(working).toMatchObject({
      state: 'working',
      next: expect.stringMatching(/End your turn/),
    });
    expect(engine.readSubAgent.mock.calls[0].slice(1)).toEqual([id, { waitSeconds: 45 }]);
    engine.readSubAgent.mockResolvedValue({ ...READING, state: 'needs_permission', answer: '' });
    const waiting = payload(await call('check_agent', { id }));
    expect(waiting.next).toMatch(/waits for the owner on a card.*you will be woken/);
    expect((await call('check_agent', { id, wait_seconds: 46 })).isError).toBe(true);
  });

  it('gives the answer and its pictures, shown once, where the chat can upload them', async () => {
    const { id } = seedSubAgent(db, 'parentchat', {}, { state: 'done' });
    const made = await codexPicture();
    const files = [path.join(project, 'notes.txt')];
    engine.readSubAgent.mockResolvedValue({ ...READING, pictures: [made], files });
    const first = await call('check_agent', { id });
    const { answer, pictures, ...rest } = payload(first);
    expect(answer).toBe('The lamp is on a desk.');
    expect(rest).toEqual({ state: 'done', files });
    expect(await readFile(pictures[0], 'utf8')).toBe('pixels of made.png');
    expect(first.content[1]).toMatchObject({ type: 'image', mimeType: 'image/jpeg' });
    const view = expect.objectContaining({ path: pictures[0], width: 640, height: 480 });
    const card = expect.objectContaining({ kind: 'picture', madeBy: 'Codex', view });
    expect(publish).toHaveBeenCalledExactlyOnceWith('e1', 'parentchat-1', card);
    expect(await checkUpload(ctx, deps(), pictures)).toEqual({ paths: pictures });
    expect(await checkUpload(ctx, deps(), [made])).toHaveProperty('refused');
    expect(getSubAgent(db, id)?.picturesShown).toBe(true);

    engine.readSubAgent.mockResolvedValue({ ...READING, pictures: [made], picturesShown: true });
    const again = await call('check_agent', { id });
    expect(payload(again).pictures).toEqual(pictures);
    expect(again.content).toHaveLength(1);
    expect(publish).toHaveBeenCalledOnce();
  });

  it('says that a message to be sent is on a card the owner sees, also when the job is over', async () => {
    const { id } = seedSubAgent(db, 'parentchat', {}, { state: 'done' });
    engine.readSubAgent.mockResolvedValue({ ...READING, isAsking: true });
    const { state, answer, note } = payload(await call('check_agent', { id }));
    expect({ state, answer }).toEqual({ state: 'done', answer: READING.answer });
    expect(note).toMatch(/They see that card already.*Only its own button counts/);
  });

  it('says when a card did not appear, and shows the picture the next time', async () => {
    const { id } = seedSubAgent(db, 'parentchat', {}, { state: 'done' });
    engine.readSubAgent.mockResolvedValue({ ...READING, pictures: [await codexPicture()] });
    publish.mockReturnValueOnce(false);
    expect(payload(await call('check_agent', { id })).note).toMatch(/did not get this as a card/);
    expect(getSubAgent(db, id)?.picturesShown).toBe(false);
    expect(payload(await call('check_agent', { id }))).not.toHaveProperty('note');
    expect(getSubAgent(db, id)?.picturesShown).toBe(true);
  });

  it('leaves the pictures of a next job that began meanwhile to be shown', async () => {
    const { id } = seedSubAgent(db, 'parentchat', {}, { state: 'working' });
    engine.readSubAgent.mockResolvedValue({ ...READING, pictures: [await codexPicture()] });
    payload(await call('check_agent', { id }));
    expect(getSubAgent(db, id)?.picturesShown).toBe(false);
  });

  it('gives what there is of a job that failed, without a picture that is gone', async () => {
    const { id } = seedSubAgent(db, 'parentchat', {}, { state: 'failed' });
    const problem = 'Image generation limit reached, resets 5 Jan, 10:00';
    const pictures = [path.join(root, 'codex-home', 'gone.png'), await codexPicture()];
    engine.readSubAgent.mockResolvedValue({ ...READING, state: 'failed', problem, pictures });
    const read = payload(await call('check_agent', { id }));
    expect(read).toMatchObject({
      state: 'failed',
      problem,
      note: expect.stringMatching(/missing/),
    });
    expect(read.pictures).toHaveLength(1);
    expect(getSubAgent(db, id)?.picturesShown).toBe(false);
  });
});

describe('stop_agent', () => {
  it('stops one, or says why not', async () => {
    const { id } = seedSubAgent(db, 'parentchat');
    expect(payload(await call('stop_agent', { id }))).toEqual({ state: 'stopped' });
    expect(engine.stopSubAgent).toHaveBeenCalledWith(ctx, id);
    engine.stopSubAgent.mockResolvedValue({ refused: 'It is not at work.' });
    expect(words(await call('stop_agent', { id }))).toBe('It is not at work.');
  });
});
