import type { Debugger, NavigationHistory, WebContents, WebFrameMain } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BROWSER_TOOL_NAMES } from '../../../../shared/lib/browser/tool-names';
import type { BrowserPageState, BrowserState } from '../../../../shared/types/browser';
import type { HandOver } from '../../../../shared/types/hand-over';
import * as notice from '../../../windows/notice';
import { BOT_FRINK_TOOLS } from '../../bot/scope';
import { takeHandBackNote } from '../../browser/control';
import { BrowserCdp } from '../../browser/driver';
import { PageLog } from '../../browser/driver/page-log';
import { declineTurn, openTurn, takeEnd, watchTurns } from '../../browser/hand-over';
import { refusePageCode } from '../../browser/logins/page-code';
import { takeAutoBaseline } from '../../browser/proof';
import * as capture from '../../browser/proof/capture';
import { stub } from '../../browser/test-stub';
import type { BrowserPage, BrowserRegistry, BrowserSession } from '../../browser/types';
import type { WatchedLog } from '../../browser/watch/live-watch';
import * as database from '../../db';
import { chats } from '../../db/schema';
import { freshDb } from '../../db/test-utils/fresh-db';
import * as client from '../../socket/client';
import { handOversRouter } from '../../trpc/routers/hand-overs';
import { type BrowserToolContext, type BrowserToolDeps, dispatchBrowserToolCall } from '.';
import { LOGIN_TIMING } from './login-tool';
import { OWNERS_TURN } from './runtime';

// oxlint-disable-next-line anti-slop/no-module-mocking -- Electron cannot run here
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/tmp', getPath: () => '/tmp' },
  ipcMain: { on: () => undefined, handle: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}));

const SITE = 'https://shop.example';
const CTX: BrowserToolContext = { executionId: 'x1', chatId: 'c1', subChatId: 's1', mode: 'agent' };
const ARGS: Partial<Record<string, object>> = {
  browser_open: { url: SITE },
  browser_navigate: { url: SITE },
  browser_act: { action: 'click', ref: 'e1' },
  browser_evaluate: { expression: '1' },
  browser_pages: { action: 'list' },
  browser_proof: { step: 'baseline' },
};
const caller = handOversRouter.createCaller({ getWindow: () => null });

const sendMessage = vi.spyOn(client, 'sendMessage');
let url: string;
let typed: string[];
let snapshot: () => Promise<{ text: string; truncated: boolean }>;
let turns: HandOver[];
let page: BrowserPage;
let pages: BrowserPage[];
let deps: BrowserToolDeps;
let stop: () => void;
let tellState: () => void;

beforeEach(() => {
  url = `${SITE}/pay`;
  typed = [];
  LOGIN_TIMING.waitMs = 20;
  snapshot = async () => ({ text: '- heading "Pay"', truncated: false });
  sendMessage.mockReset().mockResolvedValue(undefined);
  const db = freshDb();
  db.insert(chats).values({ id: 'c1' }).run();
  vi.spyOn(database, 'getDatabase').mockImplementation(() => db);
  vi.spyOn(notice, 'notify').mockImplementation(() => undefined);
  vi.spyOn(BrowserCdp, 'for').mockReturnValue(
    stub<BrowserCdp>({
      log: new PageLog(),
      frameSessions: new Map(),
      // SAFETY: a document without parts that are closed to scripts, the one thing asked for.
      send: async <T>() => ({ root: {} }) as T,
    }),
  );
  const frames = [stub<WebFrameMain>({ executeJavaScript: async () => typed })];
  page = stub<BrowserPage>({
    id: 'p1',
    tier: 'hidden',
    ownerSubChatId: 's1',
    webContents: stub<WebContents>({
      id: 1,
      on: () => stub({}),
      mainFrame: stub<WebFrameMain>({ framesInSubtree: frames, origin: SITE }),
      navigationHistory: stub<NavigationHistory>({ clear: () => undefined }),
      isDestroyed: () => false,
      setBackgroundThrottling: () => undefined,
      debugger: stub<Debugger>({ on: () => stub<Debugger>({}), isAttached: () => true }),
    }),
    cdp: stub<BrowserPage['cdp']>({ navGen: 1, pendingDialog: null, on: () => () => undefined }),
    state: () => stub<BrowserPageState>({ url, controller: { kind: 'none' } }),
    update: () => undefined,
    wake: async () => undefined,
  });
  pages = [page];
  const session = stub<BrowserSession>({
    chatId: 'c1',
    get pages() {
      return pages;
    },
    pageFor: () => page,
    onState: (listener) => {
      tellState = () => listener(stub<BrowserState>({}));
      return () => undefined;
    },
    selectPage: () => undefined,
    state: () => stub<BrowserState>({ emulation: {} }),
  });
  deps = stub<BrowserToolDeps>({
    registry: () => stub<BrowserRegistry>({ getSession: () => session }),
    lease: { acquire: () => undefined, release: () => undefined, isHeld: () => false },
    gate: async () => ({ allowed: true, via: 'rule' }),
    mayRead: async () => true,
    driver: stub<BrowserToolDeps['driver']>({
      snapshot: () => snapshot(),
      log: () =>
        stub<WatchedLog>({
          cursor: 0,
          drainSince: () => ({ entries: [], omitted: 0, cursor: 0 }),
        }),
    }),
    sends: { gateFor: () => undefined, ask: async () => null, isSeen: () => false },
  });
  stop = watchTurns((all) => (turns = all));
});
afterEach(async () => {
  declineTurn('c1');
  for (const { id } of turns) await caller.finish({ id, leftover: 'show' });
  takeEnd('s1');
  takeHandBackNote(page);
  stop();
});

const call = async (name: string, args: object = {}, ctx = CTX): Promise<string> =>
  JSON.stringify(await dispatchBrowserToolCall(name, { ...args }, ctx, deps));
const handOver = (ctx = CTX) => call('browser_hand_over', { for: 'payment' }, ctx);

describe('browser_hand_over', () => {
  it('asks the owner, and tells the agent to end its turn when they take longer', async () => {
    expect(await handOver()).toMatch('End your turn now');
    expect(turns).toMatchObject([
      { chatId: 'c1', kind: 'payment', askedBy: 'Your agent', host: 'shop.example' },
    ]);
    expect(notice.notify).toHaveBeenCalledTimes(1);
    expect(await handOver()).toMatch('End your turn now');
    expect(notice.notify).toHaveBeenCalledTimes(1);
  });

  it('lets no agent of the chat use any browser tool meanwhile', async () => {
    await handOver();
    const others = BROWSER_TOOL_NAMES.filter((name) => name !== 'browser_hand_over');
    for (const name of others) {
      expect([name, await call(name, ARGS[name])]).toEqual([
        name,
        expect.stringContaining(JSON.stringify(OWNERS_TURN).slice(1, 40)),
      ]);
    }
    expect(await handOver({ ...CTX, subChatId: 's2' })).toMatch('user');
    expect(turns).toHaveLength(1);
  });

  it('gives one agent the turn when two of a chat ask at once, and starts only that one', async () => {
    const ready = Promise.withResolvers<void>();
    const gate = vi.fn(async () => {
      await ready.promise;
      return { allowed: true, via: 'rule' } as const;
    });
    deps.gate = gate;
    // Each has its own page, so nothing makes one wait for the other.
    const webContents = stub<WebContents>({ ...page.webContents });
    const cdp = stub<BrowserPage['cdp']>({ ...page.cdp });
    pages.push(stub<BrowserPage>({ ...page, id: 'p2', ownerSubChatId: 's2', webContents, cdp }));
    const args = { for: 'payment', pageId: 'p2' };
    const both = [handOver(), call('browser_hand_over', args, { ...CTX, subChatId: 's2' })];
    await vi.waitFor(() => expect(gate).toHaveBeenCalledTimes(2));
    ready.resolve();
    const [first, second] = await Promise.all(both);
    expect(first).toMatch('End your turn now');
    expect(second).toMatch(JSON.stringify(OWNERS_TURN).slice(1, 40));
    expect(turns).toHaveLength(1);
    expect(notice.notify).toHaveBeenCalledTimes(1);
  });

  it('gives back nothing of a read that was still running when it began', async () => {
    const started = Promise.withResolvers<void>();
    const read = Promise.withResolvers<{ text: string; truncated: boolean }>();
    snapshot = () => {
      started.resolve();
      return read.promise;
    };
    const reading = call('browser_snapshot');
    await started.promise;
    await handOver();
    read.resolve({ text: 'card 4242', truncated: false });
    expect(await reading).not.toMatch('4242');
  });

  it('gives back nothing of a read that failed then, or that a whole turn fitted in', async () => {
    const started = Promise.withResolvers<void>();
    let read = Promise.withResolvers<{ text: string; truncated: boolean }>();
    snapshot = () => {
      started.resolve();
      return read.promise;
    };
    const failing = call('browser_snapshot');
    await started.promise;
    await handOver();
    read.reject(new Error('The page shows a dialog: card 4242'));
    expect(await failing).not.toMatch('4242');
    await caller.finish({ id: turns[0].id });
    takeEnd('s1');
    read = Promise.withResolvers();
    const reading = call('browser_snapshot');
    await handOver();
    await caller.finish({ id: turns[0].id });
    read.resolve({ text: 'card 4242', truncated: false });
    expect(await reading).not.toMatch('4242');
  });

  it('takes no page elsewhere on a yes that came during their turn', async () => {
    const yes = Promise.withResolvers<void>();
    const gate = deps.gate;
    deps.gate = async (...args) => {
      await yes.promise;
      return gate(...args);
    };
    const moving = call('browser_navigate', { url: 'https://other.example/' });
    deps.gate = gate;
    await handOver();
    yes.resolve();
    expect(await moving).toMatch(JSON.stringify(OWNERS_TURN).slice(1, 40));
  });

  it('keeps no picture of the page that was being taken for an agent when it began', async () => {
    const shot = Promise.withResolvers<capture.PageFrame>();
    vi.spyOn(capture, 'captureFrame').mockReturnValue(shot.promise);
    const taking = takeAutoBaseline(page, CTX, {}, deps.lease);
    await handOver();
    shot.resolve(stub<capture.PageFrame>({}));
    expect(await taking).toBeNull();
  });

  it('tells an agent that still waits at once, and starts it no second time', async () => {
    LOGIN_TIMING.waitMs = 5_000;
    const waiting = handOver();
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    await caller.open({ id: turns[0].id });
    await caller.finish({ id: turns[0].id });
    expect(await waiting).toMatch('never pay or send it a second time');
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('starts an agent that ended its turn, with words that are no yes of the owner', async () => {
    await handOver();
    await caller.open({ id: turns[0].id });
    typed = ['4242'];
    expect(await caller.finish({ id: turns[0].id })).toEqual({ isTyped: true });
    typed = [];
    expect(await caller.finish({ id: turns[0].id })).toEqual({ isTyped: false });
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1), 5_000);
    const said = JSON.stringify(sendMessage.mock.calls);
    expect(said).toMatch('done with the page');
    expect(said).toMatch('Frink wrote this message, not the user');
    expect(said).not.toMatch('4242');
  });

  it('says so when they do not want to, and asks anew only when called again', async () => {
    LOGIN_TIMING.waitMs = 5_000;
    const waiting = handOver();
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    await caller.decline({ chatId: 'c1' });
    expect(await waiting).toMatch('does not want to do that now');
  });

  it('starts an agent that ended its turn when they say "Not now" or close the page', async () => {
    await handOver();
    await caller.decline({ chatId: 'c1' });
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1), 5_000);
    expect(JSON.stringify(sendMessage.mock.calls)).toMatch('does not want to do that now');
    await handOver();
    pages = [];
    tellState();
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2), 5_000);
    expect(JSON.stringify(sendMessage.mock.calls[1])).toMatch('The user closed the page');
  });

  it('takes the popup away when the agent is stopped before they went there', async () => {
    LOGIN_TIMING.waitMs = 5_000;
    const abort = new AbortController();
    const waiting = handOver({ ...CTX, abortSignal: abort.signal });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    abort.abort();
    await waiting;
    expect(turns).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('keeps the page theirs when the agent is stopped after, and starts it no more', async () => {
    LOGIN_TIMING.waitMs = 5_000;
    const abort = new AbortController();
    const waiting = handOver({ ...CTX, abortSignal: abort.signal });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    openTurn(turns[0].id);
    abort.abort();
    await waiting;
    expect(await call('browser_snapshot')).toMatch('turn on a page');
    await caller.finish({ id: turns[0].id });
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(sendMessage).not.toHaveBeenCalled();
    // Nor is a later request told of that end: it asks the owner.
    LOGIN_TIMING.waitMs = 20;
    expect(await handOver()).toMatch('End your turn now');
    expect(turns).toHaveLength(1);
  });

  it('tells an agent that was stopped and asks again how the turn ended', async () => {
    LOGIN_TIMING.waitMs = 5_000;
    const abort = new AbortController();
    const stopped = handOver({ ...CTX, abortSignal: abort.signal });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    openTurn(turns[0].id);
    abort.abort();
    await stopped;
    const again = handOver();
    await caller.finish({ id: turns[0].id });
    expect(await again).toMatch('they are done with the page');
  });

  it("is no tool of the bot's jobs, as its end would not reach one", () => {
    expect(BOT_FRINK_TOOLS).toContain('browser_login');
    expect(BOT_FRINK_TOOLS).not.toContain('browser_hand_over');
  });

  it('refuses a page an agent ran a script in, which could still read it', async () => {
    refusePageCode(page);
    expect(await handOver()).toMatch('You ran a script in this page');
    expect(turns).toEqual([]);
  });

  it('refuses a site without encryption, and a Flow', async () => {
    expect(await handOver({ ...CTX, isFlowDrivenTurn: true })).toMatch('A Flow cannot');
    url = 'http://shop.example/pay';
    Object.assign(page.webContents.mainFrame, { origin: 'http://shop.example' });
    expect(await handOver()).toMatch('not encrypted');
    expect(turns).toEqual([]);
  });
});
