import { writtenSchema, writtenText } from '../../../../shared/lib/browser/written';
import {
  askedProject,
  type PermissionKind,
  permissionKind,
  permissionQuestion,
} from '../../../../shared/lib/permissions/question';
import { BROWSER_GRANT_TOOLS } from '../../../../shared/types/browser';
import type { PromptData, SocketPermissionProjection } from '../../../../shared/types/permissions';
import type { MobilePermission, MobileQuestion } from '../../../../shared/types/remote/mobile';
import { agentUserQuestionsSchema } from '../../trpc/routers/frink-task-signal';
import { listPendingQuestionProjections } from '../../claude/ask-user-question-approval';
import { getDatabase } from '../../db';
import { subAgentTitle } from '../../db/repos/sub-agents';
import {
  listPendingMoveChatRequests,
  listPendingPermissionRequests,
} from '../../socket/streaming/pending-permission';
import { mobileCallers, record, text } from './context';

/** More than this can't be reviewed on a phone. */
const MAX_DETAIL = 12_000;

/** What the words alone do not say, so the phone also gets all the tool was given. */
const SHOWS_INPUT: ReadonlySet<PermissionKind> = new Set(['flow', 'mcp', 'tool']);

/** What is asked, in the desktop's words, and the command, path or input it is about. */
function permissionWords({
  prompt,
  path,
  operation,
  projectName,
  reason,
}: SocketPermissionProjection): Pick<MobilePermission, 'title' | 'description'> {
  if (!prompt)
    return {
      title: 'Permission requested',
      description: [reason, path].filter(Boolean).join('\n\n'),
    };
  const { tool, pathLocation, input } = prompt;
  const kind = permissionKind(tool, operation === 'bash');
  const project = pathLocation === 'in-current-project' ? askedProject(projectName) : null;
  const question = permissionQuestion({ kind, tool, path, project });
  // A site is already named in the question, so only what would be sent there is left to show.
  const written = writtenSchema.safeParse(input).data;
  const about = kind === 'browser' ? (written ? writtenText(written) : '') : path;
  return {
    title: question.map(({ text: words }) => words).join(''),
    description: SHOWS_INPUT.has(kind) ? inputText(input) : about,
  };
}

/** Everything a tool was given, as JSON; empty when that is nothing. */
function inputText(input: PromptData['input']): string {
  const all = JSON.stringify(input ?? {}, null, 2);
  return all === '{}' ? '' : all;
}

function mobilePermission(permission: SocketPermissionProjection): MobilePermission {
  const { requestId, chatId, subChatId, prompt, type } = permission;
  const { title, description } = permissionWords(permission);
  const fits = description.length <= MAX_DETAIL;
  return {
    requestId,
    chatId,
    subChatId,
    title,
    description: fits
      ? description
      : 'This request is too large to review on mobile. Open Frink on your computer.',
    // Rich registration and persistent Flow grants are reviewed on desktop in this MVP.
    supported: fits && !prompt?.presentation && type !== 'flow_consent',
    ...(prompt?.tool === BROWSER_GRANT_TOOLS.send && { isSend: true }),
  };
}

/** Every open request, for the phone. Nothing here waits: the live activity counts them at once. */
export function mobilePermissions(): MobilePermission[] {
  const moves = listPendingMoveChatRequests().map(
    ({ requestId, chatId, subChatId, projectName }): MobilePermission => ({
      requestId,
      chatId,
      subChatId,
      title: 'Move chat',
      description: `Move to ${projectName}. Review this on your computer.`,
      supported: false,
    }),
  );
  return [...listPendingPermissionRequests().map(mobilePermission), ...moves].map((permission) => {
    const title = subAgentTitle(getDatabase(), permission.chatId);
    return title ? { ...permission, subAgentTitle: title } : permission;
  });
}

export function parkedQuestion(
  task: { id: string; status: string; result?: unknown },
  chatId: string,
  subChatId: string,
): MobileQuestion | null {
  if (task.status !== 'needs_attention') return null;
  const signal = record(record(task.result).agentSignal);
  if (!['awaiting_input', 'blocked', 'partial'].includes(text(signal.state))) return null;
  // A secret is entered only in Frink's desktop form; a phone reply would land in the chat.
  if (signal.secretRequest) return null;
  const parsed = agentUserQuestionsSchema.safeParse(signal.questions);
  return {
    id: task.id,
    source: 'parked',
    chatId,
    subChatId,
    title: text(signal.summary, 'The agent needs your input.'),
    questions: parsed.success ? parsed.data : [],
  };
}

/** `driving` is the sub-chat's already-looked-up driving task, saving a second lookup. */
export async function mobileQuestions(
  chatId: string,
  subChatId: string,
  fallbackTaskId: string | null,
  driving?: { task: Parameters<typeof parkedQuestion>[0] | null },
) {
  const live = listPendingQuestionProjections(subChatId)
    .filter((q) => q.chatId === chatId)
    .map((q): MobileQuestion => ({
      chatId: q.chatId,
      subChatId: q.subChatId,
      questions: q.questions,
      id: q.toolUseId,
      source: 'live',
      title: q.questions[0]?.header ?? 'Question',
    }));
  if (live.length) return live;
  const { task } =
    driving ?? (await mobileCallers.tasks.getDrivingTaskForSubChat({ subChatId, fallbackTaskId }));
  const parked = task && parkedQuestion(task, chatId, subChatId);
  return parked ? [parked] : [];
}
