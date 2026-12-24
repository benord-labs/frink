import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findAcpAgent } from '../../agent-runner/acp';
import { findCopilotAgent } from '../../agent-runner/copilot';
import type { findCursorAgent, signInToCursor } from '../../agent-runner/cursor';
import type { SignInOutcome } from '../../agent-runner/sign-in-outcome';
import type { PickerGroupFields } from '../../../../shared/lib/model-picker-label/groups';
import type { DetectCodexAccountResult } from '../../credentials/detect-codex';
import * as schema from '../../db/schema';
import { freshDb, type TestDb } from '../../db/test-utils/fresh-db';
import * as analytics from '../../analytics';
import { createAgentAccountsRouter } from './agent-accounts';

vi.spyOn(analytics, 'trackAccountConnect');
vi.spyOn(analytics, 'trackAccountConnectFailed');
vi.spyOn(analytics, 'trackDetectionFailure');

/** Stands in for an installed OpenCode: it only prints its version. */
const FAKE_OPENCODE = `#!/bin/sh
[ "$1" = --version ] && printf '%s\\n' "$FAKE_VERSION"
`;
const FAKE_COPILOT = `#!/bin/sh
[ "$1" = --version ] && printf 'GitHub Copilot CLI %s.\\n' "$FAKE_VERSION"
`;

const ON = { opencodeAccounts: true };
const CODEX_ON = { codexAccounts: true };
const COPILOT_ON = { copilotAccounts: true };
const CURSOR_ON = { cursorAccounts: true };
const SIGNED_OUT =
  "Cursor isn't signed in. Choose Sign in to Cursor, finish in your browser, then try again.";
const PAID_PLAN =
  'Cursor needs a paid plan to work in Frink. Upgrade to Cursor Pro or higher, then try again.';
const NO_SDK =
  'Part of Cursor is missing from this copy of Frink. Reinstall Frink, then try again.';
const NOT_AVAILABLE = "Frink can't connect this agent yet.";
const COPILOT_MODELS: PickerGroupFields[] = [
  { id: 'gpt-5/medium', name: 'GPT-5', familyId: 'gpt-5', effort: 'medium', effortDefault: true },
  { id: 'gpt-5/high', name: 'GPT-5', familyId: 'gpt-5', effort: 'high' },
];
const CURSOR_MODELS: PickerGroupFields[] = [
  { id: 'default', name: 'Auto' },
  { id: 'gpt-x/high', name: 'GPT-X', familyId: 'gpt-x', effort: 'high', effortDefault: true },
];
const REMEMBERED = new Map<string, PickerGroupFields[]>([
  ['opencode', [{ id: 'opencode/big-pickle', name: 'Big Pickle' }]],
  ['copilot', COPILOT_MODELS],
  ['cursor', CURSOR_MODELS],
]);
const CODEX_LOGIN = {
  available: true,
  email: 'me@openai.example',
  sourcePath: 'codex-passthrough://local',
};

describe('agentAccounts', () => {
  let root = '';
  let db: TestDb;
  let env = { PATH: '', HOME: '', FAKE_VERSION: '' };
  const detectCodex = vi.fn<() => Promise<DetectCodexAccountResult>>();
  const findCursor = vi.fn<typeof findCursorAgent>();
  const signInCursor = vi.fn<typeof signInToCursor>();
  const signInClaude = vi.fn<() => Promise<SignInOutcome>>();
  const cancelClaude = vi.fn();
  const signInCodex = vi.fn<() => Promise<SignInOutcome>>();
  const cancelCodex = vi.fn();

  const caller = (flags: Record<string, boolean> = ON, platform = 'darwin') =>
    createAgentAccountsRouter({
      db: () => db,
      findAgent: (type) => findAcpAgent(type, env),
      findCopilot: () => findCopilotAgent(env),
      findCursor,
      signInCursor,
      signInClaude,
      cancelClaude,
      signInCodex,
      cancelCodex,
      detectCodex,
      rememberedModels: (type) => REMEMBERED.get(type) ?? [],
      flags,
      platform,
    }).createCaller({ getWindow: () => null });
  const rows = () => db.select().from(schema.claudeCodeCredentials).all();

  beforeEach(async () => {
    db = freshDb();
    root = await mkdtemp(path.join(os.tmpdir(), 'agent accounts '));
    const bin = path.join(root, 'bin');
    await mkdir(bin);
    await writeFile(path.join(bin, 'opencode'), FAKE_OPENCODE, { mode: 0o755 });
    await writeFile(path.join(bin, 'copilot'), FAKE_COPILOT, { mode: 0o755 });
    env = { PATH: bin, HOME: root, FAKE_VERSION: '1.19.4' };
    detectCodex.mockReset().mockResolvedValue(CODEX_LOGIN);
    findCursor.mockReset().mockResolvedValue({ status: 'ready' });
    signInCursor.mockReset().mockResolvedValue('finished');
    vi.clearAllMocks();
    signInClaude.mockReset().mockResolvedValue('finished');
    cancelClaude.mockReset();
    signInCodex.mockReset().mockResolvedValue('finished');
    cancelCodex.mockReset();
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('finds an installed OpenCode and its version', async () => {
    await expect(caller().detect({ type: 'opencode' })).resolves.toEqual({
      available: true,
      version: '1.19.4',
    });
  });

  it.each([
    ['opencode', ON, '1.19.4'],
    ['copilot', COPILOT_ON, '1.0.129'],
  ])('finds an installed %s on Linux too', async (type, flags, version) => {
    env.FAKE_VERSION = version;
    await expect(caller(flags, 'linux').detect({ type })).resolves.toEqual({
      available: true,
      version,
    });
  });

  it('connects one OpenCode per device, with no stored sign-in', async () => {
    await db.insert(schema.claudeCodeCredentials).values({ id: 'claude', isDefault: true });

    await expect(caller().connect({ type: 'opencode' })).resolves.toMatchObject({
      status: 'created',
    });
    const [connected] = rows().filter((row) => row.type === 'opencode');
    expect(connected).toMatchObject({
      accountLabel: 'OpenCode',
      source: 'opencode-passthrough',
      oauthToken: null,
      isDefault: false,
    });

    await expect(caller().connect({ type: 'opencode', accountLabel: 'Work' })).resolves.toEqual({
      accountId: connected?.id,
      status: 'updated',
    });
    await expect(caller().connect({ type: 'opencode' })).resolves.toMatchObject({
      status: 'updated',
    });
    expect(rows().filter((row) => row.type === 'opencode')).toEqual([
      expect.objectContaining({ id: connected?.id, accountLabel: 'Work' }),
    ]);
  });

  it('makes the first account on this computer the default', async () => {
    await caller().connect({ type: 'opencode' });
    expect(rows()).toEqual([expect.objectContaining({ type: 'opencode', isDefault: true })]);
  });

  it('refuses a version Frink has not checked, in plain words', async () => {
    env.FAKE_VERSION = '1.20.0';
    const reason =
      "Frink has checked OpenCode 1.19. You have 1.20.0, which Frink hasn't checked yet. To use OpenCode in Frink now, go back to OpenCode 1.19.";

    await expect(caller().detect({ type: 'opencode' })).resolves.toEqual({
      available: false,
      reason,
      failure: 'unknown',
    });
    await expect(caller().connect({ type: 'opencode' })).rejects.toThrow(reason);
    expect(rows()).toEqual([]);
    expect(analytics.trackDetectionFailure).toHaveBeenCalledWith('opencode', 'unknown');
    expect(analytics.trackAccountConnect).not.toHaveBeenCalled();
  });

  it('says how to install OpenCode when it is missing', async () => {
    env.PATH = path.join(root, 'empty');

    await expect(caller().detect({ type: 'opencode' })).resolves.toEqual({
      available: false,
      reason: expect.stringContaining('npm install -g opencode-ai@1.19'),
      missing: true,
      failure: 'cli_missing',
    });
    expect(analytics.trackDetectionFailure).toHaveBeenCalledWith('opencode', 'cli_missing');
  });

  it.each([
    ['switched off', {}, 'darwin', 'opencode'],
    ['not checked on Windows', ON, 'win32', 'opencode'],
    ['Claude, which has its own sign-in', ON, 'darwin', 'claude-code'],
    ['OpenAI, switched off', ON, 'darwin', 'codex'],
    ['GitHub Copilot, switched off', ON, 'darwin', 'copilot'],
    ['GitHub Copilot, not checked on Windows', COPILOT_ON, 'win32', 'copilot'],
    ['Cursor, switched off', ON, 'darwin', 'cursor'],
    ['Cursor, not checked on Windows', CURSOR_ON, 'win32', 'cursor'],
    ['unknown', ON, 'darwin', 'someday-agent'],
  ])('refuses an agent that is %s', async (_case, flags, platform, type) => {
    await expect(caller(flags, platform).detect({ type })).resolves.toMatchObject({
      available: false,
    });
    await expect(caller(flags, platform).connect({ type })).rejects.toThrow();
    expect(rows()).toEqual([]);
    // An agent Frink cannot connect here is not a failed attempt
    expect(analytics.trackDetectionFailure).not.toHaveBeenCalled();
  });

  it('finds and connects the GitHub Copilot CLI installed here, with no stored sign-in', async () => {
    env.FAKE_VERSION = '1.0.129';
    await expect(caller(COPILOT_ON).detect({ type: 'copilot' })).resolves.toEqual({
      available: true,
      version: '1.0.129',
    });
    await caller(COPILOT_ON).connect({ type: 'copilot' });
    expect(rows()).toEqual([
      expect.objectContaining({
        type: 'copilot',
        accountLabel: 'GitHub Copilot',
        source: 'copilot-passthrough',
        oauthToken: null,
      }),
    ]);
  });

  it('refuses a GitHub Copilot version Frink has not checked, in plain words', async () => {
    env.FAKE_VERSION = '1.1.0';
    const reason =
      "Frink has checked GitHub Copilot 1.0.120 and later 1.0 releases. You have 1.1.0, which Frink hasn't checked yet. To use GitHub Copilot in Frink now, go back to GitHub Copilot 1.0.";

    await expect(caller(COPILOT_ON).detect({ type: 'copilot' })).resolves.toEqual({
      available: false,
      reason,
      failure: 'unknown',
    });
    await expect(caller(COPILOT_ON).connect({ type: 'copilot' })).rejects.toThrow(reason);
    expect(rows()).toEqual([]);
  });

  it.each([
    ['signed in', { status: 'ready' }, { available: true }],
    [
      'signed out, so it offers Sign in',
      { status: 'signed-out', reason: SIGNED_OUT },
      { available: false, reason: SIGNED_OUT, signedOut: true, failure: 'not_signed_in' },
    ],
    [
      'on a free plan',
      { status: 'plan-required', reason: PAID_PLAN },
      { available: false, reason: PAID_PLAN, failure: 'unknown' },
    ],
    [
      'without its SDK',
      { status: 'missing', reason: NO_SDK },
      { available: false, reason: NO_SDK, failure: 'detection_error' },
    ],
  ] as const)('reports Cursor %s', async (_case, check, expected) => {
    findCursor.mockResolvedValue(check);
    await expect(caller(CURSOR_ON).detect({ type: 'cursor' })).resolves.toEqual(expected);
  });

  it('finds a signed-in Cursor on Linux too', async () => {
    await expect(caller(CURSOR_ON, 'linux').detect({ type: 'cursor' })).resolves.toEqual({
      available: true,
    });
  });

  it('connects one Cursor per device once it is signed in, with no stored sign-in', async () => {
    findCursor.mockResolvedValue({ status: 'signed-out', reason: SIGNED_OUT });
    await expect(caller(CURSOR_ON).connect({ type: 'cursor' })).rejects.toThrow(SIGNED_OUT);
    expect(rows()).toEqual([]);

    findCursor.mockResolvedValue({ status: 'ready' });
    await caller(CURSOR_ON).connect({ type: 'cursor' });
    expect(rows()).toEqual([
      expect.objectContaining({
        type: 'cursor',
        accountLabel: 'Cursor',
        source: 'cursor-passthrough',
        oauthToken: null,
      }),
    ]);
  });

  it("signs in through Cursor's own sign-in, for Cursor only, and says only whether it finished", async () => {
    await expect(caller(CURSOR_ON).signIn({ type: 'cursor' })).resolves.toBeUndefined();
    signInCursor.mockResolvedValue('stopped');
    await expect(caller(CURSOR_ON).signIn({ type: 'cursor' })).rejects.toThrow(
      "Cursor's sign-in didn't finish. Try again.",
    );
    expect(analytics.trackAccountConnectFailed).toHaveBeenCalledExactlyOnceWith({
      provider: 'cursor',
      reason: 'cancelled',
    });
    await expect(
      caller({ ...CURSOR_ON, ...COPILOT_ON }).signIn({ type: 'copilot' }),
    ).rejects.toThrow(NOT_AVAILABLE);
    await expect(caller().signIn({ type: 'cursor' })).rejects.toThrow(NOT_AVAILABLE);
    expect(signInCursor).toHaveBeenCalledTimes(2);
  });

  it("signs in through Claude's own sign-in on macOS and Linux, and cancels it", async () => {
    await expect(caller().signIn({ type: 'claude-code' })).resolves.toBeUndefined();
    signInClaude.mockResolvedValue('stopped');
    await expect(caller({}, 'linux').signIn({ type: 'claude-code' })).rejects.toThrow(
      "Claude's sign-in didn't finish. Try again.",
    );
    await expect(caller({}, 'win32').signIn({ type: 'claude-code' })).rejects.toThrow(
      NOT_AVAILABLE,
    );
    expect(signInClaude).toHaveBeenCalledTimes(2);
    // Only the unfinished sign-in counts; Windows cannot sign in here, which is not a failed attempt
    expect(analytics.trackAccountConnectFailed).toHaveBeenCalledExactlyOnceWith({
      provider: 'claude-code',
      reason: 'cancelled',
    });

    await caller().cancelSignIn({ type: 'cursor' });
    expect(cancelClaude).not.toHaveBeenCalled();
    await caller().cancelSignIn({ type: 'claude-code' });
    expect(cancelClaude).toHaveBeenCalledOnce();
    expect(cancelCodex).not.toHaveBeenCalled();
    expect(rows()).toEqual([]);
  });

  it("signs in to ChatGPT through Codex's own sign-in on macOS and Linux, and cancels it", async () => {
    await expect(caller(CODEX_ON).signIn({ type: 'codex' })).resolves.toBeUndefined();
    signInCodex.mockResolvedValue('stopped');
    await expect(caller(CODEX_ON, 'linux').signIn({ type: 'codex' })).rejects.toThrow(
      "ChatGPT's sign-in didn't finish. Try again.",
    );
    await expect(caller(CODEX_ON, 'win32').signIn({ type: 'codex' })).rejects.toThrow(
      NOT_AVAILABLE,
    );
    await expect(caller({}).signIn({ type: 'codex' })).rejects.toThrow(NOT_AVAILABLE);
    expect(signInCodex).toHaveBeenCalledTimes(2);
    expect(analytics.trackAccountConnectFailed).toHaveBeenCalledExactlyOnceWith({
      provider: 'codex',
      reason: 'cancelled',
    });

    await caller(CODEX_ON).cancelSignIn({ type: 'codex' });
    expect(cancelCodex).toHaveBeenCalledOnce();
    expect(cancelClaude).not.toHaveBeenCalled();
    expect(rows()).toEqual([]);
  });

  it.each([
    ['claude-code', ON, signInClaude],
    ['codex', CODEX_ON, signInCodex],
    ['cursor', CURSOR_ON, signInCursor],
  ] as const)(
    'records a %s sign-in that could not start as a damaged install, not a cancel',
    async (type, flags, signIn) => {
      signIn.mockResolvedValue('unavailable');
      await expect(caller(flags).signIn({ type })).rejects.toThrow("didn't finish");
      signIn.mockResolvedValue('failed');
      await expect(caller(flags).signIn({ type })).rejects.toThrow("didn't finish");
      expect(vi.mocked(analytics.trackAccountConnectFailed).mock.calls).toEqual([
        [{ provider: type, reason: 'detection_error' }],
        [{ provider: type, reason: 'unknown' }],
      ]);
    },
  );

  it('lists the models each agent last reported, or none before it has run', async () => {
    await expect(caller().models({ type: 'opencode' })).resolves.toEqual([
      { id: 'opencode/big-pickle', name: 'Big Pickle' },
    ]);
    await expect(caller().models({ type: 'copilot' })).resolves.toEqual(COPILOT_MODELS);
    await expect(caller().models({ type: 'cursor' })).resolves.toEqual(CURSOR_MODELS);
    await expect(caller().models({ type: 'grok' })).resolves.toEqual([]);
  });

  it('finds the OpenAI login Codex keeps on this computer', async () => {
    await expect(caller(CODEX_ON).detect({ type: 'codex' })).resolves.toEqual({
      available: true,
      email: 'me@openai.example',
      sourcePath: 'codex-passthrough://local',
    });
    detectCodex.mockResolvedValue({
      available: false,
      hint: 'No login here.',
      failure: 'not_signed_in',
    });
    await expect(caller(CODEX_ON).detect({ type: 'codex' })).resolves.toEqual({
      available: false,
      reason: 'No login here.',
      failure: 'not_signed_in',
    });
    expect(analytics.trackDetectionFailure).toHaveBeenCalledWith('codex', 'not_signed_in');
  });

  it('connects one OpenAI login per device, labelled by the user, with no stored token', async () => {
    await caller(CODEX_ON).connect({ type: 'codex', accountLabel: 'My Codex' });
    const [connected] = rows();
    expect(connected).toMatchObject({
      type: 'codex',
      accountLabel: 'My Codex',
      oauthToken: null,
      source: 'codex-passthrough',
      sourcePath: 'codex-passthrough://local',
      expectedEmail: 'me@openai.example',
      isDefault: true,
    });
    expect(analytics.trackAccountConnect).toHaveBeenCalledWith(
      { provider: 'codex', kind: 'passthrough' },
      expect.any(Function),
    );

    detectCodex.mockResolvedValue({ available: true, displayName: 'OpenAI' });
    await expect(
      caller(CODEX_ON).connect({ type: 'codex', accountLabel: 'Renamed' }),
    ).resolves.toEqual({ accountId: connected?.id, status: 'updated' });
    expect(rows()).toEqual([
      expect.objectContaining({ accountLabel: 'Renamed', expectedEmail: null }),
    ]);
  });

  it('refuses an OpenAI connect when Codex has no login here', async () => {
    detectCodex.mockResolvedValue({ available: false });
    await expect(caller(CODEX_ON).connect({ type: 'codex', accountLabel: 'x' })).rejects.toThrow(
      "Frink didn't find a ChatGPT login on this computer.",
    );
    expect(rows()).toEqual([]);
  });
});
