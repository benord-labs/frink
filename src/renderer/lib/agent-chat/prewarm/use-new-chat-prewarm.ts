import { buildExecutionSettings } from '../../../../shared/lib/execution-settings';
import { normalizeModelIdForExecutionAccount } from '../../../../shared/lib/models';
import type { ChatMode } from '../../../../shared/types/chat-mode';
import type { ExecutionSettings } from '../../../../shared/types/execution';
import { enableTasksAtom, extendedThinkingEnabledAtom } from '../../atoms';
import { appStore } from '../../jotai-store';
import { trpcClient } from '../../trpc';
import { type NewChatTarget, shouldScaffoldNewProject } from '../new-chat-target';
import { useClaudePrewarm } from './use-claude-prewarm';

/** What a new chat's composer holds that decides the CLI its first send spawns. */
export type NewChatComposer = {
  chatId: string;
  subChatId: string;
  account: {
    account: { type: string; isAuthenticated: boolean } | null;
    accountResolved: boolean;
    pickedAccountId?: string;
  };
  projectId: string | null;
  target: NewChatTarget;
  /** The send creates the chat a git worktree, or binds one the user picked. */
  worktree: boolean;
  taskAttached: boolean;
  mode: ChatMode;
  modelId: string;
  /** Auto Mode as staged for the send: read when the pre-warm is asked for. */
  autoMode: { current: boolean };
};

type NewChatPrewarm = {
  chatId: string;
  subChatId: string;
  mode: ChatMode;
  modelId: string;
  newChat: { projectId: string | null; accountId?: string };
};
type PrewarmInput = Omit<NewChatPrewarm, 'modelId'> & { settings: ExecutionSettings };

/** The pre-warm a new chat's composer asks for (main skips other agents), or null where the CLI
 * cannot be known ahead: no signed-in login, a worktree or project the send creates, a task. */
export function newChatPrewarm(composer: NewChatComposer): NewChatPrewarm | null {
  const { account, accountResolved, pickedAccountId: accountId } = composer.account;
  if (!accountResolved || !account?.isAuthenticated) return null;
  const { projectId } = composer;
  if (composer.worktree || composer.taskAttached) return null;
  if (shouldScaffoldNewProject(projectId !== null, composer.target)) return null;
  return {
    chatId: composer.chatId,
    subChatId: composer.subChatId,
    mode: composer.mode,
    modelId: normalizeModelIdForExecutionAccount(account.type, composer.modelId),
    newChat: { projectId, ...(accountId && { accountId }) },
  };
}

/** The request main gets, with the settings the chat's first send will carry. */
function newChatPrewarmInput(
  { modelId, ...prewarm }: NewChatPrewarm,
  autoMode: boolean,
): PrewarmInput {
  const thinkingEnabled = appStore.get(extendedThinkingEnabledAtom);
  const settings = buildExecutionSettings(
    'claude-code',
    { modelId, autoMode, codexSpeed: 'standard', thinkingEnabled },
    { enableTasks: appStore.get(enableTasksAtom) },
  );
  return { ...prewarm, settings };
}

function sendPrewarm(input: PrewarmInput): void {
  void trpcClient.socket.prewarmClaudeSession.mutate(input).catch(() => {});
}

/** Starts a new chat's CLI ahead of the send that creates the chat, as `useClaudePrewarm` does for
 * an opened chat, re-asking when what that send carries changes. Returns the composer's onFocus. */
export function useNewChatPrewarm(composer: NewChatComposer) {
  const prewarm = newChatPrewarm(composer);
  return useClaudePrewarm(
    prewarm !== null,
    () => prewarm && sendPrewarm(newChatPrewarmInput(prewarm, composer.autoMode.current)),
    JSON.stringify(prewarm),
  );
}
