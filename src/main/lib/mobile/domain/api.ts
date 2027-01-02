import { TRPCError } from '@trpc/server';
import {
  mobileRequestSchema,
  type MobileRequest,
  type MobileResponses,
} from '../../../../shared/types/remote/mobile';
import { answerBotRequest, isBotRequest } from './bot';
import { readChatPicture } from './pictures';
import {
  answerMobileQuestion,
  createMobileChat,
  deleteMobileChat,
  readMobileChat,
  respondMobilePermission,
  sendMobileMessage,
  stopMobileChat,
} from './chat';
import {
  readMobileComposer,
  setMobileAccount,
  setMobileMode,
  updateMobileComposer,
} from './composer';
import { MobileApiError, mobileCallers, requireChat, requireExecutionReady } from './context';
import { readMobileFlow, readMobileFlows, readMobileRun, resumeMobileNode } from './flows';
import { answerPeekRequest, isPeekRequest } from './peeks';
import { approveMobilePlan } from './plan';
import { readChatChanges } from './projections';
import { readMobileChats, readMobileOverview, readMobileProjects } from './read';
import { steerMobileMessage } from './steer';
import { runMobileTaskAction } from './tasks';
import { readMobileAppIcon } from '../apps';
import { unwatchMobileChat, watchMobileChat, type MobileWatchContext } from '../stream/watch';
import { botScope } from '../../bot/scope';
import { readNeeds } from '../../brief';
import { captureContained } from '../../sentry';
import { ownerWrote, waitOver } from '../../socket/streaming/live-stream/events';
import { PhoneSafeRefusal } from '../../trpc/routers/task-refusals';

/** The chats, each with what it waits on the person for, from the list the computer itself shows. */
async function readChats(request: Parameters<typeof readMobileChats>[0]) {
  const [page, needs] = await Promise.all([
    readMobileChats(request),
    readNeeds().catch((error) => {
      // The list of chats is worth more than its order.
      captureContained(error, { surface: 'mobile-chats' });
      return [];
    }),
  ]);
  // Newest first, so a chat's latest wait is the one that stays.
  const waits = new Map(needs.toReversed().map(({ chatId, title }) => [chatId, title]));
  return {
    ...page,
    items: page.items.map((chat) => {
      const asks = waits.get(chat.id);
      return asks ? { ...chat, waits: asks } : chat;
    }),
  };
}

// Reason: An exhaustive command switch keeps this transport boundary explicit.
// fallow-ignore-next-line complexity
async function dispatch(
  request: MobileRequest,
  watching: MobileWatchContext | undefined,
): Promise<MobileResponses[MobileRequest['type']]> {
  if (isBotRequest(request)) return answerBotRequest(request);
  if (isPeekRequest(request)) return answerPeekRequest(request);
  switch (request.type) {
    case 'overview':
      return readMobileOverview(request);
    case 'flows':
      return readMobileFlows();
    case 'flow':
      return readMobileFlow(request);
    case 'run':
      return readMobileRun(request.id);
    case 'chats':
      return readChats(request);
    case 'projects':
      return readMobileProjects();
    case 'chat':
      return readMobileChat(request);
    case 'chatPicture': {
      const { subChat } = await requireChat(request.chatId, request.subChatId);
      return { image: await readChatPicture(subChat.id, request.picture) };
    }
    case 'createChat':
      return createMobileChat(request);
    case 'sendMessage':
      // Said first: a chat that is busy refuses the message, but its words may take back a yes.
      if (botScope(request.subChatId)) return sendMobileMessage(request);
      ownerWrote(request.subChatId, request.text, request.requestId);
      return sendMobileMessage(request).catch((error) => {
        waitOver(request.subChatId, request.requestId);
        throw error;
      });
    case 'steerMessage':
      return steerMobileMessage(request);
    case 'stopChat':
      return stopMobileChat(request);
    case 'deleteChat':
      return deleteMobileChat(request);
    case 'answerQuestion':
      return answerMobileQuestion(request);
    case 'respondPermission':
      return respondMobilePermission(request);
    case 'approvePlan':
      return approveMobilePlan(request);
    case 'composer':
      return readMobileComposer(request);
    case 'updateComposer':
      return updateMobileComposer(request);
    case 'setMode':
      return setMobileMode(request);
    case 'setAccount':
      return setMobileAccount(request);
    case 'resumeNode':
      return resumeMobileNode(request);
    case 'completeTask':
    case 'continueTask':
      return runMobileTaskAction(request);
    case 'startFlow': {
      requireExecutionReady();
      const run = await mobileCallers.flows.startRun({
        flowId: request.id,
        idempotencyKey: `mobile:${request.requestId}`,
      });
      return { id: run.id };
    }
    case 'setFlowEnabled':
      await mobileCallers.flows.update({ id: request.id, is_enabled: request.enabled });
      return { ok: true };
    case 'cancelRun':
      // The Flow engine aborts registered providers before persisting cancellation.
      await mobileCallers.flows.cancelRun({ runId: request.id });
      return { ok: true };
    case 'watchChat':
      return watchMobileChat(request, watching);
    case 'unwatchChat':
      return unwatchMobileChat(request, watching);
    case 'appIcon':
      return readMobileAppIcon(request.id);
    case 'appUnopened':
      captureContained(new Error('A phone could not serve an app'), { surface: 'mobile-apps' });
      return { ok: true };
    case 'chatChanges':
      return readChatChanges((await requireChat(request.chatId)).chat, request.summaryOnly);
  }
}

/** `watching` is where live chat watches go; only requests over an encrypted channel name one. */
export async function executeMobileRequest(
  request: MobileRequest,
  watching?: MobileWatchContext,
): Promise<MobileResponses[MobileRequest['type']]> {
  const parsed = mobileRequestSchema.safeParse(request);
  if (!parsed.success) throw new MobileApiError(400, 'Invalid mobile request.');
  try {
    return await dispatch(parsed.data, watching);
  } catch (error) {
    if (error instanceof MobileApiError) throw error;
    if (error instanceof TRPCError && error.code === 'NOT_FOUND')
      throw new MobileApiError(404, 'This item no longer exists.');
    if (error instanceof TRPCError && ['CONFLICT', 'PRECONDITION_FAILED'].includes(error.code)) {
      // Only an authored refusal marked phone-safe shows its own message; any other stays generic.
      throw new MobileApiError(
        409,
        error instanceof PhoneSafeRefusal
          ? error.message
          : 'This item changed. Refresh and try again.',
      );
    }
    // The phone only sees this generic message, so the real fault is reported here.
    captureContained(error, { surface: 'mobile-api', stage: parsed.data.type });
    throw new MobileApiError(500, 'Frink could not complete this request. Try again.');
  }
}
