import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetTurnGrants, noteAutoReviewGaveUp } from '../../browser/safety';
import { generalUploadRefusal } from './act-tools';
import { type BrowserToolContext, DEFAULT_BROWSER_TOOL_DEPS } from './runtime';

type Verdict = { allowed: true } | { allowed: false; message: string } | { allowed: null };
const validate = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<Verdict>>());
vi.mock('../../socket/streaming/pending-permission/validate-tool-permission', () => ({
  validateToolPermission: validate,
}));

const home = path.join(path.sep, 'home', 'ada');
const folders = ['Documents', 'Desktop', 'Downloads'].map((name) => path.join(home, name));

describe('generalUploadRefusal', () => {
  it('allows ordinary files in the user folders, at any depth', () => {
    expect(generalUploadRefusal(path.join(home, 'Downloads', 'cv.pdf'), folders)).toBeNull();
    expect(generalUploadRefusal(path.join(home, 'Documents', 'a', 'b.png'), folders)).toBeNull();
  });

  it('refuses hidden files and anything inside a hidden folder', () => {
    for (const file of [
      path.join(home, 'Documents', '.env'),
      path.join(home, 'Desktop', '.git', 'config'),
    ]) {
      expect(generalUploadRefusal(file, folders)).toMatch(/hidden file or sits in a hidden folder/);
    }
  });

  it('tells the agent to have the user attach it in the page', () => {
    for (const file of ['id_rsa', path.join('Desktop', '.npmrc')]) {
      expect(generalUploadRefusal(path.join(home, file), folders)).toMatch(
        /ask the user to attach it in the page themselves\.$/i,
      );
    }
  });

  it('refuses the rest of the home folder, such as SSH keys', () => {
    expect(generalUploadRefusal(path.join(home, '.ssh', 'id_rsa'), folders)).toMatch(
      /id_rsa is not in the Documents, Desktop or Downloads folder/,
    );
    expect(generalUploadRefusal(path.join(home, 'Documents-old', 'x.txt'), folders)).toMatch(
      /not in the Documents/,
    );
  });
});

describe('reading a file to attach it', () => {
  const photo = path.join(home, 'Downloads', 'phone.jpg');
  const turn: BrowserToolContext = {
    executionId: 'e1',
    chatId: 'c1',
    subChatId: 's1',
    projectPath: home,
    mode: 'agent',
    runtime: 'claude',
  };
  const auto = { ...turn, autoReviewTools: true };
  const read = (ctx: BrowserToolContext, file = photo) =>
    DEFAULT_BROWSER_TOOL_DEPS.checkFileRead(ctx, file);
  /** No rule covers the file: null when the ask is left to Auto, else the card, answered no. */
  const noRule = async (...args: unknown[]): Promise<Verdict> =>
    args[8] ? { allowed: null } : { allowed: false, message: 'User denied permission' };

  beforeEach(() => {
    validate.mockReset().mockImplementation(noRule);
  });

  it.each(['claude', 'codex'] as const)(
    'opens no card in Auto on %s, whose reviewer already judged the upload',
    async (runtime) => {
      expect(await read({ ...auto, runtime })).toBeNull();
      expect(validate).toHaveBeenCalledTimes(1);
    },
  );

  it.each<[string, BrowserToolContext, string]>([
    ['with Auto off', turn, photo],
    ['on a runtime with no Auto reviewer', { ...auto, runtime: 'cursor' }, photo],
    ['on a Flow run', { ...auto, isFlowDrivenTurn: true }, photo],
    ['for a dotfile', auto, path.join(home, 'shop', '.npmrc')],
  ])('asks the person %s', async (_when, ctx, file) => {
    expect(await read(ctx, file)).toBe('User denied permission');
  });

  it('asks the person once the reviewer gave up on the turn', async () => {
    noteAutoReviewGaveUp('e1');
    expect(await read(auto)).toBe('User denied permission');
    forgetTurnGrants('e1');
    expect(await read(auto)).toBeNull();
  });

  it('keeps a rule against reading the file in Auto', async () => {
    validate.mockResolvedValue({ allowed: false, message: 'Blocked by a rule' });
    expect(await read(auto)).toBe('Blocked by a rule');
  });
});
