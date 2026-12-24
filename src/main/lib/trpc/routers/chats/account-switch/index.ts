import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { LAUNCH_FLAGS } from '../../../../../../shared/launch-flags';
import {
  aiProvider,
  runtimeFor,
  unsupportedModes,
} from '../../../../../../shared/lib/ai-providers';
import type { ChatMode } from '../../../../../../shared/types/chat-mode';
import { broadcastComposerChange } from '../../../../chat-composer';
import { dropPreparedExplain } from '../../../../claude/explain';
import { getClaudeCodeTokenById, isResolvedCredential } from '../../../../credentials';
import { getDatabase } from '../../../../db';
import { getChatById } from '../../../../db/repos/chats';
import { getActiveFlowRunForSubChat } from '../../../../db/repos/flow-runs';
import { setChatAiAccount } from '../../../../db/repos/project-ai-accounts';
import { listSubChatsByChat } from '../../../../db/repos/sub-chats';
import { retireRetainedSession } from '../../../../socket/claude-session-registry';
import { releaseWakeHold } from '../../../../socket/claude-wake-hold';
import { clearCodexSession } from '../../../../socket/codex-session';
import { withAdmissionsHeld } from '../../../../socket/execution/send-admission';
import { isSubChatLive } from '../../../../socket/execution/wake-hold-registry-view';
import { publicProcedure, router } from '../../../index';
import { PhoneSafeRefusal } from '../../task-refusals';
import { subChatUpdateRouter } from '../sub-chats/update';

type Db = ReturnType<typeof getDatabase>;
type Credential = Awaited<ReturnType<typeof getClaudeCodeTokenById>>;

/** What a switch changed, so the caller can tell the person. */
export type ChatAccountSwitch = { providerChanged: boolean; modesReset: ChatMode[] };

/** An authored refusal: the desktop toasts it and the phone shows it rather than a generic fault. */
const refuse = (message: string) => new PhoneSafeRefusal({ code: 'PRECONDITION_FAILED', message });

/** Why this login can't run the chat on this computer, checked before anything is cleared. */
function loginRefusal(credential: Credential): string | null {
  if (!isResolvedCredential(credential)) {
    const label = credential.label ?? 'That account';
    return `${label} isn't signed in on this computer. Sign in from Settings, then switch.`;
  }
  if (!runtimeFor(credential.type, LAUNCH_FLAGS, process.platform)) {
    const name = aiProvider(credential.type)?.name ?? 'This AI provider';
    return `${name} can't run chats in this version of Frink yet.`;
  }
  return null;
}

/** A Flow's later steps re-enter this chat on its provider, so only a finished Flow lets it move. */
async function hasActiveFlowRun(db: Db, subChatIds: string[]): Promise<boolean> {
  const runs = await Promise.all(subChatIds.map((id) => getActiveFlowRunForSubChat(db, id)));
  return runs.some(Boolean);
}

/** Tabs left in a mode the new provider lacks go back to Agent through the mode route, which takes
 *  the tab's lock and echoes the change to every window. */
async function resetUnsupportedModes(
  provider: string,
  subChats: { id: string; mode: string | null }[],
): Promise<ChatMode[]> {
  const unsupported = unsupportedModes(provider);
  const stranded = subChats.filter((sub) => unsupported.some((mode) => mode === sub.mode));
  const modes = subChatUpdateRouter.createCaller({ getWindow: () => null });
  for (const sub of stranded) await modes.updateSubChatMode({ id: sub.id, mode: 'agent' });
  return unsupported.filter((mode) => stranded.some((sub) => sub.mode === mode));
}

/** Refuses a switch the chat can't take right now; null when it may go ahead. */
async function switchRefusal(
  db: Db,
  chat: { provider: string },
  targetType: string | null,
  subChatIds: string[],
): Promise<string | null> {
  if (subChatIds.some(isSubChatLive)) {
    return 'This chat is still working. Wait for it or stop it, then switch.';
  }
  if (targetType !== chat.provider && (await hasActiveFlowRun(db, subChatIds))) {
    const name = aiProvider(chat.provider)?.name ?? 'its provider';
    return `This chat is part of a running Flow. Pick another ${name} login, or cancel the Flow run first.`;
  }
  return null;
}

/** Moves a chat in place to another login, across providers too. Admission is held on every tab, so
 *  no turn starts on, or resumes, the old provider's session while it is cleared. */
export async function switchChatAccount(
  chatId: string,
  accountId: string,
): Promise<ChatAccountSwitch> {
  const db = getDatabase();
  const credential = await getClaudeCodeTokenById(accountId);
  const loginIssue = loginRefusal(credential);
  if (loginIssue) throw refuse(loginIssue);
  const subChats = await listSubChatsByChat(db, chatId);
  const subChatIds = subChats.map((sub) => sub.id);
  return withAdmissionsHeld(subChatIds, async () => {
    const chat = await getChatById(db, chatId);
    if (!chat) throw new TRPCError({ code: 'NOT_FOUND', message: 'Chat not found' });
    if (chat.accountId === accountId) return { providerChanged: false, modesReset: [] };
    const refusal = await switchRefusal(db, chat, credential.type, subChatIds);
    if (refusal) throw refuse(refusal);
    const result = await setChatAiAccount(db, chatId, accountId);
    if (result === 'not-found') {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Chat or account not found' });
    }
    dropPreparedExplain(chatId);
    const providerChanged = result === 'other-provider';
    if (providerChanged) clearCodexSession(chatId);
    const modesReset = providerChanged
      ? await resetUnsupportedModes(credential.type ?? '', subChats)
      : [];
    // No old-login session serves the next turn: idle ones retire and busy ones end with their turn.
    for (const id of subChatIds) {
      retireRetainedSession(id, 'credential-change');
      releaseWakeHold(id, 'credential-change');
    }
    broadcastComposerChange({ kind: 'accounts', projectId: chat.projectId ?? null });
    return { providerChanged, modesReset };
  });
}

export const accountSwitchRouter = router({
  /** Move a chat to another login, of its provider or another one, in place. */
  setChatAccount: publicProcedure
    .input(z.object({ chatId: z.string(), accountId: z.string() }))
    .mutation(({ input }) => switchChatAccount(input.chatId, input.accountId)),
});
