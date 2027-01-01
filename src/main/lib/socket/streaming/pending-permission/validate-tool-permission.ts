import path from 'node:path';
import { app } from 'electron';
import log from 'electron-log';
import type { Written } from '../../../../../shared/lib/browser/written';
import { BROWSER_GRANT_TOOLS } from '../../../../../shared/types/browser';
import type { PermissionPresentation } from '../../../../../shared/types/permissions';
import {
  getClaudeSessionPlansDir,
  isValidSubChatIdForSessionPaths,
} from '../../../claude/session-plan-paths';
import { DRAFT_ONLY_TOOL } from '../../../bot/sends/rule';
import { serviceRule } from '../../../bot/sends/services';
import { getDatabase } from '../../../db';
import { getProjectByPath } from '../../../db/repos/projects';
import {
  type FlowConsentDecision,
  type FlowConsentRequest,
  readFlowConsentDecision,
} from '../../../mcp/flows-tools/gating/flow-invocation-consent';
import { getOperationFromToolName } from '../../../permissions';
import { isValidPermissionPresentation } from '../../../permissions/presentation-schema';
import { permissionTimeoutMessage } from '../../../permissions/prompt-timeout';
import { buildPermissionDecisionInput } from '../../../permissions/v2';
import { checkPermission } from '../../../permissions/v2/check';
import { formatDenyReason } from '../../../permissions/v2/deny-reason-format';
import { persistApprovedRule } from '../../../permissions/v2/persist-approved-rule';
import {
  onPermissionResponse,
  type PermissionRequestPayload,
  sendPermissionDismiss,
  sendPermissionRequest,
} from '../../client';
import { getActiveExecution } from '../execution-registry';
import { linkedProjectName, loadLinkedRoots } from './linked-roots';
import { createPendingPermissionRequestBroker, generatePermissionRequestId } from './request';

const permissionRequests = createPendingPermissionRequestBroker({
  getExecutionSignal: (subChatId) => getActiveExecution(subChatId)?.controller.signal,
  onResponse: onPermissionResponse,
  sendDismiss: sendPermissionDismiss,
  sendRequest: sendPermissionRequest,
});
export const drainPendingPermissions = permissionRequests.drain;
export const hasPendingPermissionRequest = permissionRequests.hasPending;

/**
 * Ask the user whether an agent may run a specific flow.
 *
 * Rides the existing permission transport rather than adding a second approval
 * system: same pending map, same socket event, same timeout and dismissal. It
 * runs strictly AFTER the v2 tool decision, so it can only narrow — a deny rule
 * has already blocked the call before this is reached.
 */
export async function requestFlowInvocationConsent(
  request: FlowConsentRequest,
): Promise<FlowConsentDecision> {
  const response = await permissionRequests.request(
    {
      chatId: request.chatId,
      subChatId: request.subChatId,
      requestId: generatePermissionRequestId(),
      type: 'flow_consent',
      path: request.flowId,
      operation: 'flow_consent',
      reason: `Run flow: ${request.flowName}`,
      flowConsent: {
        flowId: request.flowId,
        flowName: request.flowName,
        summary: request.summary,
        allowOnce: request.allowOnce,
      },
    },
    // `null` detaches deliberately; `undefined` would fall back to the live
    // execution and let an ordinary next turn dismiss the card.
    request.abortSignal ?? null,
  );
  return readFlowConsentDecision(response);
}

/** What the owner said to a message; `gone` when the card closed without an answer. `isByRule` when a
 * rule of theirs answered, so they saw no card. */
export type SendAnswer =
  | { said: 'yes'; isByRule?: true }
  | { said: 'no' | 'gone' }
  | { said: 'refused'; why: string };

type SendFrom = { chatId: string; subChatId: string; projectPath?: string };

async function checkSend(projectPath: string, written: Written) {
  const project = (await getProjectByPath(getDatabase(), projectPath)) ?? null;
  const { origin } = new URL(written.url);
  const result = await checkPermission({
    tool: BROWSER_GRANT_TOOLS.send,
    input: { ...written, url: origin },
    projectId: project?.id ?? '',
    projectPath,
  });
  return { project, origin, result };
}

const NO_FOLDER: SendAnswer = {
  said: 'refused',
  why: 'This chat has no folder, so it cannot ask.',
};

/** What the owner's own rules say to sending this; null when they are to be asked. */
export async function ruleForSend(
  { projectPath }: SendFrom,
  written: Written,
): Promise<SendAnswer | null> {
  if (!projectPath) return NO_FOLDER;
  const { result } = await checkSend(projectPath, written);
  if (result.decision === 'allow') return { said: 'yes', isByRule: true };
  if (result.decision === 'deny') return { said: 'refused', why: formatDenyReason(result.reason) };
  return null;
}

/** Shows the owner a message the bot would send in their name. Only a rule of theirs answers for them,
 * never an Auto reviewer, and the card outlives the turn that asked. */
export async function requestSend(
  { chatId, subChatId, projectPath }: SendFrom,
  written: Written,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<SendAnswer> {
  if (!projectPath) return NO_FOLDER;
  const db = getDatabase();
  const { project, origin, result } = await checkSend(projectPath, written);
  if (result.decision === 'allow') return { said: 'yes', isByRule: true };
  if (result.decision === 'deny') return { said: 'refused', why: formatDenyReason(result.reason) };
  const promptResult = await permissionRequests.request(
    {
      chatId,
      subChatId,
      requestId: generatePermissionRequestId(),
      type: 'file',
      path: origin,
      operation: 'write',
      reason: 'Browser: send a message',
      prompt: { ...result.prompt, input: written },
      ...(project && { projectPath, projectName: project.name }),
    },
    signal,
    timeoutMs,
  );
  if (promptResult.timedOut) return { said: 'gone' };
  if (!promptResult.approved) return { said: 'no' };
  await persistApprovedRule({ db, projectPath, project, promptResult, logTag: '[bot]' }).catch(
    (error) => log.warn('[bot] Could not persist approved rule', error),
  );
  return { said: 'yes' };
}

/**
 * Validate tool permission via the v2 dispatcher for provider hooks, MCP calls,
 * and Codex host-permission requests.
 */
// Reason: moved verbatim from executor.ts, where this complexity is grandfathered.
// fallow-ignore-next-line complexity
export async function validateToolPermission(
  toolName: string,
  toolInput: Record<string, unknown>,
  projectPath: string | undefined,
  chatId: string,
  subChatId: string,
  reason?: string,
  permissionPathOverride?: string,
  isFlowDrivenTurn?: boolean,
  deferAskToProvider = false,
  executionSignal?: AbortSignal,
  trustedFrinkOwnedMcp?: boolean,
  mcpIdentity?: { server: string; tool: string },
  presentation?: PermissionPresentation,
  executionPath?: string,
  commandCwd?: string,
): Promise<{ allowed: true } | { allowed: false; message: string } | { allowed: null }> {
  if (!isValidPermissionPresentation(toolName, presentation)) {
    log.error('[executor] Rejected invalid permission presentation', { toolName });
    return { allowed: false, message: 'Invalid permission presentation — tool blocked' };
  }

  if (!projectPath) return { allowed: true };

  // From here every tool call is decided by the permission rules, which prompt when
  // no rule matches and deny outright when the rule store cannot be read.

  // permissionPathOverride is a FILE-level remap (worktree → canonical project
  // FILE path), not a project-root override. PATH tools feed it into the decision
  // input (rule matching against the canonical root); Bash/MCP keep it display-only.
  //
  // This read runs before checkPermission's own rule-store guard, so it carries the
  // same posture: a DB we cannot read denies instead of throwing past the gate.
  let db: ReturnType<typeof getDatabase>;
  let project: Awaited<ReturnType<typeof getProjectByPath>>;
  try {
    db = getDatabase();
    project = await getProjectByPath(db, projectPath);
  } catch (err) {
    log.error('[executor] Could not read project for permission check — denying', err);
    return { allowed: false, message: formatDenyReason({ kind: 'db:unavailable' }) };
  }

  // Session-dir auto-allow root: THIS chat's CLAUDE_CONFIG_DIR. `check-edit`
  // short-circuits Reads under its allow-listed subtrees (pasted/ + tool-result
  // spills) without prompting. Guarded by the same validator as planDirRoot.
  const sessionDirRoot = isValidSubChatIdForSessionPaths(subChatId)
    ? path.join(app.getPath('userData'), 'claude-sessions', subChatId)
    : undefined;

  // Plan-mode auto-allow: the SDK keeps plans under $CLAUDE_CONFIG_DIR/plans,
  // classified `outside` the project — pass the dir so check-edit short-circuits
  // plan reads/writes instead of prompting each one.
  const planDirRoot = isValidSubChatIdForSessionPaths(subChatId)
    ? getClaudeSessionPlansDir(subChatId)
    : undefined;

  const decisionInput = buildPermissionDecisionInput(toolName, toolInput, permissionPathOverride);
  const result = await checkPermission({
    tool: toolName,
    input: decisionInput,
    projectId: project?.id ?? '',
    projectPath,
    executionPath,
    commandCwd,
    sessionDirRoot,
    planDirRoot,
    // Read fresh on every call; links that cannot be read give none, so those reads ask.
    linkedRoots: await loadLinkedRoots(db, chatId, projectPath),
    trustedFrinkOwnedMcp,
    mcpIdentity,
  });
  const sending = await serviceRule({ chatId, subChatId }, toolName);
  if (sending === 'never') return { allowed: false, message: DRAFT_ONLY_TOOL };
  if (result.decision === 'allow') return { allowed: true };
  if (result.decision === 'deny') {
    const linked = result.reason.kind === 'rule:deny' ? result.reason.projectId : undefined;
    return {
      allowed: false,
      message: formatDenyReason(result.reason, await linkedProjectName(db, linked)),
    };
  }

  // Provider Auto Mode reviews the remaining `ask` bucket, uniformly across every tool
  // class — vendor plugin MCP servers included (auto-mode-tool-approval 2026-09-03 Target).
  // What may go out in the owner's name, when they want to see it first, asks them instead.
  if (deferAskToProvider && sending === 'free') return { allowed: null };

  // ask → prompt the renderer in-process, persist the rule on approval.
  const isBash = toolName === 'Bash';
  const isMcp = toolName.startsWith('mcp__');
  const fallbackPath = isBash
    ? String((toolInput as { command?: string }).command ?? '')
    : String((toolInput as { file_path?: string }).file_path ?? toolInput.url ?? '');
  // Apply worktree FILE-path override here only — for prompt rendering + rule.
  const remappedPath = permissionPathOverride ?? fallbackPath;
  const requestId = generatePermissionRequestId();
  const matchedProjectName = await linkedProjectName(db, result.prompt.matchedProjectId);
  const payload: PermissionRequestPayload = {
    chatId,
    subChatId,
    requestId,
    type: isMcp ? 'mcp_tool' : isBash ? 'bash' : 'file',
    path: remappedPath,
    operation: isMcp
      ? 'mcp_tool'
      : isBash
        ? 'bash'
        : (getOperationFromToolName(toolName) ?? 'read'),
    reason: reason ?? `Tool: ${toolName}`,
    prompt: {
      ...result.prompt,
      ...(presentation && { presentation }),
      ...(matchedProjectName && { matchedProjectName }),
    },
    // projectPath enables the "Allow for project" button in FourButtonView
    // (`hasProject = !!request.projectPath`). Omitted when no project row
    // matches (general chat / virtual folder, where projectPath is the home
    // dir): persistApprovedRule cannot write a project rule there, so the
    // button must render disabled and steer the user to "On this machine".
    ...(project ? { projectPath } : {}),
    ...(project?.name ? { projectName: project.name } : {}),
    // MCP payloads include the tool name so the renderer can render the full identifier.
    ...(isMcp ? { toolName } : {}),
  };

  const promptResult = await permissionRequests.request(payload, executionSignal);

  // Timeout ≠ deny: the user may never have seen the prompt (rule writes gate on duration==='always').
  if (promptResult.timedOut) {
    log.info('[executor] Permission request timed out', { remappedPath, toolName, requestId });
    return { allowed: false, message: permissionTimeoutMessage(remappedPath, isFlowDrivenTurn) };
  }
  if (!promptResult.approved) {
    return { allowed: false, message: 'User denied permission' };
  }

  // The user approved this call; a failed rule write only means the next call prompts
  // again, so it must not turn the approval into a deny or a rejected promise.
  try {
    await persistApprovedRule({
      db: getDatabase(),
      projectPath,
      project: project ?? null,
      promptResult,
      logTag: '[executor]',
    });
  } catch (err) {
    log.warn('[executor] Could not persist approved rule', err);
  }

  return { allowed: true };
}
