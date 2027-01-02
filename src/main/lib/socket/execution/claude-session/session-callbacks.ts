import { reviewedInAuto } from '../../../../../shared/lib/browser/tool-names';
import type {
  CanUseTool,
  HookCallback,
  PermissionResult,
  PreToolUseHookInput,
  UserPromptSubmitHookInput,
} from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { frinkToolPartName } from '../../../../../shared/lib/mcp-tool-name';
import { REQUIRED_TOOLS } from '../../../../../shared/types/permissions';
import {
  TASK_GROUP_CONTROLS,
  type TaskGroupControls,
} from '../../../agent-runner/process-settlement';
import { botPermission } from '../../../bot/scope';
import { noteAutoReviewGaveUp } from '../../../browser/safety/grant-gate';
import { isClaudePermissionGatedTool, resolveToolPermissionPath } from '../../../permissions';
import { createSubagentAllowlistHook } from '../../../permissions/subagent-allowlist-hook';
import { permissionToolName } from '../../../permissions/tool-validation';
import {
  NO_HOOKS,
  preToolUseOutput,
  runPreToolUseHooks,
} from '../../../provider/hooks/pre-tool-use';
import { createTaskStopHook, type TaskStopHook } from '../../../task-stop-hook';
import { isFrinkTaskSignalToolName } from '../../../trpc/routers/claude-task-signal-tool-name';
import { turnOwesTerminalSignal } from '../../../trpc/routers/frink-task-signal';
import {
  hasLatestTaskSignalFor,
  isTaskSignalDisarmedFor,
  latestTaskSignalFor,
  markQuietEndIfUnsignaled,
  recordTaskSignalFromToolCall,
  suppressQuietEndForPlanTurn,
} from '../../../trpc/routers/frink-task-signal-persist';
import type { ClaudeSession } from '../../claude-session-registry';
import {
  buildPartsFromChunks,
  type ClaudeTurnContext,
  createTurnChunkEmitter,
  notePreplanSignal,
} from '../../claude-turn-context';
import type { validateToolPermission } from '../../streaming/pending-permission/validate-tool-permission';
import { buildUserPromptSubmitReminderHook } from '../../operator-reminders';
import { markFlowRunEndAnnounced } from '../../flow-signal/flow-run-ended';
import { consumeClaudeDelivery, takeComposerNotes } from '../message-provenance/claude';
import { noteAddresses } from './note-addresses';
import {
  denyPlanTransitionInWakeBurst,
  isPlanAutoDenyFloorActive,
  planAutoDenyFloor,
  submitPlanForReview,
} from '../../streaming/plan-auto-approve';
import { holdOrParkQuestion } from '../../streaming/question-hold-park';
import { agentMessageHook, ignoreAgentActivity, runAsAgent } from '../../agent-activity';

/** What a session's callbacks read that holds for the session's whole life. The last two are
 * injected because the executor owns the permission prompt and the abort-reason map. */
export interface ClaudeSessionScope {
  chatId: string;
  subChatId: string;
  project: { id: string } | null;
  projectPath: string;
  permissionProjectPath: string;
  agents: Record<string, { tools?: string[]; disallowedTools?: string[] }>;
  validateToolPermission: typeof validateToolPermission;
  abortSources: Map<string, string>;
}

/** The session these callbacks were built for: null until it exists, never a later session. */
interface ClaudeSessionRef {
  readonly current: ClaudeSession | null;
}

type ActiveTurn = () => ClaudeTurnContext | null;
type ToolVerdict = Awaited<ReturnType<typeof validateToolPermission>>;

const NO_ACTIVE_TURN = 'No turn is active on this session; no tools may run.';
const PLAN_SUBMITTED = 'Plan submitted — awaiting user approval; no tools may run.';
const AUTO_REVIEW_GAVE_UP_WHILE_PLANNING =
  "Claude's Auto review blocked several actions in a row, so this one needs a person, and this plan is being drafted with nobody set to approve tool calls. Carry on without it, or include it in the plan.";
const AUTO_REVIEW_GAVE_UP_IN_FLOW =
  "Claude's Auto review blocked several actions in a row, so this one needs a person, and this is an automated flow run where nobody may be watching. Either carry on without it, or park via frink_task_signal (state: awaiting_input) asking the user to approve it.";

/** Registration's own preview card and write gate run in Frink's server, never here. */
const REGISTER_NODE_TOOL = frinkToolPartName('frink_register_node');

/** The CLI version whose wording below was checked: Auto's classifier gives up after repeated
 * blocks and asks the host instead, saying only this in the ask's free-text reason. */
export const CLASSIFIER_FALLBACK_VERIFIED_CLI = '2.1.354';
const CLASSIFIER_FALLBACK_WORDING = [
  'actions were blocked',
  'Please review the transcript before continuing',
];

/** Never agent machinery a plan or flow step needs to finish, nor Frink's signal tool: the
 * refusal's way out is parking through it. */
function isClassifierFallbackAsk(toolName: string, decisionReason: string | undefined): boolean {
  return (
    decisionReason !== undefined &&
    !REQUIRED_TOOLS.has(toolName) &&
    !isFrinkTaskSignalToolName(toolName) &&
    CLASSIFIER_FALLBACK_WORDING.every((part) => decisionReason.includes(part))
  );
}

/** A session's SDK callbacks. Every per-turn read goes through the turn attached to the session
 * they were built for; with no turn attached, tools are denied and Stop allows. */
export function buildClaudeSessionCallbacks(
  scope: ClaudeSessionScope,
  session: ClaudeSessionRef,
  taskGroups: TaskGroupControls = TASK_GROUP_CONTROLS,
) {
  const taskStop = createTaskStopHooks(taskGroups);
  const activeTurn: ActiveTurn = () => session.current?.currentTurn ?? null;
  // A turn the CLI started on its own has no turn attached until its execute adopts it.
  const adoptedTurn = async () => {
    if (!activeTurn()) await session.current?.selfStartedAdoption?.attached;
    return activeTurn();
  };
  const stopHook = createClaudeStopHook(activeTurn, scope.subChatId, session);
  const allowlistOnlyHook = createSubagentAllowlistHook({
    ...scope,
    markDenied: (id, reason) => activeTurn()?.deniedToolIdsWithMessages.set(id, reason),
  });
  const userPromptSubmitReminderHook = async (input: UserPromptSubmitHookInput) => {
    const turn = activeTurn();
    const reminders = turn?.pendingReminders ?? [];
    // Only a prompt Frink sent: a wake firing first must not take the turn's notice.
    const fromSdk = input.source === undefined || input.source === 'sdk';
    if (fromSdk) turn?.onPromptAccepted?.();
    const ended = fromSdk ? turn?.pendingFlowRunEnded : undefined;
    if (ended && turn) {
      turn.pendingFlowRunEnded = undefined;
      markFlowRunEndAnnounced(ended.subChatId, ended.runId);
    }
    const provenance =
      session.current && turn?.messageProvenance
        ? consumeClaudeDelivery(session.current, input)
        : undefined;
    // Last: the CLI caps a hook's context, and Frink's own reminders must stay inside the cap.
    const notes = fromSdk && session.current ? takeComposerNotes(session.current) : [];
    const texts = [
      ...(ended ? [ended.text] : []),
      ...reminders,
      ...(provenance ? [provenance] : []),
      ...notes,
    ];
    return texts.length ? buildUserPromptSubmitReminderHook(texts)() : {};
  };
  const messageHook = agentMessageHook(scope.subChatId);
  return {
    stopHook,
    canUseTool: createCanUseTool(scope, session),
    hooks: {
      PreToolUse: [
        // No matcher: MCP calls must pass Frink's allow/deny rules before Claude's Auto reviewer.
        { hooks: [createPreToolUseHook(scope, adoptedTurn) as any] },
        // Every tool, sub-agent calls only: the per-agent allowlist backstop.
        { hooks: [allowlistOnlyHook as any] },
        { matcher: TASK_STOP_TOOLS, hooks: [taskStop.before] },
      ],
      // After every step, worked or failed, and every stop: hands a sub-agent the user's messages.
      PostToolUse: [
        { matcher: TASK_STOP_TOOLS, hooks: [taskStop.after] },
        noteAddresses(activeTurn),
        { hooks: [messageHook] },
      ],
      PostToolUseFailure: [{ hooks: [messageHook] }],
      SubagentStop: [{ hooks: [messageHook] }],
      // Enforces frink_task_signal on a turn that owes one, and records pending harness work.
      Stop: [{ hooks: [stopHook as any] }],
      // Delivers the active turn's operator reminders as an in-conversation system message.
      UserPromptSubmit: [{ hooks: [userPromptSubmitReminderHook as any] }],
    },
  };
}

const TASK_STOP_TOOLS = 'TaskStop|KillShell';

const TaskStopInput = z.object({ task_id: z.string().optional(), shell_id: z.string().optional() });

type TaskStopHooks = { before: HookCallback; after: HookCallback };

/** The agent's own TaskStop ends only the task shell's group, so Frink ends what the task started:
 * linked before the stop, since the shell is then gone, and ended once the stop succeeds. */
function createTaskStopHooks(taskGroups: TaskGroupControls): TaskStopHooks {
  return {
    before: async () => {
      await taskGroups.noteTaskGroupsNow({ teardown: true });
      return {};
    },
    after: async (input) => {
      const stop =
        input.hook_event_name === 'PostToolUse' && TaskStopInput.safeParse(input.tool_input);
      const taskId = stop && stop.success ? stop.data.task_id || stop.data.shell_id : undefined;
      if (taskId) void taskGroups.reapStoppedTaskGroups(taskId);
      return {};
    },
  };
}

/** Frink's permission gate for gated built-in tools and every MCP call. */
function createPreToolUseHook(
  scope: ClaudeSessionScope,
  adoptedTurn: () => Promise<ClaudeTurnContext | null>,
) {
  return async (
    hookInput: PreToolUseHookInput,
    toolUseId: string,
    options: { signal: AbortSignal },
  ) => {
    const turn = await adoptedTurn();
    let user = NO_HOOKS;
    const denyToolUse = (reason: string) => {
      turn?.deniedToolIdsWithMessages.set(toolUseId, reason);
      return preToolUseOutput(user, {
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      });
    };
    if (!turn) return denyToolUse(NO_ACTIVE_TURN);
    const bot = botPermission(scope.subChatId, hookInput.tool_name, {});
    if (bot?.behavior === 'deny') return denyToolUse(bot.message);
    if (bot) return preToolUseOutput(user, { permissionDecision: 'allow' });

    // The user's own hooks run first, so every check below judges the input they leave.
    user = await runPreToolUseHooks(turn.execution.userHooks, hookInput, options);
    if (turn.planSubmissionHalt()) return denyToolUse(PLAN_SUBMITTED);
    if (user.deny !== undefined) return denyToolUse(user.deny);
    const toolName = hookInput.tool_name;
    const toolInput = (hookInput.tool_input || {}) as Record<string, unknown>;
    const finalInput = user.updatedInput ?? toolInput;
    // Auto mode can resolve a tool before canUseTool runs, but a PreToolUse deny always wins.
    const burstDeny = denyPlanTransitionInWakeBurst(toolName, turn)?.message;
    const notNow = burstDeny ?? (await turn.limit?.refuse(toolName, finalInput));
    if (notNow) return denyToolUse(notNow);
    if (toolName === 'ExitPlanMode' && turn.planTerminalsLocked) {
      // Still drafting: whatever park is on record now is the one the implementation can't settle on.
      notePreplanSignal(turn, await latestTaskSignalFor(turn.execution.executionContextId));
      const submitted = submitPlanForReview(finalInput, turn, scope.subChatId);
      if (submitted) return denyToolUse(submitted);
    }

    const verdict = await runAsAgent(hookInput.agent_id, () =>
      judgeToolCall(scope, turn, toolName, finalInput, hookInput.cwd),
    );
    if (verdict.allowed === null) {
      return preToolUseOutput(user, { updatedInput: user.updatedInput });
    }
    if (!verdict.allowed) return denyToolUse(verdict.message);
    return preToolUseOutput(user, { permissionDecision: 'allow', updatedInput: finalInput });
  };
}

/** Frink's answer for one call; `null` leaves it to Claude, as for a tool Frink has no rules for. */
async function judgeToolCall(
  scope: ClaudeSessionScope,
  turn: ClaudeTurnContext,
  toolName: string,
  toolInput: Parameters<typeof validateToolPermission>[1],
  sessionCwd?: string,
): Promise<ToolVerdict> {
  if (toolName === REGISTER_NODE_TOOL) return { allowed: true };
  const judgedAs = permissionToolName(toolName, toolInput);
  if (!isClaudePermissionGatedTool(judgedAs) && !toolName.startsWith('mcp__')) {
    return { allowed: null };
  }
  const permissionPathOverride = resolveToolPermissionPath(
    judgedAs,
    toolInput,
    scope.projectPath,
    scope.permissionProjectPath,
  );
  const verdict = await scope.validateToolPermission(
    judgedAs,
    toolInput,
    scope.permissionProjectPath,
    scope.chatId,
    scope.subChatId,
    `Tool: ${toolName}`,
    permissionPathOverride,
    turn.execution.isFlowTurn,
    turn.autoReviewTools,
    undefined,
    undefined,
    undefined,
    undefined,
    scope.projectPath,
    sessionCwd,
  );
  // Claude's own reviewer judges a call that reaches a site or a helper; their gates trust it.
  const left = verdict.allowed && turn.autoReviewTools && reviewedInAuto(toolName);
  return left ? { allowed: null } : verdict;
}

/** Stop hook judged on the active turn: a turn owing frink_task_signal continues (≤2 retries), a
 * turn with no task never blocks, and `lastPendingWork` feeds the wake pump. */
function createClaudeStopHook(
  activeTurn: ActiveTurn,
  subChatId: string,
  session: ClaudeSessionRef,
): TaskStopHook {
  // With no turn attached there is nothing to continue, so Stop allows.
  const isAborted = (): boolean => activeTurn()?.isAborted() ?? true;
  const hook = createTaskStopHook({
    hasSignal: async () => {
      const turn = activeTurn();
      if (!turn) return true;
      const { execution } = turn;
      return (
        !execution.taskSignalReady ||
        !execution.signalTaskId ||
        !turnOwesTerminalSignal(execution.isPlanMode, execution.flowPlanAutoApprove, turn) ||
        (await hasLatestTaskSignalFor(
          execution.executionContextId,
          turn.planSubmitted ? turn.preplanSignal : null,
        )) ||
        // The handler refused a dead target and disarmed the tool — nothing left to chase.
        (await isTaskSignalDisarmedFor(execution.executionContextId))
      );
    },
    isAborted,
    onDroppedFollowers: (taskIds) => {
      // A draining or ended session shares its successor's key, so only a live one may write.
      const loop = session.current?.loop;
      if (!loop || loop.closeExpected || loop.stopped) return;
      ignoreAgentActivity(subChatId, taskIds);
    },
    onAllow: async () => {
      const turn = activeTurn();
      if (!turn?.execution.taskSignalReady || !turn.execution.signalTaskId) return;
      const { execution } = turn;
      // The plan machinery owns a plan turn's end; a quiet-end marker here would block plan_ready.
      const mode = execution.isPlanMode ? 'plan' : 'agent';
      if (suppressQuietEndForPlanTurn(turn, mode, hook.lastPendingWork)) return;
      await markQuietEndIfUnsignaled(
        execution.executionContextId,
        isAborted,
        execution.signalTaskId,
      );
    },
  });
  return hook;
}

/** The eager `tasks.result` write for a frink_task_signal call. Skipped once a secret request parks
 * the turn: the tool refuses that later signal, so recording it would clobber the park mid-turn. */
async function recordEagerTaskSignal(
  turn: NonNullable<ReturnType<ActiveTurn>>,
  signalTaskId: string,
  toolName: string,
  toolInput: Parameters<CanUseTool>[1],
  subChatId: string,
) {
  if ((await latestTaskSignalFor(turn.execution.executionContextId))?.secretRequest) return null;
  return recordTaskSignalFromToolCall({
    toolName,
    toolInput,
    signalTaskId,
    planTerminalsLocked: turn.planTerminalsLocked,
    subChatId,
  });
}

/** Plan-mode denial, Auto review giving up, task-signal persistence, AskUserQuestion, and the MCP
 * rule re-check.
 * Sub-agent allowlisting lives in the PreToolUse backstop: only a hook sees the calling agent. */
function createCanUseTool(scope: ClaudeSessionScope, session: ClaudeSessionRef): CanUseTool {
  const { chatId, subChatId } = scope;
  return async (toolName, toolInput, options) => {
    const asking = session.current;
    if (!asking?.currentTurn) await asking?.selfStartedAdoption?.attached;
    if (!asking?.currentTurn) return { behavior: 'deny', message: NO_ACTIVE_TURN };
    const bot = botPermission(subChatId, toolName, toolInput);
    if (bot) return bot;
    const turn = asking.currentTurn;
    if (turn.planSubmissionHalt()) return { behavior: 'deny', message: PLAN_SUBMITTED };
    if (turn.autoReviewTools && isClassifierFallbackAsk(toolName, options.decisionReason)) {
      const refusal = await runAsAgent(options.agentID, () =>
        refuseUnlessPersonApproves(scope, turn, toolName, toolInput, options.signal),
      );
      if (refusal) return refusal;
    }

    const { execution } = turn;
    if (execution.taskSignalReady && execution.signalTaskId && toolName.startsWith('mcp__')) {
      const signalDeny = await recordEagerTaskSignal(
        turn,
        execution.signalTaskId,
        toolName,
        toolInput,
        subChatId,
      );
      if (signalDeny) return signalDeny;
    }

    if (toolName === 'AskUserQuestion') {
      const emitChunk = createTurnChunkEmitter({
        turn,
        liveParts: buildPartsFromChunks(turn.lastCollectedChunks),
        chatId,
        subChatId,
        sendChunk: execution.sendChunk,
      });
      return holdOrParkQuestion({
        toolUseID: options.toolUseID,
        toolInput,
        chatId,
        subChatId,
        signalTaskId: execution.signalTaskId,
        isFlowTurn: execution.isFlowTurn,
        emitChunk,
        abortController: execution.abortController,
        abortSources: scope.abortSources,
        waitForSettlement: turn.waitForExecutionSettlement,
        questionSession: asking,
      });
    }

    if (toolName.startsWith('mcp__')) return recheckMcpRules(scope, turn, toolName, toolInput);

    // Planning phase only: an abstained ask-bucket tool reaching here means the during-plan
    // reviewer is inactive, so it is denied rather than silently allowed.
    const planDeny = planAutoDenyFloor(
      turn.planAutoReview,
      turn.autoReviewTools,
      turn.planSubmitted,
      toolName,
    );
    if (planDeny) return planDeny;
    // Everything else is allowed: the PreToolUse hook either decided it or left it to Auto review.
    return { behavior: 'allow', updatedInput: toolInput };
  };
}

/** Registration is transport-only. Other MCP calls re-check v2 rules, never prompting: the
 * PreToolUse hook owns the card, as only a hook's deny reason reaches the model. */
async function recheckMcpRules(
  scope: ClaudeSessionScope,
  turn: ClaudeTurnContext,
  toolName: string,
  toolInput: Parameters<CanUseTool>[1],
): Promise<PermissionResult> {
  if (toolName === REGISTER_NODE_TOOL) return { behavior: 'allow', updatedInput: toolInput };
  const permResult = await scope.validateToolPermission(
    toolName,
    toolInput,
    scope.permissionProjectPath,
    scope.chatId,
    scope.subChatId,
    undefined,
    undefined,
    turn.execution.isFlowTurn,
    true,
  );
  if (permResult.allowed === null) {
    if (isPlanAutoDenyFloorActive(turn)) {
      return { behavior: 'deny', message: 'Provider review was not available' };
    }
    return { behavior: 'allow', updatedInput: toolInput };
  }
  if (!permResult.allowed) return { behavior: 'deny', message: permResult.message };
  // Fully resolved here: the plan-auto deny floor is for the non-MCP ask bucket only.
  return { behavior: 'allow', updatedInput: toolInput };
}

/** A call Auto review gave up on needs a person: refused on a flow turn or while an auto-reviewed
 * plan is drafted, else Frink's card. Null once approved, so the call meets Frink's other checks. */
async function refuseUnlessPersonApproves(
  scope: ClaudeSessionScope,
  turn: ClaudeTurnContext,
  toolName: string,
  toolInput: Parameters<CanUseTool>[1],
  signal: AbortSignal,
): Promise<PermissionResult | null> {
  noteAutoReviewGaveUp(turn.execution.executionContextId);
  if (turn.execution.isFlowTurn) return { behavior: 'deny', message: AUTO_REVIEW_GAVE_UP_IN_FLOW };
  if (isPlanAutoDenyFloorActive(turn)) {
    return { behavior: 'deny', message: AUTO_REVIEW_GAVE_UP_WHILE_PLANNING };
  }
  const verdict = await scope.validateToolPermission(
    permissionToolName(toolName, toolInput),
    toolInput,
    scope.permissionProjectPath,
    scope.chatId,
    scope.subChatId,
    `Tool: ${toolName}`,
    resolveToolPermissionPath(toolName, toolInput, scope.projectPath, scope.permissionProjectPath),
    false,
    false,
    signal,
  );
  if (verdict.allowed) return null;
  return {
    behavior: 'deny',
    message: verdict.allowed === false ? verdict.message : 'Not approved',
  };
}
