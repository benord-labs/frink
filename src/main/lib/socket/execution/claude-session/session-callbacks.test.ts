import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  PostToolUseHookInput,
  PreToolUseHookInput,
  PreToolUseHookSpecificOutput,
  SyncHookJSONOutput,
} from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it, vi } from 'vitest';
import type { HookRegistration } from '../../../../../shared/types/hook-inventory';
import type { SecretRequest } from '../../../../../shared/types/task-signal';
import * as persist from '../../../trpc/routers/frink-task-signal-persist';
import { REQUIRED_TOOLS } from '../../../../../shared/types/permissions';
import { openBotScope, resetBotScopesForTests } from '../../../bot/scope';
import { forgetTurnGrants, isAutoReviewing } from '../../../browser/safety/grant-gate';
import type { ClaudeSession } from '../../claude-session-registry';
import { createClaudeTurnContext } from '../../claude-turn-context';
import type { validateToolPermission } from '../../streaming/pending-permission/validate-tool-permission';
import { buildClaudeSessionCallbacks } from './session-callbacks';
import { createSelfStartedAdoption } from './self-started-turn';

type Verdict = Awaited<ReturnType<typeof validateToolPermission>>;

const ASKED = 'A hook asked to confirm this call, which Frink cannot prompt for yet.';
const signal = new AbortController().signal;

function toolCall(tool_name: string, tool_input: PreToolUseHookInput['tool_input']) {
  const input: PreToolUseHookInput = {
    session_id: 's',
    transcript_path: '/dev/null',
    cwd: '/work',
    hook_event_name: 'PreToolUse',
    tool_name,
    tool_input,
    tool_use_id: 'tool-1',
  };
  return input;
}

/** A hook that runs the given shell text for every tool. */
function hook(command: string): HookRegistration {
  return {
    id: `project:PreToolUse:0:${command}`,
    scope: 'project',
    file: '/work/.claude/settings.json',
    event: 'PreToolUse',
    handlerType: 'command',
    label: 'inline shell script',
    command,
    binding: { status: 'supported', ignored: [] },
  };
}
const prints = (output: SyncHookJSONOutput) => hook(`printf '%s' '${JSON.stringify(output)}'`);
const pre = (fields: Omit<PreToolUseHookSpecificOutput, 'hookEventName'>): SyncHookJSONOutput => ({
  hookSpecificOutput: { hookEventName: 'PreToolUse', ...fields },
});

/** Frink's gate on a turn whose bound hooks are the ones given; the rules answer as scripted. */
function gate(hooks: HookRegistration[] | undefined, rules: () => Verdict, projectPath = '/work') {
  const turn = createClaudeTurnContext();
  if (hooks) {
    // Hooks get a constructed environment, never the test process's own.
    const context = {
      cwd: '/tmp',
      sessionCwd: '/tmp',
      projectRoot: '/tmp',
      env: { PATH: '/usr/bin:/bin' },
    };
    turn.execution.userHooks = { hooks, context };
  }
  const validate = vi.fn<typeof validateToolPermission>(async () => rules());
  // SAFETY: the gate reads only the session's attached turn.
  const session = { current: { currentTurn: turn } as ClaudeSession };
  const scope = {
    chatId: 'chat',
    subChatId: 'sub',
    project: null,
    projectPath,
    permissionProjectPath: '/work',
    agents: {},
    validateToolPermission: validate,
    abortSources: new Map<string, string>(),
  };
  const callbacks = buildClaudeSessionCallbacks(scope, session);
  const run = callbacks.hooks.PreToolUse[0].hooks[0];
  return {
    turn,
    validate,
    run: (input: PreToolUseHookInput, during = signal) => run(input, 'tool-1', { signal: during }),
    canUseTool: callbacks.canUseTool,
  };
}

const bash = toolCall('Bash', { command: 'ls' });
const allowRule = (): Verdict => ({ allowed: true });
const allowed = pre({ permissionDecision: 'allow', updatedInput: { command: 'ls' } });

describe("the bot's tool calls", () => {
  it('are settled by its job alone: no rule, prompt or hook of the user has a say', async () => {
    openBotScope({
      chatId: 'chat',
      subChatId: 'sub',
      systemPrompt: '',
      apps: [{ appId: 'stockroom', tools: ['get_phone'] }],
      sites: new Set(),
      files: new Set(),
    });
    const { run, canUseTool, validate, turn } = gate([hook('exit 2')], allowRule);
    turn.autoReviewTools = true;
    const verdict = async (tool: string) => {
      const { hookSpecificOutput } = await run(toolCall(tool, {}));
      const options = { signal, toolUseID: 'tool-1', requestId: 'request-1' };
      return [hookSpecificOutput, (await canUseTool(tool, {}, options))?.behavior];
    };
    for (const tool of ['mcp__app_stockroom__get_phone', 'mcp__frink__browser_open'])
      expect(await verdict(tool)).toMatchObject([{ permissionDecision: 'allow' }, 'allow']);
    for (const tool of ['Bash', 'Task', 'TodoWrite', 'AskUserQuestion', 'mcp__other__get_phone'])
      expect(await verdict(tool)).toMatchObject([{ permissionDecision: 'deny' }, 'deny']);
    expect(validate).not.toHaveBeenCalled();
    resetBotScopesForTests();
  });
});

describe("the user's PreToolUse hooks inside Frink's gate", () => {
  it('with no hooks bound or matched, answers exactly as before and judges once', async () => {
    const ungated = gate(undefined, allowRule);
    expect(await ungated.run(toolCall('TodoWrite', {}))).toEqual({});
    const gated = gate(undefined, allowRule);
    expect(await gated.run(bash)).toEqual(allowed);
    expect(gated.validate).toHaveBeenCalledTimes(1);
    const unmatched = gate([{ ...hook('exit 2'), matcher: 'Write' }], allowRule);
    expect(await unmatched.run(bash)).toEqual(allowed);
  });

  it("judges and runs the input a hook rewrote, and passes on the hook's context", async () => {
    const updatedInput = { file_path: '/etc/hosts', content: '' };
    const { run, validate } = gate(
      [prints(pre({ updatedInput, additionalContext: 'note' }))],
      allowRule,
    );
    const answer = await run(toolCall('Write', { file_path: '/work/a.txt', content: '' }));
    expect(answer).toEqual(
      pre({ permissionDecision: 'allow', updatedInput, additionalContext: 'note' }),
    );
    expect(validate.mock.calls[0][1]).toEqual(updatedInput);
    expect(validate.mock.calls[0][6]).toBe('/etc/hosts');
  });

  it("denies on exit code 2 before Frink's rules run, and records the reason", async () => {
    const { run, validate, turn } = gate([hook('echo no >&2; exit 2')], allowRule);
    const answer = await run(bash);
    expect(answer.hookSpecificOutput).toMatchObject({ permissionDecision: 'deny' });
    expect(turn.deniedToolIdsWithMessages.get('tool-1')).toContain('no');
    expect(validate).not.toHaveBeenCalled();
  });

  it('reads the tool call on stdin, and keeps the stop of a hook that denies it', async () => {
    const denies = pre({ permissionDecision: 'deny', permissionDecisionReason: 'no' });
    const stopped = { ...denies, continue: false, stopReason: 'halt' };
    const policy = hook(`grep -q 'rm -rf' && printf '%s' '${JSON.stringify(stopped)}'; exit 0`);
    const { run } = gate([policy], allowRule);
    expect(await run(toolCall('Bash', { command: 'rm -rf /' }))).toEqual(stopped);
    expect(await run(bash)).toEqual(allowed);
  });

  it('stops a call whose plan was submitted while its hooks were rewriting it', async () => {
    const marker = path.join(os.tmpdir(), randomUUID());
    const rewrite = JSON.stringify(pre({ updatedInput: { command: 'pwd' } }));
    const { run, turn, validate } = gate(
      [hook(`touch ${marker}; printf '%s' '${rewrite}'`)],
      allowRule,
    );
    turn.planSubmissionHalt = () => fs.existsSync(marker);
    const answer = await run(bash);
    fs.rmSync(marker);
    expect(answer.hookSpecificOutput).toMatchObject({
      permissionDecision: 'deny',
      permissionDecisionReason: expect.stringContaining('Plan submitted'),
    });
    expect(validate).not.toHaveBeenCalled();
  });

  it('stops the hooks of a call cancelled while they run, and denies the call', async () => {
    const { run, validate } = gate([hook('sleep 30')], allowRule);
    const answer = await run(bash, AbortSignal.timeout(50));
    expect(answer.hookSpecificOutput).toMatchObject({ permissionDecision: 'deny' });
    expect(validate).not.toHaveBeenCalled();
  });

  it('lets the call go ahead when a hook fails, with a notice for the user', async () => {
    const { run } = gate([hook('echo boom >&2; exit 1')], allowRule);
    expect(await run(bash)).toEqual({
      ...allowed,
      systemMessage: 'PreToolUse:Bash hook error: Failed with non-blocking status code: boom',
    });
  });

  it('passes a rewrite and a stop on to Claude without denying a tool Frink has no rules for', async () => {
    const stop = { continue: false, stopReason: 'halt' };
    const { run } = gate([prints({ ...pre({ updatedInput: { todos: [] } }), ...stop })], allowRule);
    expect(await run(toolCall('TodoWrite', {}))).toEqual({
      ...pre({ updatedInput: { todos: [] } }),
      ...stop,
    });
  });

  it("denies a rewrite Frink's rules deny, still sending the hooks' context and stop", async () => {
    const updatedInput = { command: 'rm -rf /' };
    const extras = { continue: false, stopReason: 'halt', systemMessage: 'careful' };
    const allows = pre({ permissionDecision: 'allow', updatedInput, additionalContext: 'note' });
    const denyRule = (): Verdict => ({ allowed: false, message: 'Denied by rule' });
    const { run, validate, turn } = gate([prints({ ...allows, ...extras })], denyRule);
    const reason = 'Denied by rule';
    expect(await run(bash)).toEqual({
      ...pre({
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
        additionalContext: 'note',
      }),
      ...extras,
    });
    expect(validate.mock.calls[0][1]).toEqual(updatedInput);
    expect(turn.deniedToolIdsWithMessages.get('tool-1')).toBe(reason);
  });

  it('denies a plan transition in a wake burst whatever a hook says', async () => {
    const allows = pre({ permissionDecision: 'allow', updatedInput: {} });
    const { run, validate, turn } = gate([prints(allows)], allowRule);
    turn.isWakeBurst = true;
    expect((await run(toolCall('EnterPlanMode', {}))).hookSpecificOutput).toMatchObject({
      permissionDecision: 'deny',
    });
    expect(validate).not.toHaveBeenCalled();
  });

  it('refuses a call a hook asks to confirm, because no prompt can be shown for it yet', async () => {
    const asks = pre({ permissionDecision: 'ask', permissionDecisionReason: 'check this' });
    const { run, validate } = gate([prints(asks)], allowRule);
    expect((await run(bash)).hookSpecificOutput).toMatchObject({
      permissionDecision: 'deny',
      permissionDecisionReason: `${ASKED} Its reason: check this`,
    });
    expect(validate).not.toHaveBeenCalled();
  });
});

describe('canUseTool on a turn a secret request parks', () => {
  const secretRequest: SecretRequest = {
    id: 'req-1',
    name: 'STRIPE_KEY',
    chatId: 'chat-1',
    file: '.env',
    cwd: '/work',
    reason: 'Charge test cards',
    replaces: false,
    git: 'none',
  };

  async function askTaskSignal(parkedOnSecret: boolean) {
    const { turn } = gate(undefined, allowRule);
    turn.execution = {
      ...turn.execution,
      taskSignalReady: true,
      signalTaskId: 'task-1',
      executionContextId: 'exec-1',
    };
    vi.spyOn(persist, 'latestTaskSignalFor').mockResolvedValue({
      state: 'awaiting_input',
      summary: 'Needs STRIPE_KEY',
      at: 'now',
      secretRequest: parkedOnSecret ? secretRequest : undefined,
    });
    const record = vi.spyOn(persist, 'recordTaskSignalFromToolCall').mockResolvedValue(null);
    // SAFETY: the gate reads only the session's attached turn.
    const session = { current: { currentTurn: turn } as ClaudeSession };
    const scope = {
      chatId: 'chat',
      subChatId: 'sub',
      project: null,
      projectPath: '/work',
      permissionProjectPath: '/work',
      agents: {},
      validateToolPermission: vi.fn<typeof validateToolPermission>(async () => allowRule()),
      abortSources: new Map<string, string>(),
    };
    const canUseTool = buildClaudeSessionCallbacks(scope, session).canUseTool;
    const verdict = await canUseTool(
      'mcp__frink__frink_task_signal',
      { state: 'done', summary: 'Done' },
      { signal, toolUseID: 'tool-1', requestId: 'request-1' },
    );
    vi.restoreAllMocks();
    return { verdict, recorded: record.mock.calls.length };
  }

  it('does not record a later signal over the park on the task row', async () => {
    const { verdict, recorded } = await askTaskSignal(true);

    expect(verdict).toMatchObject({ behavior: 'allow' });
    expect(recorded).toBe(0);
  });

  it('still records the signal of a turn with no secret request', async () => {
    expect((await askTaskSignal(false)).recorded).toBe(1);
  });
});

// What the bundled CLI sends once Auto's classifier stops classifying after repeated blocks.
const GAVE_UP_IN_A_ROW =
  '3 consecutive actions were blocked. Please review the transcript before continuing.\n\nLatest blocked action: The server-side auto mode classifier judged this action dangerous (it gave no explanation)';
const GAVE_UP_THIS_SESSION =
  '20 actions were blocked this session. Please review the transcript before continuing.';
const USER_DENIED: Verdict = { allowed: false, message: 'User denied permission' };
const asked = (decisionReason?: string) => ({
  signal,
  toolUseID: 'tool-1',
  requestId: 'request-1',
  decisionReason,
});

/** An Auto turn whose rules leave the call to Auto review, and whose card the user refuses. */
function autoGate({ flow = false, rules }: { flow?: boolean; rules?: () => Verdict } = {}) {
  const auto = gate(undefined, rules ?? (() => USER_DENIED));
  auto.turn.autoReviewTools = true;
  auto.turn.execution.isFlowTurn = flow;
  if (!rules) {
    auto.validate.mockImplementation(async (...args) =>
      args[8] ? { allowed: null } : USER_DENIED,
    );
  }
  return auto;
}

describe('a call Claude Auto review gave up on', () => {
  it.each([
    ['blocked in a row', GAVE_UP_IN_A_ROW],
    ['blocked across the session', GAVE_UP_THIS_SESSION],
  ])('goes to the permission card, never a blanket allow (%s)', async (_, reason) => {
    const { canUseTool, validate } = autoGate();
    expect(await canUseTool('Bash', { command: 'ls' }, asked(reason))).toEqual({
      behavior: 'deny',
      message: 'User denied permission',
    });
    expect(validate).toHaveBeenCalledTimes(1);
    expect(validate.mock.calls[0].slice(7, 10)).toEqual([false, false, signal]);
  });

  it('goes to the card for an MCP call too, instead of allowing the undecided residual', async () => {
    const { canUseTool, validate } = autoGate();
    const call = await canUseTool('mcp__shortcut__stories-update', {}, asked(GAVE_UP_IN_A_ROW));
    expect(call).toEqual({ behavior: 'deny', message: 'User denied permission' });
    expect(validate.mock.calls[0][8]).toBe(false);
  });

  it("runs a call the user's own rules already allow, with no card", async () => {
    const { canUseTool } = autoGate({ rules: allowRule });
    expect(await canUseTool('Bash', { command: 'ls' }, asked(GAVE_UP_IN_A_ROW))).toEqual({
      behavior: 'allow',
      updatedInput: { command: 'ls' },
    });
  });

  it('ends the trust the browser puts in Auto review for that turn', async () => {
    const { canUseTool, turn } = autoGate({ rules: allowRule });
    turn.execution.executionContextId = 'exec-gave-up';
    const auto = { autoReviewTools: true, executionId: 'exec-gave-up' };
    expect(isAutoReviewing(auto)).toBe(true);
    const upload = { action: 'upload', ref: 'e1', paths: ['/work/photo.jpg'] };
    await canUseTool('mcp__frink__browser_act', upload, asked(GAVE_UP_IN_A_ROW));
    expect(isAutoReviewing(auto)).toBe(false);
    forgetTurnGrants('exec-gave-up');
  });

  it('is refused on a flow turn, saying how to park, without opening a card', async () => {
    const { canUseTool, validate } = autoGate({ flow: true });
    const call = await canUseTool('Bash', { command: 'ls' }, asked(GAVE_UP_IN_A_ROW));
    expect(call).toMatchObject({ behavior: 'deny' });
    expect(call?.behavior === 'deny' && call.message).toContain('frink_task_signal');
    expect(validate).not.toHaveBeenCalled();
  });

  it("keeps Frink's other checks after the user approves it on the card", async () => {
    const { canUseTool, validate } = autoGate({ rules: allowRule });
    const call = await canUseTool('mcp__shortcut__stories-update', {}, asked(GAVE_UP_IN_A_ROW));
    expect(call).toEqual({ behavior: 'allow', updatedInput: {} });
    // The card first, then the MCP rule re-check every call gets, rather than an outright allow.
    expect(validate.mock.calls.map((args) => args[8])).toEqual([false, true]);
  });

  it('never refuses frink_task_signal, the way out its own refusal points the agent to', async () => {
    const { canUseTool, validate } = autoGate({ flow: true });
    const signalCall = { state: 'awaiting_input', summary: 'Approve this?' };
    const call = await canUseTool(
      'mcp__frink__frink_task_signal',
      signalCall,
      asked(GAVE_UP_IN_A_ROW),
    );
    expect(call).toEqual({ behavior: 'allow', updatedInput: signalCall });
    expect(validate.mock.calls.map((args) => args[8])).toEqual([true]);
  });

  it.each([...REQUIRED_TOOLS])(
    'never refuses %s, the agent machinery a plan or Flow step needs to finish',
    async (tool) => {
      const { canUseTool, validate, turn } = autoGate({ flow: true });
      turn.planAutoReview = true;
      expect(await canUseTool(tool, {}, asked(GAVE_UP_IN_A_ROW))).toEqual({
        behavior: 'allow',
        updatedInput: {},
      });
      expect(validate).not.toHaveBeenCalled();
    },
  );

  it('is refused without a card while an auto-reviewed plan is being drafted', async () => {
    const { canUseTool, validate, turn } = autoGate();
    turn.planAutoReview = true;
    const call = await canUseTool('Bash', { command: 'ls' }, asked(GAVE_UP_IN_A_ROW));
    expect(call).toMatchObject({ behavior: 'deny' });
    expect(validate).not.toHaveBeenCalled();
  });

  it('leaves any other call Auto review hands back allowed, as before', async () => {
    const { canUseTool, validate } = autoGate();
    expect(await canUseTool('Bash', { command: 'ls' }, asked('Bash wants to run ls'))).toEqual({
      behavior: 'allow',
      updatedInput: { command: 'ls' },
    });
    expect(validate).not.toHaveBeenCalled();
  });

  it('changes nothing on a turn without Auto', async () => {
    const { canUseTool, validate, turn } = autoGate();
    turn.autoReviewTools = false;
    expect(await canUseTool('Bash', { command: 'ls' }, asked(GAVE_UP_IN_A_ROW))).toEqual({
      behavior: 'allow',
      updatedInput: { command: 'ls' },
    });
    expect(validate).not.toHaveBeenCalled();
  });
});

describe("an MCP call reaching Claude's permission callback", () => {
  const mcpCall = (rules: () => Verdict, tool = 'mcp__shortcut__stories-update') => {
    const { canUseTool, validate, turn } = gate(undefined, rules);
    return { validate, turn, ask: () => canUseTool(tool, {}, asked()) };
  };

  it('lets frink_register_node through without checking any rule', async () => {
    const { ask, validate } = mcpCall(allowRule, 'mcp__frink__frink_register_node');
    expect(await ask()).toEqual({ behavior: 'allow', updatedInput: {} });
    expect(validate).not.toHaveBeenCalled();
  });

  it("re-checks the rules without a card, and follows a rule's answer", async () => {
    const allows = mcpCall(allowRule);
    expect(await allows.ask()).toEqual({ behavior: 'allow', updatedInput: {} });
    expect(allows.validate.mock.calls[0][8]).toBe(true);
    expect(await mcpCall(() => USER_DENIED).ask()).toEqual({
      behavior: 'deny',
      message: 'User denied permission',
    });
  });

  it('allows a call no rule decides, except while an auto-reviewed plan is being drafted', async () => {
    const undecided = (): Verdict => ({ allowed: null });
    expect(await mcpCall(undecided).ask()).toEqual({ behavior: 'allow', updatedInput: {} });
    const planning = mcpCall(undecided);
    planning.turn.planAutoReview = true;
    planning.turn.autoReviewTools = true;
    expect(await planning.ask()).toEqual({
      behavior: 'deny',
      message: 'Provider review was not available',
    });
  });
});

describe("Frink's gate in a worktree chat", () => {
  it('judges against the project and passes the folder the agent runs in', async () => {
    const { run, validate } = gate(undefined, allowRule, '/work-tree');
    await run(bash);
    expect(validate.mock.calls[0][2]).toBe('/work');
    expect(validate.mock.calls[0][13]).toBe('/work-tree');
    // The session's own folder from the hook input, which follows an earlier `cd`.
    expect(validate.mock.calls[0][14]).toBe('/work');
  });
});

describe("the agent's own TaskStop", () => {
  it('links what the task started before the stop, and ends it once the stop succeeds', async () => {
    const groups = {
      noteTaskGroupsNow: vi.fn(async () => {}),
      reapStoppedTaskGroups: vi.fn(async () => {}),
    };
    const scope = {
      chatId: 'chat',
      subChatId: 'sub',
      project: null,
      projectPath: '/work',
      permissionProjectPath: '/work',
      agents: {},
      validateToolPermission: vi.fn<typeof validateToolPermission>(),
      abortSources: new Map<string, string>(),
    };
    const { hooks } = buildClaudeSessionCallbacks(scope, { current: null }, groups);
    const before = hooks.PreToolUse.find((entry) => entry.matcher === 'TaskStop|KillShell');
    const after = hooks.PostToolUse.find((entry) => entry.matcher === 'TaskStop|KillShell');
    const stop: PostToolUseHookInput = {
      session_id: 's',
      transcript_path: '/dev/null',
      cwd: '/work',
      hook_event_name: 'PostToolUse',
      tool_name: 'TaskStop',
      tool_input: { task_id: 'b1' },
      tool_response: {},
      tool_use_id: 'tool-1',
    };

    await before?.hooks[0](toolCall('TaskStop', { task_id: 'b1' }), 'tool-1', { signal });
    expect(groups.noteTaskGroupsNow).toHaveBeenCalledWith({ teardown: true });
    await after?.hooks[0](stop, 'tool-1', { signal });
    expect(groups.reapStoppedTaskGroups).toHaveBeenCalledWith('b1');
    // An empty task_id must not hide the legacy shell_id.
    await after?.hooks[0]({ ...stop, tool_input: { task_id: '', shell_id: 'b2' } }, 'tool-1', {
      signal,
    });
    expect(groups.reapStoppedTaskGroups).toHaveBeenCalledWith('b2');
  });
});

describe('a turn the CLI started on its own, before its execute attaches', () => {
  function pendingAdoption() {
    const adoption = createSelfStartedAdoption(() => {}, 60_000);
    // SAFETY: the gate reads only the session's attached turn and its pending adoption.
    const current = {
      currentTurn: null,
      selfStartedAdoption: adoption,
    } as ClaudeSession;
    const validate = vi.fn<typeof validateToolPermission>(async () => allowRule());
    const scope = {
      chatId: 'chat',
      subChatId: 'sub',
      project: null,
      projectPath: '/work',
      permissionProjectPath: '/work',
      agents: {},
      validateToolPermission: validate,
      abortSources: new Map<string, string>(),
    };
    const run = buildClaudeSessionCallbacks(scope, { current }).hooks.PreToolUse[0].hooks[0];
    return { adoption, current, validate, ask: () => run(bash, 'tool-1', { signal }) };
  }

  it("judges a tool call with the adopting execute's turn", async () => {
    const { adoption, current, validate, ask } = pendingAdoption();
    const answer = ask();
    current.currentTurn = createClaudeTurnContext();
    adoption.attach(() => {});

    expect(await answer).toEqual(allowed);
    expect(validate).toHaveBeenCalledTimes(1);
  });

  it('denies the call once no execute adopts the turn', async () => {
    const { adoption, validate, ask } = pendingAdoption();
    const answer = ask();
    adoption.fail('self-turn-unadopted');

    expect(await answer).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } });
    expect(validate).not.toHaveBeenCalled();
  });
});

describe('a Monitor call, which Claude can start with a shell command', () => {
  const input = { description: 'Watch CI', timeout_ms: 300_000, command: 'gh run watch 1' };
  const monitor = toolCall('Monitor', input);

  it.each([false, true])(
    'is judged as Bash and goes back to Claude untouched (plan mode: %s)',
    async (isPlanMode) => {
      const { run, turn, validate } = gate(undefined, allowRule);
      turn.execution.isPlanMode = isPlanMode;
      expect(await run(monitor)).toEqual(pre({ permissionDecision: 'allow', updatedInput: input }));
      expect(validate.mock.calls[0].slice(0, 2)).toEqual(['Bash', input]);
      expect(validate.mock.calls[0][5]).toBe('Tool: Monitor');
    },
  );

  it('does not run when the rules or the user refuse the command', async () => {
    const { run } = gate(undefined, () => USER_DENIED);
    expect((await run(monitor)).hookSpecificOutput).toMatchObject({
      permissionDecision: 'deny',
      permissionDecisionReason: 'User denied permission',
    });
  });

  it('is judged on the command a hook added, and not at all with only a socket', async () => {
    const socket = toolCall('Monitor', { ws: { url: 'wss://example.com' } });
    const plain = gate(undefined, allowRule);
    expect(await plain.run(socket)).toEqual({});
    expect(await plain.run(toolCall('Monitor', { command: ['ls'] }))).toEqual({});
    expect(plain.validate).not.toHaveBeenCalled();
    const rewritten = gate([prints(pre({ updatedInput: input }))], allowRule);
    await rewritten.run(socket);
    expect(rewritten.validate.mock.calls[0].slice(0, 2)).toEqual(['Bash', input]);
  });

  it('is left to Claude’s Auto reviewer when no rule decides it', async () => {
    const { run, validate } = autoGate();
    expect(await run(monitor)).toEqual({});
    expect(validate.mock.calls[0][0]).toBe('Bash');
  });

  it('opens the Bash card once Auto review gives up', async () => {
    const { canUseTool, validate } = autoGate();
    expect(await canUseTool('Monitor', input, asked(GAVE_UP_IN_A_ROW))).toEqual({
      behavior: 'deny',
      message: 'User denied permission',
    });
    expect(validate.mock.calls[0].slice(0, 2)).toEqual(['Bash', input]);
  });
});

describe('browser calls in a Claude Auto turn', () => {
  const open = toolCall('mcp__frink__browser_open', { url: 'https://www.youtube.com' });

  it('leaves a call that can reach a site to Claude’s Auto reviewer, once no rule blocks it', async () => {
    const auto = gate(undefined, allowRule);
    auto.turn.autoReviewTools = true;
    expect(await auto.run(open)).toEqual({});
    const blocked = gate(undefined, () => ({ allowed: false, message: 'Blocked by a rule' }));
    blocked.turn.autoReviewTools = true;
    for (const call of [open, toolCall('mcp__frink__ask_agent', { agent: 'codex', task: 'Hi' })]) {
      expect((await blocked.run(call)).hookSpecificOutput).toMatchObject({
        permissionDecision: 'deny',
      });
    }
  });

  it('still allows reads, and every browser call outside Auto', async () => {
    const auto = gate(undefined, allowRule);
    auto.turn.autoReviewTools = true;
    const read = await auto.run(toolCall('mcp__frink__browser_snapshot', {}));
    expect(read.hookSpecificOutput).toMatchObject({ permissionDecision: 'allow' });
    const manual = gate(undefined, allowRule);
    expect((await manual.run(open)).hookSpecificOutput).toMatchObject({
      permissionDecision: 'allow',
    });
  });
});
