import { randomUUID } from 'node:crypto';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { appStorage, saveApp } from '../apps/installed';
import { claudeCodeCredentials } from '../db/schema';
import { appendUserMessage, updateSubChatMessages } from '../db/repos/sub-chats';
import { freshDb, type TestDb } from '../db/test-utils/fresh-db';
import {
  callDynamicChatToolByName,
  clearCurrentExecutionChat,
  setCurrentExecutionChat,
} from '../mcp/dynamic-chat-server';
import type { McpToolResult } from '../mcp/tool-result';
import type { BotMode } from '../../../shared/types/bot';
import { forgetLimit } from './limit';
import type { BriefRow } from '../../../shared/types/brief';
import { forgetShown } from './home/consent';
import { homeHost } from './home/host';
import { readHome } from './home/store';
import type { MessageSendPayload } from '../socket/client';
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
  /** Nobody is at the computer. */
  idleSeconds = 3_600;
  services: Awaited<ReturnType<typeof botHost.connectedServices>> = { reached: [], missed: [] };
  /** Where screenshots are kept. */
  shots = '/nowhere';
  /** Reads pages for apps in place of the browser. */
  reader: typeof botHost.readPage = async ({ url }) => ({ end: 'read', url, json: '[]' });
  /** Every page kept open for apps, in order. */
  readonly keptPages: Array<{ isOpen: boolean }> = [];
  /** The computer goes to sleep. */
  sleep: () => void = () => undefined;
  readonly notified: string[] = [];
  /** The messages Frink itself wrote to the bot's own chat, and how its replies to them go. */
  readonly woken: MessageSendPayload[] = [];
  reply: 'works' | 'fails' | 'refuses' | 'takes long' = 'works';
  /** The bot's own chat is in the middle of a reply. */
  isMidWork = false;
  /** Off while the computer is only up by itself for a moment. */
  isAwake = true;
  /** How long it has been awake, standing still while it sleeps. */
  awakeMs = (): number => performance.now();
  /** The owner presses Stop in a chat. */
  stop: (chat: { chatId: string; subChatId: string }) => void = () => undefined;
  /** What the brief lists as waiting for the owner. */
  waitingInFrink: BriefRow[] = [];
  readonly closed: string[] = [];
  /** The tabs of each chat's browser, and who is told of them. */
  private readonly tabs = new Map<string, Array<{ pageId: string; url: string }>>();
  private readonly telling = new Map<string, () => void>();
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
      readOnlyTools: async () => ['get_phone'],
      toolMarks: async () => ({ reads: ['get_phone'], adds: ['tick_off'] }),
      connectedServices: async (keptOut: string[]) => ({
        reached: this.services.reached.filter(({ name }) => !keptOut.includes(name)),
        missed: this.services.missed.filter((name) => !keptOut.includes(name)),
      }),
      servicesLookedIn: () => [
        ...this.services.reached.map(({ name }) => name),
        ...this.services.missed,
      ],
      now: () => this.now,
      awakeMs: () => this.awakeMs(),
      isAwakeToStay: () => this.isAwake,
      idleSeconds: () => this.idleSeconds,
      send: async (chat: { chatId: string; subChatId: string }, text: string) =>
        this.run(chat, text),
      isTurnRunning: (subChatId: string) => this.turns.has(subChatId),
      stopTurn: async (subChatId: string) => {
        this.turns.get(subChatId)?.abort();
        this.turns.delete(subChatId);
      },
      isSettling: () => false,
      dropSession: async () => undefined,
      turnError: () => null,
      limitBeforeWork: () => null,
      claudeAccount: () => 'owner',
      closeBrowser: (chatId: string) => this.closed.push(chatId),
      onPages: (chatId, listener) => {
        const tell = (): void => listener(this.tabs.get(chatId) ?? []);
        this.telling.set(chatId, tell);
        tell();
        return () => void this.telling.delete(chatId);
      },
      /** The chat's own page is its first tab. */
      pageUrl: ({ chatId }, pageId = 'tab-0') =>
        this.tabs.get(chatId)?.find((tab) => tab.pageId === pageId)?.url ?? null,
      readPage: (request) => this.reader(request),
      openPage: () => {
        const page = { isOpen: true };
        this.keptPages.push(page);
        return {
          read: (request) => this.reader(request),
          close: () => void (page.isOpen = false),
          get isOpen() {
            return page.isOpen;
          },
        };
      },
      onSleep: (listener) => {
        this.sleep = listener;
        return () => undefined;
      },
      notify: (title: string, body: string) => this.notified.push(`${title}: ${body}`),
      briefChanged: () => undefined,
    } satisfies Partial<typeof botHost>);
    forgetShown();
    forgetLimit();
    Object.assign(homeHost, {
      send: (payload) => this.wake(payload),
      isMidWork: async () => this.isMidWork,
      isQuitting: () => false,
      onStop: (listener) => {
        this.stop = listener;
        return () => undefined;
      },
      artifactsRoot: () => this.shots,
      doing: () => 'Reading a page',
      isBrowsing: () => false,
      look: async () => 'data:image/jpeg;base64,AA==',
      page: () => null,
      isAsking: () => false,
      isUnread: () => true,
      waitingInFrink: async () => this.waitingInFrink,
      connectorTools: async () => ({ connected: [], awaitingAuth: [] }),
      cookies: async () => [],
      isPhonePaired: async () => false,
      isVoiceReady: () => false,
    } satisfies Partial<typeof homeHost>);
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

  /** A chat's browser is on these addresses now, one for each tab. */
  browse(chatId: string, ...urls: string[]): void {
    this.tabs.set(
      chatId,
      urls.map((url, n) => ({ pageId: `tab-${n}`, url })),
    );
    this.telling.get(chatId)?.();
  }

  private async wake(payload: MessageSendPayload): Promise<void> {
    if (this.reply === 'refuses') throw new Error('no network');
    this.woken.push(payload);
    const { subChatId, userMessage } = payload;
    await appendUserMessage(this.db, subChatId, userMessage);
    if (this.reply === 'takes long') this.isMidWork = true;
    if (this.isMidWork) return;
    const metadata = this.reply === 'fails' ? { interruptedBy: 'crash' } : {};
    const parts = [{ type: 'text', text: 'It opens at ten.' }];
    const answer = { id: randomUUID(), role: 'assistant' as const, parts, metadata };
    await updateSubChatMessages(this.db, subChatId, (all) => [...all, answer]);
  }

  /** The owner writes in the bot's chat. */
  async say(text: string): Promise<void> {
    const parts = [{ type: 'text', text }];
    await appendUserMessage(this.db, this.home().subChatId, {
      id: randomUUID(),
      role: 'user',
      parts,
    });
  }

  /** The bot calls one of Frink's tools in its chat with the owner. */
  async use(name: string, args?: CallToolRequest['params']['arguments']): Promise<McpToolResult> {
    const { chatId, subChatId } = this.home();
    const executionId = setCurrentExecutionChat(chatId, subChatId, '/home');
    const result = await callDynamicChatToolByName(name, args, executionId);
    clearCurrentExecutionChat(executionId);
    return result;
  }

  private home(): { chatId: string; subChatId: string } {
    const home = readHome(this.db);
    if (!home) throw new Error('Open the bot first.');
    return home;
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
