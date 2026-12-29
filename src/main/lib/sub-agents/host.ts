import { nativeImage } from 'electron';
import { type EncodedImage, toComposerCopy, toUserCopy } from '../chat-artifacts/encode';
import { copyIntoPasted } from '../claude/pasted-files';
import { getDatabase } from '../db';
import { getActiveFlowRunForSubChat } from '../db/repos/flow-runs';
import { awaitsLimit, getCarryOnEnabled } from '../limit-waits';
import { openTurnsFrozen } from '../limit-waits/open-turns';
import { readWakeHolds } from '../socket/claude-wake-hold';
import { type MessageSendPayload, sendMessage } from '../socket/client';
import { getActiveExecution } from '../socket/streaming/execution-registry';
import { listLiveStreamActivity } from '../socket/streaming/live-stream/registry';
import { turnError } from '../socket/streaming/live-stream/turn-error';

/** `background`: its turn is over, and its agent waits for work it left running. */
type Activity = 'running' | 'background' | 'idle';

function activityOf(subChatId: string): Activity {
  const streams = listLiveStreamActivity().filter((stream) => stream.subChatId === subChatId);
  if (getActiveExecution(subChatId) || streams.some(({ held }) => !held)) return 'running';
  const hold = readWakeHolds().get(subChatId);
  return streams.length > 0 || (hold && !hold.pump.isEnded()) ? 'background' : 'idle';
}

/** The parts of Frink a sub-agent runs on. Injection seam for tests; production keeps the defaults. */
export const subAgentHost = {
  now: (): number => Date.now(),
  /** Settles once the turn has started; it runs in this process, with no window needed.
   * `beforeSend` throws to refuse, before anything is saved. */
  send: (payload: MessageSendPayload, beforeSend: () => Promise<void>): Promise<void> =>
    sendMessage(payload, { rejectIfBusy: true, beforeSend }),
  activityOf,
  /** Whether a tab must not be sent anything yet: it works, waits for its usage limit to reset, or
   * belongs to a Flow that runs. */
  isMidWork: async (subChatId: string): Promise<boolean> =>
    activityOf(subChatId) === 'running' ||
    (await awaitsLimit(subChatId)) ||
    (await getActiveFlowRunForSubChat(getDatabase(), subChatId)) !== null,
  /** Ends the turns, with what they left running. */
  stopTurns: async (subChatIds: string[]): Promise<void> => {
    const { abortActiveExecutionsForSubChats } = await import('../socket/executor');
    abortActiveExecutionsForSubChats(subChatIds, 'sub-agent stopped');
  },
  turnError,
  isQuitting: openTurnsFrozen,
  /** Whether chats may go on by themselves after a restart. */
  mayCarryOn: getCarryOnEnabled,
  /** Copies a file to where the tab may read it unasked, and gives the copy's path. */
  keepFile: async (subChatId: string, sourcePath: string): Promise<string> =>
    (await copyIntoPasted({ subChatId, sourcePath })).filePath,
  /** The picture as two smaller JPEGs, the largest first. */
  smallerPictures: (path: string): Buffer[] => {
    const image = nativeImage.createFromPath(path);
    if (image.isEmpty()) return [];
    return [toUserCopy, toComposerCopy].map((copy): EncodedImage['bytes'] => copy(image).bytes);
  },
};

/** Injection seam for tests; production keeps the defaults. */
export const SUB_AGENT_TIMING = {
  pollMs: 500,
  /** How often a parent that is busy is looked at again. */
  wakeMs: 1_500,
  turnMs: 60 * 60_000,
};
