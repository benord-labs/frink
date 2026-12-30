import type { Page } from '@playwright/test';
import type { BotTrail } from '@frink/shared/types/bot';
import type { MobileChatDetail, MobileMessage } from '@frink/shared/types/remote/mobile';
import type {
  MobileBot,
  MobileBotHome,
  MobileBotItem,
} from '@frink/shared/types/remote/mobile-bot';
import { openApp, type AppState } from './app';
import { NOW, chatFixture, overviewFixture } from './data';

const ago = (minutes: number) => NOW - minutes * 60_000;

export const LAMP =
  "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 300'><rect width='400' height='300' fill='%23dfe7dc'/><rect y='230' width='400' height='70' fill='%23b98f6a'/><path d='M150 60h100l34 90H116z' fill='%23f0b64a'/><path d='M196 150h8v78h-8z' fill='%23514438'/><ellipse cx='200' cy='232' rx='46' ry='9' fill='%23514438'/></svg>";

export function botItem(change: Partial<MobileBotItem> = {}): MobileBotItem {
  return {
    id: 'job-1',
    at: ago(4),
    app: { id: 'stockroom', name: 'Stockroom' },
    title: 'Message the seller',
    says: null,
    preview: null,
    state: 'done',
    summary: null,
    proofLink: null,
    hasPicture: false,
    ask: null,
    question: null,
    always: null,
    said: null,
    doing: null,
    ...change,
  };
}

/** An app that wants a yes, with what it would send and what "always" would allow. */
export const ASKS = botItem({
  id: 'job-ask',
  state: 'waiting',
  ask: 'permission',
  says: 'a lamp just came up for £12',
  title: 'Message the seller',
  preview: 'Hi! Is the brass lamp still around? I can pick it up tonight.',
  hasPicture: true,
  always: { sites: ['https://market.example'], why: 'to message sellers for you' },
});

const reply = (id: string, minutes: number, text: string): MobileMessage => ({
  id,
  role: 'assistant',
  text,
  at: ago(minutes),
  parts: [{ type: 'text', text }],
});
const said = (id: string, text: string): MobileMessage => ({
  id,
  role: 'user',
  text,
  parts: [{ type: 'text', text }],
});

export const MESSAGES: MobileMessage[] = [
  said('u1', 'remind me to water the plants at 2'),
  reply('a1', 60 * 25, 'Got it. **2 pm**, every day.'),
  said('u2', 'and keep an eye out for lamps?'),
  reply('a2', 90, 'On it. I’ll shout when one looks good.'),
];

/** Where a job's browser went: one page twice. */
export const TRAILS: BotTrail[] = [
  {
    id: 'job-1',
    title: 'Message the seller',
    app: 'Stockroom',
    at: ago(4),
    pages: [
      { url: 'https://market.example/inbox', ms: 3000 },
      { url: 'https://market.example/people/7', ms: 9000 },
      { url: 'https://market.example/inbox', ms: 2000 },
    ],
  },
];

export function botHome(change: Partial<MobileBotHome> = {}): MobileBotHome {
  return {
    profile: { name: 'Pip', body: 'pebble', colour: 'violet', hat: 'none' },
    status: 'idle',
    lastLine: 'On it. I’ll shout when one looks good.',
    unread: false,
    chatId: 'chat-bot',
    subChatId: 'sub-bot',
    needsLogin: false,
    doing: null,
    news: null,
    items: [],
    ...change,
  };
}

export function botChat(
  messages = MESSAGES,
  activity: MobileChatDetail['activity'] = 'idle',
): MobileChatDetail {
  return {
    ...chatFixture(activity),
    chat: { id: 'chat-bot', name: 'Pip', projectId: 'project-1' },
    subChatId: 'sub-bot',
    subChats: [{ id: 'sub-bot', name: 'Pip', activity }],
    messages,
  };
}

/** The app paired to a computer whose bot is as `home` says; change `state.home` to move it on. */
export async function openWithBot(
  page: Page,
  {
    home = botHome(),
    chat = botChat(),
    chatId = home.chatId,
    respond,
  }: {
    home?: MobileBotHome;
    chat?: MobileChatDetail;
    /** What the overview knows; null for a bot whose chat was never opened. */
    chatId?: string | null;
    respond?: AppState['respond'];
  } = {},
) {
  const bot = { home, chatId };
  const row = (): MobileBot => {
    const { profile, status, lastLine, unread } = bot.home;
    return { profile, status, lastLine, unread, chatId: bot.chatId };
  };
  const state = await openApp(page, {
    data: { chat },
    respond: async (input) => {
      const own = await respond?.(input);
      if (own !== undefined) return own;
      if (input.type === 'overview') return { ...overviewFixture(), bot: row() };
      if (input.type === 'botHome') {
        bot.chatId = bot.home.chatId;
        return bot.home;
      }
      if (input.type === 'botPicture') return { image: LAMP };
      if (input.type === 'botPages') return TRAILS;
      return undefined;
    },
  });
  return { state, bot };
}
