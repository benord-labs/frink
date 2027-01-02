import { session } from 'electron';
import { getVoiceService } from '../../voice';
import { getBrowserRegistry } from '../../browser';
import { withOverlayHidden } from '../../browser/control';
import { BrowserCdp, snapshotPage } from '../../browser/driver';
import { isOwnersTurn } from '../../browser/hand-over';
import { BROWSER_PARTITION } from '../../browser/profile';
import { isPast, pointOf, readPoints } from '../../brief/read-points';
import type { BriefRow } from '../../../../shared/types/brief';
import type { EncodableImage } from '../../chat-artifacts';
import { chatArtifactsRoot } from '../../chat-artifacts/store';
import { listPendingQuestionSubChatIds } from '../../claude/ask-user-question-approval';
import type { NewestReply } from '../../db/repos/sub-chat-messages';
import { vendorPluginMcpStatus } from '../../mcp/runtime/vendor-plugin-mcp-status';
import { pairedPhones } from '../../mobile/paired-phones';
import { onStop } from '../../socket/client';
import { listLiveStreamActivity } from '../../socket/streaming/live-stream';
import { listPendingPermissionRequests } from '../../socket/streaming/pending-permission';
import { knownActivity, streamPartSchema } from '../../../windows/tray/activity';
import { subAgentHost } from '../../sub-agents/host';
import type { MessageSendPayload } from '../../socket/client';
import type { BotChat } from '../store';

const PICTURE_WIDTH = 480;

type ProofPage = {
  url: () => string;
  /** Whether it shows a field for a password, a code or a card. */
  asksSecret: () => Promise<boolean>;
  capture: () => Promise<EncodableImage>;
};

/** The parts of Frink the bot's own chat shows. Injection seam for tests; production keeps the
 * defaults. */
export const homeHost = {
  /** Sends the chat a message that Frink wrote; settles once its turn has started. */
  send: (payload: MessageSendPayload): Promise<void> =>
    subAgentHost.send(payload, async () => undefined),
  /** Whether the chat works, or waits for its usage limit to reset. */
  isMidWork: (subChatId: string): Promise<boolean> => subAgentHost.isMidWork(subChatId),
  isQuitting: (): boolean => subAgentHost.isQuitting(),
  onStop,
  artifactsRoot: () => chatArtifactsRoot(),
  /** What the bot is doing in a chat, in plain words; null when there are none for it. */
  doing: ({ subChatId }: BotChat): string | null => {
    const stream = listLiveStreamActivity().find((each) => each.subChatId === subChatId);
    return stream ? knownActivity(streamPartSchema.safeParse(stream.lastPart).data) : null;
  },
  /** Whether its reply uses a page now; a turn keeps its page until it is over. */
  isBrowsing: ({ chatId, subChatId }: BotChat): boolean => {
    const page = getBrowserRegistry().getSession(chatId)?.pageFor(subChatId);
    return page?.state().controller.kind === 'agent';
  },
  /** A small picture of the page it works on; null when there is none to see. */
  look: async ({ chatId, subChatId }: BotChat): Promise<string | null> => {
    const page = getBrowserRegistry().getSession(chatId)?.pageFor(subChatId);
    if (!page || page.tier === 'discarded' || !page.state().url || isOwnersTurn(chatId))
      return null;
    const image = await page.screenshot({ format: 'jpeg', quality: 60 }).catch(() => null);
    if (!image || image.isEmpty() || isOwnersTurn(chatId)) return null;
    const jpeg = image.resize({ width: PICTURE_WIDTH }).toJPEG(60);
    return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
  },
  /** The page a chat works on, to be kept as proof; null when there is none to see. */
  page: ({ chatId, subChatId }: BotChat): ProofPage | null => {
    const page = getBrowserRegistry().getSession(chatId)?.pageFor(subChatId);
    if (!page || page.tier === 'discarded' || isOwnersTurn(chatId)) return null;
    return {
      url: () => page.state().url,
      asksSecret: async () =>
        (await snapshotPage(BrowserCdp.for(page.webContents))).asksSecret || isOwnersTurn(chatId),
      capture: () =>
        withOverlayHidden(page.webContents, () =>
          page.screenshot({ format: 'png', overlay: 'hide' }),
        ),
    };
  },
  /** Whether a chat waits for the owner to allow or answer something. */
  isAsking: (subChatId: string): boolean =>
    listPendingQuestionSubChatIds().includes(subChatId) ||
    listPendingPermissionRequests().some((request) => request.subChatId === subChatId),
  /** Whether a chat's newest message has something the owner hasn't seen. */
  isUnread: (subChatId: string, newest: NewestReply): boolean =>
    isPast(readPoints()[subChatId], pointOf(subChatId, newest)),
  /** What waits for the owner anywhere in Frink. The brief, which reads the bot, puts its list here. */
  waitingInFrink: async (): Promise<BriefRow[]> => {
    throw new Error('The brief has not started');
  },
  /** Which connectors' tools a chat can use, and which still need a sign-in. */
  connectorTools: () => vendorPluginMcpStatus(),
  cookies: () => session.fromPartition(BROWSER_PARTITION).cookies.get({}),
  isPhonePaired: async (): Promise<boolean> => (await pairedPhones()).status().devices.length > 0,
  isVoiceReady: (): boolean => getVoiceService().talkVoice() !== null,
};
