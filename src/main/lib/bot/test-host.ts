import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { appStorage, saveApp } from '../apps/installed';
import { claudeCodeCredentials } from '../db/schema';
import { freshDb, type TestDb } from '../db/test-utils/fresh-db';
import {
  callDynamicChatToolByName,
  clearCurrentExecutionChat,
  setCurrentExecutionChat,
} from '../mcp/dynamic-chat-server';
import type { McpToolResult } from '../mcp/tool-result';
import type { BotMode } from '../../../shared/types/bot';
import { botHost } from './host';

export const SHOP = 'https://shop.example';

/** What the pretend agent may do in its turn. */
export type AgentTurn = {
  chatId: string;
  subChatId: string;
  /** What it was sent. */
  text: string;
  signal: AbortSignal;
  /** Calls a tool of Frink's own server, the way its process would. */
  call: (name: string, args?: CallToolRequest['params']['arguments']) => Promise<McpToolResult>;
};
type Agent = (turn: AgentTurn) => Promise<McpToolResult | void>;

export const finishes: Agent = ({ call }) =>
  call('bot_finish', { ok: true, summary: 'Posted it.', proof: 'shop.example/1' });

/** Frink around the bot: a real database and tool server, and an agent the test writes. */
export class TestHost {
  db: TestDb;
  now = new Date(2026, 5, 10, 12, 0).getTime();
  agent: Agent = finishes;
  readonly notified: string[] = [];
  readonly closed: string[] = [];
  readonly turns = new Map<string, AbortController>();
  /** Everything each turn was sent, in order. */
  readonly sent: AgentTurn[] = [];

  constructor() {
    this.db = freshDb();
    this.db
      .insert(claudeCodeCredentials)
      .values({ id: 'login', type: 'claude-code', isDefault: true, accountLabel: 'Work' })
      .run();
    appStorage.getDatabase = () => this.db;
    Object.assign(botHost, {
      getDatabase: () => this.db,
      isAppRunning: () => true,
      now: () => this.now,
      send: async (chat: { chatId: string; subChatId: string }, text: string) =>
        this.run(chat, text),
      isTurnRunning: (subChatId: string) => this.turns.has(subChatId),
      stopTurn: async (subChatId: string) => {
        this.turns.get(subChatId)?.abort();
        this.turns.delete(subChatId);
      },
      turnError: () => null,
      closeBrowser: (chatId: string) => this.closed.push(chatId),
      notify: (title: string, body: string) => this.notified.push(`${title}: ${body}`),
      briefChanged: () => undefined,
    } satisfies Partial<typeof botHost>);
  }

  addApp(mode: BotMode = 'auto', id = 'stockroom', folder = '/apps/stockroom'): void {
    saveApp({
      id,
      name: id === 'stockroom' ? 'Stockroom' : id,
      description: '',
      origin: 'http://127.0.0.1:4321',
      page: '/',
      icon: null,
      mcp: { url: '/mcp', auth: 'bearer' },
      local: {
        folder,
        commands: { setup: null, start: 'node server.mjs' },
        hasRun: true,
        setupDue: false,
        bot: { sites: [SHOP], why: 'Post your listings', mode },
      },
    });
  }

  private run(chat: { chatId: string; subChatId: string }, text: string): void {
    const abort = new AbortController();
    this.turns.set(chat.subChatId, abort);
    const executionId = setCurrentExecutionChat(chat.chatId, chat.subChatId, '/home');
    const turn: AgentTurn = {
      ...chat,
      text,
      signal: abort.signal,
      call: (name, args) => callDynamicChatToolByName(name, args, executionId),
    };
    this.sent.push(turn);
    void this.agent(turn).finally(() => {
      clearCurrentExecutionChat(executionId);
      if (this.turns.get(chat.subChatId) === abort) this.turns.delete(chat.subChatId);
    });
  }
}

/** An agent that works until it is stopped. */
export const worksForever: Agent = ({ signal }) =>
  new Promise((resolve) => signal.addEventListener('abort', () => resolve()));
