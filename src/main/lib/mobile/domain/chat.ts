import { buildAnswerMessage } from '../../../../shared/lib/agent-questions/answered-questions';
import { limitWaitCopy } from '../../../../shared/lib/limit-wait';
import { HIDDEN_WAKE_MARKER } from '../../../../shared/lib/message-markers/hidden-wake-marker';
import type { LimitWait } from '../../../../shared/types/limit-wait';
import {
  type ApprovedPlanContext,
  findApprovablePlan,
  type PlanMessageLike,
} from '../../../../shared/types/plan';
import type {
  MobileActivity,
  MobileChatDetail,
  MobileRequest,
} from '../../../../shared/types/remote/mobile';
import {
  listPendingQuestionProjections,
  resolvePendingToolApproval,
} from '../../claude/ask-user-question-approval';
import { isBotHome, readProfile } from '../../bot/home/store';
import { captureContained } from '../../sentry';
import { getDatabase } from '../../db';
import { getProjectById } from '../../db/repos/projects';
import { listLimitWaits } from '../../limit-waits';
import { workingAgentCalls } from '../../socket/agent-activity';
import { readWakeHolds } from '../../socket/claude-wake-hold';
import { sendMessage, sendPermissionResponse, sendStop } from '../../socket/client';
import { ChatBusyError, DuplicateMessageError } from '../../socket/execution/send-admission';
import { stopSubAgentsOf } from '../../sub-agents';
import { getActiveExecution } from '../../socket/streaming/execution-registry';
import { getLiveStreamSeed } from '../../socket/streaming/live-stream';
import { listPendingPermissionRequests } from '../../socket/streaming/pending-permission';
import {
  MobileApiError,
  mobileCallers,
  record,
  requireChat,
  requireExecutionReady,
} from './context';
import { mobilePermissions, mobileQuestions } from './questions';
import { resolveMobileAttachments } from './attachments';
import { mergeMobileTranscript, readAgentsOf } from './projections';

/** A held stream is parked on background work; anything else live is a running response. */
export function subChatActivity(subChatId: string): MobileActivity {
  const streams = getLiveStreamSeed(subChatId).streams;
  if (getActiveExecution(subChatId) || streams.some((stream) => stream.status !== 'held'))
    return 'running';
  return streams.length ? 'background' : 'idle';
}

/** Not finished yet: responding, waiting on background work, or a wait that is over while its
 * CLI is still writing (the hold stays registered until its pump ends). */
export function subChatBusy(subChatId: string): boolean {
  const hold = readWakeHolds().get(subChatId);
  return subChatActivity(subChatId) !== 'idle' || (!!hold && !hold.pump.isEnded());
}

/** The desktop's line names its Continue button, which the phone's chat does not have. */
const QUESTION_CUT_OFF =
  'Frink closed before you answered this question. Send a message to carry on.';

/** The provider's own words stay on the computer: they may name files or quote what a command said. */
const REPLY_FAILED = 'The reply stopped early. Send a message to carry on.';
/** Another message would fail the same way until the chat has a login. */
const LOGIN_REMOVED = 'This chat’s login was removed. Tap the model below to pick another.';

/** What a usage limit or a restart that stopped a chat says, as the desktop words it. */
function waitLine(wait: LimitWait): string | undefined {
  const carriesOn = wait.state === 'waiting' && wait.resumeAt !== null;
  if (wait.restart?.asking && !carriesOn) return QUESTION_CUT_OFF;
  return limitWaitCopy(wait, Date.now(), process.platform === 'darwin')?.line;
}

/** Why an idle chat stands still, when it does: the provider's limit as the desktop words it, else
 * that its last reply failed. */
async function stoppedLine(
  chatId: string,
  subChatId: string,
  { terminals }: ReturnType<typeof getLiveStreamSeed>,
): Promise<string | null> {
  const wait = listLimitWaits().find((entry) => entry.subChatId === subChatId);
  const line = wait && waitLine(wait);
  if (line) return line;
  if (terminals.at(-1)?.status !== 'error') return null;
  const account = await mobileCallers.claudeCode.getResolvedAccount({ chatId }).catch((error) => {
    // The chat itself is worth more than why it stopped.
    captureContained(error, { surface: 'mobile-chat-stopped' });
    return null;
  });
  return account?.isBlocked ? LOGIN_REMOVED : REPLY_FAILED;
}

export async function readMobileChat(
  input: Extract<MobileRequest, { type: 'chat' }>,
): Promise<MobileChatDetail> {
  const { chat, subChat } = await requireChat(input.id, input.subChatId);
  const { beforeMessageId } = input;
  const historyInput = { subChatId: subChat.id, limit: 50, beforeMessageId };
  let history = await mobileCallers.chats.getSubChatMessages(historyInput);
  const seed = getLiveStreamSeed(subChat.id);
  if (
    !input.beforeMessageId &&
    seed.terminals.some(
      (terminal) =>
        terminal.durability === 'committed' &&
        !history.messages.some((message) => record(message).id === terminal.assistantMessageId),
    )
  ) {
    history = await mobileCallers.chats.getSubChatMessages(historyInput);
  }
  const activity = subChatActivity(subChat.id);
  const plan = findApprovablePlan(history.messages as PlanMessageLike[], subChat.mode === 'plan');
  const { task, run } = await mobileCallers.tasks.getDrivingTaskForSubChat({
    subChatId: subChat.id,
    fallbackTaskId: chat.taskId,
  });
  return {
    chat: { id: chat.id, name: chat.name ?? 'Untitled chat', projectId: chat.projectId },
    subChatId: subChat.id,
    subChats: chat.subChats.map((sub) => ({
      id: sub.id,
      name: sub.name ?? 'Chat',
      activity: sub.id === subChat.id ? activity : subChatActivity(sub.id),
    })),
    messages: mergeMobileTranscript(
      history.messages,
      input.beforeMessageId ? { streams: [], terminals: [] } : seed,
      {
        subChatId: subChat.id,
        agents: await readAgentsOf(subChat.id),
        working: workingAgentCalls(subChat.id),
      },
    ),
    hasMore: history.hasMore,
    activity,
    // A live run owns the conversation even before its own task exists, as the send check treats it.
    kind: run || task?.flowRunId ? 'flow' : 'chat',
    error: activity === 'idle' ? await stoppedLine(chat.id, subChat.id, seed) : null,
    questions: await mobileQuestions(chat.id, subChat.id, chat.taskId, { task }),
    permissions: mobilePermissions().filter(
      (entry) => entry.chatId === chat.id && entry.subChatId === subChat.id,
    ),
    pendingPlanId: (activity === 'idle' && !input.beforeMessageId && plan?.planId) || null,
    ...(isBotHome(getDatabase(), chat.id) && { bot: readProfile(getDatabase()) }),
  };
}

export async function createMobileChat(input: Extract<MobileRequest, { type: 'createChat' }>) {
  if (!(await getProjectById(getDatabase(), input.projectId)))
    throw new MobileApiError(404, 'Project not found.');
  const chat = await mobileCallers.chats.create({
    projectId: input.projectId,
    name: input.name,
    mode: input.mode ?? 'agent',
    useWorktree: input.useWorktree ?? true,
  });
  return { chatId: chat.id, subChatId: chat.subChats[0].id };
}

/** Permanently deletes an ordinary chat, as desktop's "Delete chat permanently" does. A chat that
 *  belongs to a task or a running Flow is left to desktop, which asks what to do with that work. */
export async function deleteMobileChat(input: Extract<MobileRequest, { type: 'deleteChat' }>) {
  const { chat } = await requireChat(input.chatId);
  const drivers = await Promise.all(
    chat.subChats.map((subChat) =>
      mobileCallers.tasks.getDrivingTaskForSubChat({ subChatId: subChat.id, fallbackTaskId: null }),
    ),
  );
  if (chat.taskId || drivers.some(({ run }) => run))
    throw new MobileApiError(
      409,
      'This chat belongs to a task or Flow. Delete it from Frink on your computer.',
    );
  await mobileCallers.chats.delete({ id: chat.id });
  return { ok: true as const };
}

type SendInput = {
  chatId: string;
  subChatId: string;
  requestId: string;
  text: string;
  attachments?: string[];
};
export async function sendMobileMessage(
  input: SendInput,
  extra?: {
    expectedFlowTaskId?: string;
    metadata?: { answeredQuestions: Array<{ label: string; answer: string }> };
    /** A plan approval: the mode it switches to and the plan the turn implements. */
    mode?: 'agent';
    approvedPlanContext?: ApprovedPlanContext;
    /** A last check while the send is admitted and nothing is saved; it throws to refuse. */
    confirm?: () => void | Promise<void>;
  },
) {
  const message = input.text.replaceAll(HIDDEN_WAKE_MARKER, '').trim();
  if (!message && !input.attachments?.length) {
    throw new MobileApiError(400, 'Write a message before sending.');
  }
  const { chat } = await requireChat(input.chatId, input.subChatId);
  const attachments = input.attachments?.length
    ? await resolveMobileAttachments(
        input.attachments,
        { chatId: chat.id, subChatId: input.subChatId },
        isBotHome(getDatabase(), chat.id),
      )
    : null;
  // Same layout as a desktop send: file mentions lead the text part, images follow it.
  const mentions = attachments?.fileMentions.join(' ') ?? '';
  const payload: Parameters<typeof sendMessage>[0] = {
    chatId: chat.id,
    subChatId: input.subChatId,
    projectId: chat.projectId ?? '',
    userMessage: {
      id: input.requestId,
      role: 'user',
      parts: [
        { type: 'text', text: mentions ? `${mentions} ${message}` : message },
        ...(attachments?.imageParts ?? []),
      ],
      metadata: extra?.metadata,
    },
    expectedFlowTaskId: extra?.expectedFlowTaskId,
    mode: extra?.mode,
    approvedPlanContext: extra?.approvedPlanContext,
  };
  try {
    await sendMessage(payload, {
      rejectIfBusy: true,
      // Reason: Validate execution readiness and Flow ownership inside one send admission.
      // fallow-ignore-next-line complexity
      beforeSend: async () => {
        const { task, run } = await mobileCallers.tasks.getDrivingTaskForSubChat({
          subChatId: input.subChatId,
          fallbackTaskId: chat.taskId,
        });
        // Only the window sends a Flow step's prompt; a plain chat's turn runs without one.
        if (run || task) requireExecutionReady();
        await extra?.confirm?.();
        if (
          (extra?.expectedFlowTaskId &&
            (task?.id !== extra.expectedFlowTaskId || task.status !== 'needs_attention')) ||
          (run && (!task || task.status !== 'needs_attention'))
        ) {
          throw new MobileApiError(
            409,
            'This Flow is running or has changed. Open its current step to continue.',
          );
        }
        if (task?.flowRunId) payload.expectedFlowTaskId = task.id;
        // Approving starts a reviewed task, only once the turn is sure to run.
        if (extra?.approvedPlanContext && task?.status === 'plan_ready')
          await mobileCallers.tasks.startExecution({ taskId: task.id });
      },
    });
  } catch (error) {
    if (error instanceof ChatBusyError || error instanceof DuplicateMessageError)
      throw new MobileApiError(409, error.message);
    if (record(error).category === 'FLOW_RUN_ENDED')
      throw new MobileApiError(409, 'This Flow step changed. Refresh the chat before replying.');
    // The reply is kept: the paused run continues with it once it takes a slot back.
    if (record(error).category !== 'FLOW_RUN_RESUMING') throw error;
  }
  await attachments?.release();
  return { ok: true as const };
}

export async function answerMobileQuestion(
  input: Extract<MobileRequest, { type: 'answerQuestion' }>,
  confirm?: () => void | Promise<void>,
) {
  const { chat } = await requireChat(input.chatId, input.subChatId);
  if (input.source === 'live') {
    const held = listPendingQuestionProjections(input.subChatId).find(
      (entry) => entry.chatId === input.chatId && entry.toolUseId === input.id,
    );
    if (!held) throw new MobileApiError(409, 'This question has already closed.');
    validateAnswers(held.questions, input.answers);
    requireExecutionReady();
    if (
      !resolvePendingToolApproval(input.id, {
        approved: true,
        updatedInput: { questions: held.questions, answers: input.answers },
      })
    ) {
      throw new MobileApiError(409, 'This question has already closed.');
    }
  } else {
    const questions = await mobileQuestions(chat.id, input.subChatId, chat.taskId);
    const pending = questions.find((entry) => entry.source === 'parked' && entry.id === input.id);
    if (!pending) throw new MobileApiError(409, 'This task changed. Refresh before answering.');
    validateAnswers(pending.questions, input.answers);
    const answer = pending.questions.length
      ? buildAnswerMessage(pending.questions, input.answers)
      : { text: Object.values(input.answers).join('\n\n') };
    if (!answer) throw new MobileApiError(400, 'Choose or write an answer.');
    await sendMobileMessage(
      { ...input, text: answer.text },
      {
        expectedFlowTaskId: pending.id,
        confirm,
        ...('metadata' in answer ? { metadata: answer.metadata } : {}),
      },
    );
  }
  return { ok: true as const };
}

function validateAnswers(
  questions: Array<{ question: string }>,
  answers: Record<string, string>,
): void {
  if (
    !Object.keys(answers).length ||
    (questions.length > 0 &&
      (Object.keys(answers).some(
        (key) => !questions.some((question) => question.question === key),
      ) ||
        questions.some((question) => !answers[question.question]?.trim())))
  )
    throw new MobileApiError(400, 'Answer each question before sending.');
}

export async function respondMobilePermission(
  input: Extract<MobileRequest, { type: 'respondPermission' }>,
) {
  await requireChat(input.chatId, input.subChatId);
  const pending = listPendingPermissionRequests().find(
    (entry) =>
      entry.requestId === input.requestId &&
      entry.chatId === input.chatId &&
      entry.subChatId === input.subChatId,
  );
  if (!pending) throw new MobileApiError(409, 'This permission request has already closed.');
  if (!mobilePermissions().find((entry) => entry.requestId === pending.requestId)?.supported) {
    throw new MobileApiError(409, 'Review this request on your computer.');
  }
  if (input.approved) requireExecutionReady();
  sendPermissionResponse({
    chatId: pending.chatId,
    subChatId: pending.subChatId,
    requestId: pending.requestId,
    approved: input.approved,
  });
  return { ok: true as const };
}

function executionIdentity(subChatId: string): string {
  return [
    getActiveExecution(subChatId)?.streamEpoch,
    ...getLiveStreamSeed(subChatId).streams.map((stream) => stream.streamEpoch),
  ]
    .filter(Boolean)
    .join('|');
}

export async function stopMobileChat(input: Extract<MobileRequest, { type: 'stopChat' }>) {
  const { chat } = await requireChat(input.chatId, input.subChatId);
  const execution = executionIdentity(input.subChatId);
  const { run } = await mobileCallers.tasks.getDrivingTaskForSubChat({
    subChatId: input.subChatId,
    fallbackTaskId: chat.taskId,
  });
  if (!execution || execution !== executionIdentity(input.subChatId))
    throw new MobileApiError(409, 'This response changed. Refresh before stopping it.');
  if (run) await mobileCallers.flows.cancelRun({ runId: run.id });
  else sendStop({ chatId: input.chatId, subChatId: input.subChatId });
  await stopSubAgentsOf([input.subChatId]);
  return { ok: true as const };
}
