import { BOT_REPLY_TIMES } from '../../../shared/lib/bot/replies';
import { BOT_PROFILE, type BotHome, type BotItem } from '../../../shared/types/bot';

/** The bot with nothing done and nothing connected. */
export const BOT_HOME: BotHome = {
  profile: BOT_PROFILE,
  status: 'idle',
  needsYou: false,
  lastLine: null,
  unread: false,
  chatId: 'bot-chat',
  subChatId: 'bot-sub',
  needsLogin: false,
  live: null,
  instructions: '',
  staysOff: [],
  replyTimes: BOT_REPLY_TIMES,
  asksToSend: false,
  always: [],
  items: [],
  tasks: [],
};

/** An app that waits for a yes. */
export const BOT_ITEM: BotItem = {
  id: 'job-1',
  at: 0,
  app: { id: 'stockroom', name: 'Stockroom', icon: null },
  title: 'List the blue phone',
  says: null,
  preview: null,
  state: 'waiting',
  beginsAt: null,
  summary: null,
  proofLink: null,
  picture: null,
  ask: 'permission',
  question: null,
  always: null,
  said: null,
  live: null,
  subChatId: null,
};
