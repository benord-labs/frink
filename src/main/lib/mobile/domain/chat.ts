import { buildAnswerMessage } from '../../../../shared/lib/agent-questions/answered-questions';
import {
  HIDDEN_WAKE_MARKER,
  isHiddenWakeMessage,
  stripHiddenWakeMarker,
} from '../../../../shared/lib/message-markers/hidden-wake-marker';
import { stripMessageMarkers } from '../../../../shared/lib/message-markers/strip-message-markers';
import {
  extractCanonicalPlanTextForFilter,
  filterCanonicalPlanParts,
  type CanonicalPlanPartLike,
} from '../../../../shared/plan-parts-filter';
import { SUBAGENT_TEXT_PART_TYPE } from '../../../../shared/subagent-parts';
import { chatArtifactLabel, isChatArtifactPart } from '../../../../shared/types/chat-artifacts';
import {
  type ApprovedPlanContext,
  findApprovablePlan,
  isFrinkPlanMessagePartType,
  type PlanMessageLike,
  stripPlanFrontmatter,
} from '../../../../shared/types/plan';
import type {
  MobileActivity,
  MobileChatDetail,
  MobileMessage,
  MobileMessagePart,
  MobileRequest,
} from '../../../../shared/types/remote/mobile';
import {
  listPendingQuestionProjections,
  resolvePendingToolApproval,
} from '../../claude/ask-user-question-approval';
import { getDatabase } from '../../db';
import { getProjectById } from '../../db/repos/projects';
import { readWakeHolds } from '../../socket/claude-wake-hold';
import { sendMessage, sendPermissionResponse, sendStop } from '../../socket/client';
import { ChatBusyError, DuplicateMessageError } from '../../socket/execution/send-admission';
import { getActiveExecution } from '../../socket/streaming/execution-registry';
import { getLiveStreamSeed } from '../../socket/streaming/live-stream';
import { listPendingPermissionRequests } from '../../socket/streaming/pending-permission';
import {
  MobileApiError,
  mobileCallers,
  record,
  requireChat,
  requireExecutionReady,
  text,
} from './context';
import { mobilePermissions, mobileQuestions } from './questions';
import { resolveMobileAttachments } from './attachments';
import { isImagePart, projectMentions, projectMentionsAsText } from './projections';

type StreamStatus = 'active' | 'held' | 'settling' | 'settled' | 'error';
type ToolState = Extract<MobileMessagePart, { type: 'tool' }>['state'];

// An unfinished tool call takes its state from the stream that owns it; any other stream state
// leaves the outcome genuinely unknown.
const unfinishedToolStates: Partial<Record<StreamStatus, ToolState>> = {
  active: 'running',
  settled: 'interrupted',
  error: 'interrupted',
};

function toolState(part: Record<string, unknown>, streamStatus?: StreamStatus): ToolState {
  if (part.state === 'output-error') return 'failed';
  if (part.state === 'output-available')
    return record(part.output).success === false ? 'failed' : 'completed';
  if (part.state !== 'input-available' && part.state !== 'input-streaming') return 'unknown';
  return (streamStatus && unfinishedToolStates[streamStatus]) || 'unknown';
}

/** Text as the phone shows it. Mention tokens are the composer's, so only a user's text has them;
 * an agent that writes one is quoting it, and the desktop shows it as written too. */
function textParts(body: string, role: string): MobileMessagePart[] {
  // Markers go first, so the badge runs describe the text exactly as the phone shows it.
  if (role === 'user') return projectMentions(stripMessageMarkers(stripHiddenWakeMarker(body)));
  const trimmed = body.trim();
  return trimmed ? [{ type: 'text', text: trimmed }] : [];
}

type TextPart = Extract<MobileMessagePart, { type: 'text' }>;

/** Appends a part's text on a new line, keeping both parts' badge runs. */
function appendText(into: TextPart, next: TextPart) {
  if (into.runs || next.runs)
    into.runs = [
      ...(into.runs ?? [{ text: into.text }]),
      { text: '\n' },
      ...(next.runs ?? [{ text: next.text }]),
    ];
  into.text += `\n${next.text}`;
}

function toolPart(
  part: Record<string, unknown>,
  id: string,
  streamStatus?: StreamStatus,
): MobileMessagePart[] {
  const name = text(part.toolName, String(part.type).slice(5)).trim();
  if (!name) return [];
  return [
    {
      type: 'tool',
      id: text(part.toolCallId).trim() || id,
      name,
      state: toolState(part, streamStatus),
    },
  ];
}

function messagePartProjection(
  value: unknown,
  id: string,
  role: string,
  streamStatus?: StreamStatus,
): MobileMessagePart[] {
  const part = record(value);
  if (isImagePart(part)) return [{ type: 'attachment', kind: 'image', name: 'Image' }];
  if (isChatArtifactPart(part))
    return [{ type: 'attachment', kind: 'image', name: chatArtifactLabel(part.data) }];
  if (part.type === 'text') return textParts(text(part.text), role);
  if (part.type === SUBAGENT_TEXT_PART_TYPE)
    return textParts(text(record(part.input).text), 'assistant');
  if (typeof part.type !== 'string') return [];
  if (isFrinkPlanMessagePartType(part.type)) {
    const plan = record(part.input);
    const body = stripPlanFrontmatter(text(plan.planText));
    return body ? [{ type: 'plan', id: text(plan.planId) || id, text: body }] : [];
  }
  if (!part.type.startsWith('tool-')) return [];
  // Keyed on the tool name, not state: the marker's state reads 'unknown' once its stream expires.
  if (part.toolName === 'Steer') {
    const steered = projectMentionsAsText(text(record(part.input).text));
    return steered.text ? [{ type: 'steer', ...steered }] : [];
  }
  return toolPart(part, id, streamStatus);
}

function messageProjection(value: unknown, streamStatus?: StreamStatus): MobileMessage | null {
  const message = record(value);
  if (typeof message.id !== 'string' || typeof message.role !== 'string') return null;
  const raw = (Array.isArray(message.parts) ? message.parts : []).map(
    record,
  ) as CanonicalPlanPartLike[];
  // As desktop shows it: plan markdown the agent also wrote as prose appears once, in the plan.
  const rawParts = filterCanonicalPlanParts(raw, extractCanonicalPlanTextForFilter(raw));
  const status = record(message.metadata).interruptedBy ? 'settled' : streamStatus;
  const { role } = message;
  // The marker leads the message's first words; a user's projected text no longer carries it.
  const firstWords = rawParts
    .filter((part) => part.type === 'text')
    .map((part) => text(record(part).text).trimStart())
    .find(Boolean);
  if (role === 'user' && isHiddenWakeMessage(firstWords ?? '')) return null;
  const parts: MobileMessagePart[] = [];
  rawParts.forEach((part, index) => {
    for (const projected of messagePartProjection(part, `${message.id}:${index}`, role, status)) {
      const previous = parts.at(-1);
      if (projected.type === 'text' && previous?.type === 'text') appendText(previous, projected);
      else parts.push(projected);
    }
  });
  const body = parts
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
  return {
    id: message.id,
    role: message.role,
    text: stripMessageMarkers(stripHiddenWakeMarker(body)),
    parts: parts.map((part) =>
      part.type === 'text' && role !== 'user'
        ? { type: 'text', text: stripMessageMarkers(stripHiddenWakeMarker(part.text)) }
        : part,
    ),
  };
}

export function mergeMobileTranscript(
  history: unknown[],
  seed: ReturnType<typeof getLiveStreamSeed>,
): MobileMessage[] {
  const messages = new Map<string, MobileMessage>();
  const statuses = new Map(
    [...seed.terminals, ...seed.streams].map((stream) => [
      stream.assistantMessageId,
      stream.status,
    ]),
  );
  for (const raw of history) {
    const message = messageProjection(raw, statuses.get(text(record(raw).id)));
    if (message) messages.set(message.id, message);
  }
  for (const stream of [...seed.terminals, ...seed.streams]) {
    if (!stream.parts?.length) continue;
    if (stream.status !== 'active' && messages.has(stream.assistantMessageId)) continue;
    const message = messageProjection(
      { id: stream.assistantMessageId, role: 'assistant', parts: stream.parts },
      stream.status,
    );
    if (message) messages.set(message.id, message);
  }
  return [...messages.values()];
}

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

export async function readMobileChat(
  input: Extract<MobileRequest, { type: 'chat' }>,
): Promise<MobileChatDetail> {
  const { chat, subChat } = await requireChat(input.id, input.subChatId);
  const historyInput = {
    subChatId: subChat.id,
    limit: 50,
    beforeMessageId: input.beforeMessageId,
  };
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
    ),
    hasMore: history.hasMore,
    activity,
    // A live run owns the conversation even before its own task exists, as the send check treats it.
    kind: run || task?.flowRunId ? 'flow' : 'chat',
    error:
      activity === 'idle' && seed.terminals.at(-1)?.status === 'error'
        ? 'The response failed. Open Frink on your computer to see why.'
        : null,
    questions: await mobileQuestions(chat.id, subChat.id, chat.taskId, { task }),
    permissions: mobilePermissions().filter(
      (entry) => entry.chatId === chat.id && entry.subChatId === subChat.id,
    ),
    pendingPlanId: (activity === 'idle' && !input.beforeMessageId && plan?.planId) || null,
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
    ? await resolveMobileAttachments(input.attachments, {
        chatId: chat.id,
        subChatId: input.subChatId,
      })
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
  return { ok: true as const };
}
