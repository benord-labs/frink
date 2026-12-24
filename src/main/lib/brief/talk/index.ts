import { Notification } from 'electron';
import {
  isTalkReady,
  TALK_STARTED,
  TALK_STATE,
  type TalkSetup,
  type TalkState,
} from '../../../../shared/types/talk';
import type { TrayTarget } from '../../../../shared/types/tray';
import {
  type DownloadState,
  VOICE_CHUNK,
  type VoiceChunk,
  type VoiceEngine,
} from '../../../../shared/types/voice';
import { hideTalk, isTalkVisible, showBrief } from '../../../windows/brief';
import { showFrinkAt } from '../../../windows/tray';
import { getDefaultCredentialForType, isResolvedCredential } from '../../credentials';
import { broadcastToRenderer } from '../../socket/client';
import { getVoiceService } from '../../voice';
import { getListeningService } from '../../voice/listen';
import { rowOfTab } from '../gather';
import { readTalkAccepted, saveTalkAccepted } from '../store';
import { createHeld } from './acts';
import { createBrain } from './brain';
import { type Conversation, type ConversationDeps, openConversation } from './conversation';
import { isTalking, setTalk } from './current';
import { createHands, liveChats, liveNews, openClaude } from './live';

/** The panel that asked. */
export type TalkWindow = {
  isOpen: () => boolean;
  send: (channel: string, payload: TalkState | VoiceChunk) => void;
};

type TalkHost = Omit<
  ConversationDeps,
  'ear' | 'held' | 'senderId' | 'isShown' | 'show' | 'play'
> & {
  ear: () => ConversationDeps['ear'] & { install: { state: () => DownloadState } };
  voice: { state: () => DownloadState; engine: () => VoiceEngine | null };
  /** A conversation has begun. */
  started: () => void;
  hasLogin: () => Promise<boolean>;
  isPanelShown: () => boolean;
};

/** Talking to Frink: what it needs first, and the one conversation there can be. */
export function createTalk({ ear, hasLogin, isPanelShown, ...host }: TalkHost) {
  let current: Conversation | null = null;
  const held = createHeld(host.hands);
  const end = () => {
    current?.close();
    current = null;
    setTalk(null);
  };

  const setup = async (): Promise<TalkSetup> => ({
    accepted: readTalkAccepted(),
    hearing: ear().install.state(),
    voice: host.voice.engine() === 'elevenlabs' ? { kind: 'elevenlabs' } : host.voice.state(),
    hasLogin: await hasLogin(),
  });

  function begin(senderId: number | undefined, window: TalkWindow): void {
    end();
    const talk = openConversation({
      ...host,
      held,
      ear: ear(),
      senderId,
      isShown: window.isOpen,
      show(state) {
        // One that ended may still have a message to send, but the panel now shows the next one.
        if (state.phase === 'ended' && current && current !== talk) return;
        // A conversation that ended on a problem no longer keeps the panel open.
        if (state.problem && current === talk) setTalk(null);
        window.send(TALK_STATE, state);
      },
      play: (chunk) => window.send(VOICE_CHUNK, chunk),
    });
    current = talk;
    setTalk(end);
    host.started();
  }

  return {
    setup,
    accept: saveTalkAccepted,
    /** Begins a conversation in the asking window, or goes on with the open one. False when
     * something is missing or the panel has closed. */
    async start(senderId: number | undefined, window: TalkWindow): Promise<boolean> {
      if (!isTalking() && !(isTalkReady(await setup()) && isPanelShown())) return false;
      if (!isTalking()) begin(senderId, window);
      if (current) window.send(TALK_STATE, current.state());
      return true;
    },
    current: () => current,
    /** Something is about to be read aloud, which would be heard as the person's own words. */
    giveWay: () =>
      current?.stop({ text: 'Frink stopped listening so it could read aloud.', fix: 'retry' }),
  };
}

function notify(title: string, body: string): void {
  const notification = new Notification({ title, body });
  notification.on('click', () => showBrief());
  notification.show();
}

const openInFrink = (target: TrayTarget) => showFrinkAt(target);
const readCredential = () => getDefaultCredentialForType('claude-code');

export const talk = createTalk({
  ear: getListeningService,
  voice: {
    keepWarm: () => getVoiceService().keepWarm(),
    speak: (id, sentences, listener) => getVoiceService().speakReply(id, sentences, listener),
    stop: (id) => getVoiceService().stop(id),
    state: () => getVoiceService().install.state(),
    engine: () => getVoiceService().talkVoice(),
  },
  hasLogin: async () => isResolvedCredential(await readCredential()),
  openBrain: (events, tools) => createBrain(openClaude(readCredential, tools), events),
  chats: liveChats,
  hands: createHands(openInFrink),
  news: liveNews,
  rowOfTab,
  open: openInFrink,
  isPanelShown: isTalkVisible,
  hide: hideTalk,
  started: () => broadcastToRenderer(TALK_STARTED, {}),
  notify,
});
