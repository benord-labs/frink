import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import log from 'electron-log';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setHomeTools } from '../../bot/home/registry';
import { claudeVersionSupportsUltra } from '../../claude';
import { getClaudeCodeTokenById } from '../../credentials';
import { listLinkedProjects } from '../../db/repos/chat-linked-projects';
import { getChatWithProjectAccount } from '../../db/repos/chats';
import { getFlowBriefingForSubChat } from '../../db/repos/tasks';
import type { Project } from '../../db/schema';
import { getMultiProjectContext } from '../../multi-project-prompt';
import * as toolValidation from '../../permissions/tool-validation';
import {
  __resetSessionsForTest,
  getSession,
  retireRetainedSessions,
} from '../claude-session-registry';
import { hasWakeHold, releaseWakeHold } from '../claude-wake-hold';
import * as socketClient from '../client';
import { abortActiveExecutionsForSubChats } from '../executor';
import * as runtimeGate from '../runtime-gate';
import { userPromptSubmitReminder } from '../test-utils';
import { mockQuery, never } from './claude-query-fake';
import { flowDriven, RUNNING_TASK, TURN_END } from './claude-turn-bindings';
import { answeringCli, replies } from './claude-warm-session';
import type { ExecutorPermissionHarness } from './executor-codex-permissions';
import { gitAsTestUser as git } from '../../test-utils/git-as-test-user';

type WarmSessionGuardHarness = Pick<
  ExecutorPermissionHarness,
  'basePayload' | 'handleRemoteExecute'
> & { claudeQueryMock: ReturnType<typeof vi.fn> };
type Payload = Parameters<WarmSessionGuardHarness['handleRemoteExecute']>[0];

let payload: WarmSessionGuardHarness['basePayload'];

/** This chat's `[Claude Session]` lines of one kind, e.g. `claim` → `hit` / `miss:<reason>`. */
const sessionLines = (kind: 'claim' | 'retire') =>
  vi
    .mocked(log.info)
    .mock.calls.map(([line]) => String(line))
    .filter((line) => line.startsWith(`[Claude Session] ${kind} sub=${payload.subChatId} `))
    .map((line) => line.split(' ').at(-1));

type PreToolUse = (input: object, toolUseId: string) => Promise<object>;
/** A plan turn as the CLI plays it: the model calls ExitPlanMode, which its PreToolUse hook sees. */
const submitPlan = async (options: object) => {
  const hooks = (options as { hooks: { PreToolUse: Array<{ hooks: PreToolUse[] }> } }).hooks;
  const tool = { hook_event_name: 'PreToolUse', tool_name: 'ExitPlanMode', tool_input: {} };
  return hooks.PreToolUse[0].hooks[0](tool, 'exit-plan-1');
};
const exitPlanCall = {
  chunks: [
    {
      type: 'tool-input-available',
      toolCallId: 'exit-plan-1',
      toolName: 'ExitPlanMode',
      input: {},
    },
  ],
};

/** Registers the cases proving a warm Claude session runs a turn under the same guards as a
 * freshly spawned one: the runtime slot, the permission-mode reconcile and credential sweeps. */
export function registerClaudeWarmSessionGuardTests(harness: WarmSessionGuardHarness): void {
  const { claudeQueryMock } = harness;
  const send = (message: string, overrides: Partial<Payload> = {}) =>
    harness.handleRemoteExecute({ ...payload, message, ...overrides });

  describe('warm Claude session guards', () => {
    beforeEach(() => {
      payload = { ...harness.basePayload, subChatId: randomUUID() };
    });
    afterEach(() => {
      releaseWakeHold(payload.subChatId, 'test cleanup');
      __resetSessionsForTest();
    });
    registerPlanApprovalReuseTests(claudeQueryMock, send);
    registerAutoMemorySpawnTests(claudeQueryMock, send);
    registerAutoModeRulesSpawnTest(claudeQueryMock, send);
    registerBriefingRecreateTests(claudeQueryMock, send);
    registerLinkChangeTest(claudeQueryMock, send);
    registerLiveSettingsTests(claudeQueryMock, send);

    it('Ultra spawns with the ultracode setting at any effort, and toggling it applies live', async () => {
      const first = mockQuery(claudeQueryMock, answeringCli());
      const spawned = (call: number) => claudeQueryMock.mock.calls[call]?.[0]?.options;

      await send('first', { settings: { effort: 'low', ultra: true } });
      await send('second', { sessionId: 'sess-held', settings: { effort: 'xhigh' } });

      expect(spawned(0)?.settings).toMatchObject({ ultracode: true });
      expect(spawned(0)?.settingSources).toEqual(['project', 'user', 'local']);
      expect(sessionLines('claim')).toEqual(['miss:none', 'hit']);
      expect(claudeQueryMock).toHaveBeenCalledTimes(1);
      expect(first.applyFlagSettings.mock.calls).toEqual([
        [{ effortLevel: 'xhigh', ultracode: null }],
      ]);
    });

    it('a flow-driven turn never spawns Ultra', async () => {
      mockQuery(claudeQueryMock, answeringCli());
      flowDriven();
      await send('flow turn', { settings: { effort: 'xhigh', ultra: true } });
      expect(claudeQueryMock.mock.calls[0]?.[0]?.options.effort).toBe('xhigh');
      expect(claudeQueryMock.mock.calls[0]?.[0]?.options.settings.ultracode).toBeUndefined();
    });

    it('a bundled CLI too old for Ultra at any effort never spawns or live-applies it', async () => {
      const warm = mockQuery(claudeQueryMock, answeringCli());
      vi.mocked(claudeVersionSupportsUltra).mockReturnValue(false);
      await send('first', { settings: { effort: 'low', ultra: true } });
      await send('second', { sessionId: 'sess-held', settings: { effort: 'low', ultra: true } });
      vi.mocked(claudeVersionSupportsUltra).mockReturnValue(true);
      expect(claudeQueryMock.mock.calls[0]?.[0]?.options.settings.ultracode).toBeUndefined();
      expect(warm.applyFlagSettings).not.toHaveBeenCalledWith({ ultracode: true });
    });

    it('a warm-hit turn holds a Claude runtime slot until its settle, as a spawned turn does', async () => {
      mockQuery(claudeQueryMock, answeringCli());
      const releases: Array<ReturnType<typeof vi.fn>> = [];
      const acquire = vi.spyOn(runtimeGate, 'acquireRuntimeSlot').mockImplementation(async () => {
        const release = vi.fn();
        releases.push(release);
        return release;
      });
      try {
        await send('first');
        await send('second', { sessionId: 'sess-held' });

        expect(sessionLines('claim')).toEqual(['miss:none', 'hit']);
        expect(acquire.mock.calls).toEqual([['claude'], ['claude']]);
        for (const release of releases) expect(release).toHaveBeenCalledOnce();
      } finally {
        acquire.mockRestore();
      }
    });

    // Session files live in the sub-chat's own config dir, so no login owns the transcript.
    it('a swap to another Claude login respawns under it, resuming the same session', async () => {
      const first = mockQuery(claudeQueryMock, answeringCli());
      mockQuery(claudeQueryMock, answeringCli());
      const spawned = (call: number) => claudeQueryMock.mock.calls[call]?.[0]?.options;
      await send('first');
      vi.mocked(getChatWithProjectAccount).mockResolvedValueOnce({
        chat: {},
        account: { id: 'claude-work', label: 'Work' },
      } as never);
      vi.mocked(getClaudeCodeTokenById).mockResolvedValueOnce({
        token: 'sk-ant-api03-work',
        isApiKey: true,
        type: 'claude-code',
        label: 'Work',
      });

      await send('second', { sessionId: 'sess-held' });

      expect(sessionLines('claim')).toEqual(['miss:none', 'miss:key-mismatch:credential']);
      expect(first.close).toHaveBeenCalledOnce();
      expect(spawned(1)?.resume).toBe('sess-held');
      expect(spawned(1)?.env.CLAUDE_CONFIG_DIR).toBe(spawned(0)?.env.CLAUDE_CONFIG_DIR);
    });

    it('a refused permission-mode reconcile retires the claimed CLI and reruns on a fresh one', async () => {
      const warm = mockQuery(claudeQueryMock, answeringCli());
      mockQuery(claudeQueryMock, answeringCli());
      await send('first');
      warm.setPermissionMode.mockRejectedValueOnce(new Error('setter refused'));

      await send('second', { sessionId: 'sess-held' });

      expect(sessionLines('retire')).toEqual(['reason=setter-rejected']);
      expect(warm.close).toHaveBeenCalledOnce();
      expect(claudeQueryMock).toHaveBeenCalledTimes(2);
      expect(replies()).toEqual(['reply 1', 'reply 1']);
      expect(socketClient.sendErrorDirect).not.toHaveBeenCalled();
    });

    it('a claimed CLI that starts a turn of its own mid-reconcile is retired once, for that', async () => {
      let ownTurn = () => {};
      const warm = mockQuery(claudeQueryMock, async function* ({ prompt }) {
        await prompt.next();
        yield* TURN_END;
        await new Promise<void>((resolve) => (ownTurn = resolve));
        yield { type: 'assistant' };
        await never();
      });
      mockQuery(claudeQueryMock, answeringCli());
      await send('first');
      const closeStream = warm.close.getMockImplementation();
      // Like the SDK's Query, closing it rejects the pending control request.
      warm.setPermissionMode.mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            warm.close.mockImplementationOnce(() => {
              reject(new Error('Query closed before response received'));
              closeStream?.();
            });
            ownTurn();
          }),
      );

      await send('second', { sessionId: 'sess-held' });

      expect(sessionLines('retire')).toEqual(['reason=idle-activity-during-claim']);
      expect(warm.close).toHaveBeenCalledOnce();
      expect(replies()).toEqual(['reply 1']);
    });

    it('a reconcile refused because the turn was aborted is no setter rejection', async () => {
      const warm = mockQuery(claudeQueryMock, answeringCli());
      await send('first');
      let refuse: (err: Error) => void = () => {};
      warm.setPermissionMode.mockImplementationOnce(
        () => new Promise((_, reject) => void (refuse = reject)),
      );
      const claimed = send('second', { sessionId: 'sess-held' });
      await vi.waitFor(() => expect(warm.setPermissionMode).toHaveBeenCalled());

      abortActiveExecutionsForSubChats([payload.subChatId], 'chat deleted');
      refuse(new Error('query closed'));
      await claimed;

      expect(sessionLines('retire')).toEqual([]);
      expect(warm.close).toHaveBeenCalledOnce();
    });

    it('a follow-up adopts a held CLI a sweep skipped, which retires when that turn ends', async () => {
      const held = mockQuery(claudeQueryMock, async function* ({ prompt, stop }) {
        await prompt.next();
        await stop([RUNNING_TASK]);
        yield* TURN_END;
        if ((await prompt.next()).done) return;
        yield { chunks: [{ type: 'text-delta', id: 'h', delta: 'held reply' }] };
        await stop();
        yield* TURN_END;
        await never();
      });
      await send('run coverage and wait');
      expect(hasWakeHold(payload.subChatId)).toBe(true);

      retireRetainedSessions('credential-change');
      await send('follow-up', { sessionId: 'sess-held' });

      expect(claudeQueryMock).toHaveBeenCalledOnce();
      expect(replies()).toEqual(['held reply']);
      expect(sessionLines('retire')).toEqual(['reason=credential-change']);
      expect(held.close).toHaveBeenCalledOnce();
    });
  });
}

/** A claimed CLI is set to the turn's model and effort live, and re-set after a typed command. */
function registerLiveSettingsTests(
  claudeQueryMock: WarmSessionGuardHarness['claudeQueryMock'],
  send: (message: string, overrides?: Partial<Payload>) => Promise<void>,
): void {
  it('a changed model and effort run on the same CLI, set live before the push', async () => {
    const warm = mockQuery(claudeQueryMock, answeringCli());

    await send('first');
    await send('second', { sessionId: 'sess-held', settings: { model: 'opus', effort: 'low' } });

    expect(sessionLines('claim')).toEqual(['miss:none', 'hit']);
    expect(claudeQueryMock).toHaveBeenCalledTimes(1);
    expect(warm.setModel).toHaveBeenLastCalledWith(expect.stringContaining('opus'));
    expect(warm.applyFlagSettings).toHaveBeenLastCalledWith({ effortLevel: 'low' });
  });

  it('a typed command can change the model, so the send after it sets the model again', async () => {
    const warm = mockQuery(claudeQueryMock, answeringCli());
    const settings = { model: 'opus' };

    await send('first', { settings });
    await send('/model sonnet', { sessionId: 'sess-held', settings });
    await send('third', { sessionId: 'sess-held', settings });

    expect(sessionLines('claim')).toEqual(['miss:none', 'hit', 'hit']);
    expect(warm.setModel).toHaveBeenCalledOnce();
  });
}

/** A submitted plan's CLI is kept for its approval, unless background work is still running. */
function registerPlanApprovalReuseTests(
  claudeQueryMock: WarmSessionGuardHarness['claudeQueryMock'],
  send: (message: string, overrides?: Partial<Payload>) => Promise<void>,
): void {
  it('approving a submitted plan runs on the CLI that drafted it', async () => {
    let submission: object = {};
    const warm = mockQuery(claudeQueryMock, async function* ({ prompt, options }) {
      await prompt.next();
      yield exitPlanCall;
      submission = await submitPlan(options);
      yield* TURN_END;
      await prompt.next();
      yield { chunks: [{ type: 'text-delta', id: 'impl', delta: 'implementing' }] };
      yield* TURN_END;
      await never();
    });
    const mcp = { promptPrefix: '', dynamicChatMcpUrl: 'http://127.0.0.1:9/mcp' };
    vi.mocked(getMultiProjectContext).mockResolvedValueOnce(mcp).mockResolvedValueOnce(mcp);

    await send('plan it', { mode: 'plan' });
    await send('approved', { sessionId: 'sess-held' });

    // Submission denies ExitPlanMode, so the CLI stays in plan mode until the approval's switch.
    expect(submission).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } });
    expect(sessionLines('claim')).toEqual(['miss:none', 'hit']);
    expect(claudeQueryMock).toHaveBeenCalledOnce();
    expect(warm.interrupt).not.toHaveBeenCalled();
    expect(warm.setPermissionMode).toHaveBeenLastCalledWith('default');
    expect(replies()).toContain('implementing');
  });

  it('a submitted plan with background work still running is not kept', async () => {
    mockQuery(claudeQueryMock, async function* ({ prompt, options, stop }) {
      await prompt.next();
      yield exitPlanCall;
      await submitPlan(options);
      await stop([RUNNING_TASK]);
      yield* TURN_END;
      await never();
    });

    await send('plan it', { mode: 'plan' });

    expect(hasWakeHold(payload.subChatId)).toBe(false);
    expect(getSession(payload.subChatId)).toBeUndefined();
  });
}

type Send = (message: string, overrides?: Partial<Payload>) => Promise<void>;

/** Links are not spawn options: a link change keeps the warm CLI, and only the turn's note says so. */
function registerLinkChangeTest(
  claudeQueryMock: WarmSessionGuardHarness['claudeQueryMock'],
  send: Send,
): void {
  it('a new link runs on the same CLI, and the next turn is told of it', async () => {
    const told: Array<string | undefined> = [];
    mockQuery(claudeQueryMock, async function* ({ prompt, options }) {
      for (let n = 1; !(await prompt.next()).done; n += 1) {
        told.push(await userPromptSubmitReminder({ options }));
        yield { chunks: [{ type: 'text-delta', id: `t${n}`, delta: `reply ${n}` }] };
        yield* TURN_END;
      }
    });
    // SAFETY: the executor reads only the chat's id, task, worktree and branch, and its account.
    const chat = { chat: { id: payload.chatId }, account: null } as never;
    vi.mocked(getChatWithProjectAccount).mockResolvedValueOnce(chat).mockResolvedValueOnce(chat);
    // SAFETY: the chat's workspace reads only each linked project's name and path.
    const lib = { name: 'lib', path: '/workspace/lib' } as Project;
    vi.mocked(listLinkedProjects).mockReturnValueOnce([]).mockReturnValueOnce([lib]);

    await send('first');
    await send('second', { sessionId: 'sess-held' });

    expect(sessionLines('claim')).toEqual(['miss:none', 'hit']);
    expect(claudeQueryMock).toHaveBeenCalledOnce();
    expect(told[0] ?? '').not.toContain('Projects linked to this chat');
    expect(told[1]).toContain('Projects linked to this chat (');
    expect(told[1]).toContain('lib — /workspace/lib.');
  });
}

/** One turn from a new chat running in `cwd`; returns its CLI's spawn options. */
async function sendFromChatIn(
  claudeQueryMock: WarmSessionGuardHarness['claudeQueryMock'],
  send: Send,
  cwd: string,
  subChatId = randomUUID(),
) {
  // SAFETY: the executor reads only the chat's worktreePath and taskId from this row.
  const row = { chat: { worktreePath: cwd, taskId: null }, account: null } as Awaited<
    ReturnType<typeof getChatWithProjectAccount>
  >;
  vi.mocked(getChatWithProjectAccount).mockResolvedValue(row);
  mockQuery(claudeQueryMock, answeringCli());
  await send('hi', { subChatId });
  return claudeQueryMock.mock.calls.at(-1)?.[0]?.options;
}

/** Every chat of a project spawns on the project's one auto-memory folder, the one Claude Code uses
 * outside Frink, whichever chat or worktree it runs in. */
function registerAutoMemorySpawnTests(
  claudeQueryMock: WarmSessionGuardHarness['claudeQueryMock'],
  send: Send,
): void {
  it("two chats, one in a worktree, spawn on the root project's shared memory folder", async () => {
    const tmpRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'frink-memory-')));
    try {
      const repo = path.join(tmpRoot, 'repo');
      git(tmpRoot, 'init', '-q', repo);
      git(repo, 'commit', '-q', '--allow-empty', '-m', 'init');
      const worktree = path.join(tmpRoot, 'worktrees', 'feature');
      git(repo, 'worktree', 'add', '-q', worktree);
      const projectSlug = repo.replace(/[^a-zA-Z0-9]/g, '-');
      const home = process.env.FRINK_HOME ?? '';
      const projectMemory = path.join(home, '.claude', 'projects', projectSlug, 'memory');

      const inCheckout = await sendFromChatIn(claudeQueryMock, send, repo);
      const inWorktree = await sendFromChatIn(claudeQueryMock, send, worktree);

      expect(inCheckout?.env.CLAUDE_CONFIG_DIR).not.toBe(inWorktree?.env.CLAUDE_CONFIG_DIR);
      expect(inCheckout?.settings.autoMemoryDirectory).toBe(projectMemory);
      expect(inWorktree?.settings.autoMemoryDirectory).toBe(projectMemory);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("the bot's own chat has none of it, as its owner sees all that one remembers", async () => {
    const subChatId = randomUUID();
    const none = { heard: () => {}, call: () => null, shownAbove: () => null, limit: () => null };
    setHomeTools({ subChatId, prompt: () => '', tools: [], ...none });
    const spawned = await sendFromChatIn(claudeQueryMock, send, os.tmpdir(), subChatId);
    setHomeTools(null);
    expect(spawned?.settings.autoMemoryEnabled).toBe(false);
    expect(spawned?.settings).not.toHaveProperty('autoMemoryDirectory');
  });

  it('a chat in a Frink-managed worktree reads project config from the root checkout', async () => {
    const tmpRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'frink-config-')));
    try {
      const repo = path.join(tmpRoot, 'repo');
      git(tmpRoot, 'init', '-q', repo);
      git(repo, 'commit', '-q', '--allow-empty', '-m', 'init');
      const worktree = path.join(tmpRoot, 'worktrees', 'feature');
      git(repo, 'worktree', 'add', '-q', worktree);
      vi.spyOn(toolValidation, 'resolvePermissionProjectPath').mockImplementation((p) =>
        p === worktree ? repo : p,
      );

      const inCheckout = await sendFromChatIn(claudeQueryMock, send, repo);
      const inWorktree = await sendFromChatIn(claudeQueryMock, send, worktree);

      expect(inCheckout?.projectConfigRoot).toBeUndefined();
      expect(inWorktree?.cwd).toBe(worktree);
      expect(inWorktree?.projectConfigRoot).toBe(repo);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
}

/** The user's own Auto mode rules, which the chat's config dir hides, reach every chat's CLI. */
function registerAutoModeRulesSpawnTest(
  claudeQueryMock: WarmSessionGuardHarness['claudeQueryMock'],
  send: Send,
): void {
  it("spawns with the user's own Auto mode rules beside the other carried settings", async () => {
    const file = path.join(process.env.FRINK_HOME ?? '', '.claude', 'settings.json');
    // The executor suite stubs fs.mkdirSync, so the fake home's folder is made through fs.promises.
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ autoMode: { soft_deny: ['Never drop tables'] } }));
    try {
      const spawned = await sendFromChatIn(claudeQueryMock, send, os.tmpdir());

      expect(spawned?.settings.autoMode).toEqual({ soft_deny: ['$defaults', 'Never drop tables'] });
      expect(spawned?.settings.autoMemoryDirectory).toEqual(expect.any(String));
    } finally {
      fs.rmSync(file, { force: true });
    }
  });
}

/** A changed system-prompt append reaches the resumed conversation, not just a recreated CLI. */
function registerBriefingRecreateTests(
  claudeQueryMock: WarmSessionGuardHarness['claudeQueryMock'],
  send: Send,
): void {
  // A chat held warm before its Flow began must recreate on the briefing, and the resumed CLI must
  // render it un-recorded, or the SDK replays the first request's briefing-less prompt.
  it('a Flow Briefing arriving mid-chat recreates the CLI, resuming with the briefing un-recorded', async () => {
    const first = mockQuery(claudeQueryMock, answeringCli());
    mockQuery(claudeQueryMock, answeringCli());
    const spawned = (call: number) => claudeQueryMock.mock.calls[call]?.[0]?.options;

    await send('first');
    vi.mocked(getFlowBriefingForSubChat).mockResolvedValueOnce('PRD: use strict mode');
    await send('second', { sessionId: 'sess-held' });

    expect(spawned(0)?.systemPrompt).toMatchObject({
      snapshot: false,
      excludeDynamicSections: true,
    });
    expect(spawned(0)?.systemPrompt.append).not.toContain('## Flow Briefing');
    expect(sessionLines('claim')).toEqual(['miss:none', 'miss:key-mismatch:systemPrompt']);
    expect(first.close).toHaveBeenCalledOnce();
    expect(spawned(1)?.resume).toBe('sess-held');
    expect(spawned(1)?.systemPrompt).toMatchObject({
      snapshot: false,
      append: expect.stringContaining('## Flow Briefing\n\nPRD: use strict mode'),
    });
  });
}
