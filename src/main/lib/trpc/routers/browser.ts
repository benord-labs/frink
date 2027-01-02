import { randomUUID } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import { observable } from '@trpc/server/observable';
import { shell } from 'electron';
import log from 'electron-log';
import { z } from 'zod';
import {
  BrowserUrlError,
  OPAQUE_ORIGIN,
  resolveAddressBarInput,
  toOrigin,
} from '../../../../shared/lib/browser/origin';
import { editOpSchema } from '../../../../shared/lib/browser/edit-properties';
import type {
  BrowserFindResult,
  BrowserPickEvent,
  BrowserState,
  BrowserTabKey,
} from '../../../../shared/types/browser';
import type { PageIssues } from '../../../../shared/types/chat-artifacts';
import {
  type BrowserPage,
  type BrowserSession,
  getBrowserRegistry,
  openAppLink,
} from '../../browser';
import {
  handBack,
  noteUserInput,
  stopAgent,
  takeOver,
  withOverlayHidden,
} from '../../browser/control';
import { agentLease, BrowserCdp } from '../../browser/driver';
import { emulate, syncEmulation } from '../../browser/emulation';
import { findOnPage, stopFinding } from '../../browser/find';
import { zoomPage } from '../../browser/page-status';
import {
  chatSourceFolder,
  editPage,
  finishPick,
  onPickState,
  pickTargetFor,
  startPick,
} from '../../browser/pick';
import { pressTabKey } from '../../browser/tab-keys';
import { readBadgeProblems } from '../../browser/watch';
import { toComposerCopy } from '../../chat-artifacts';
import { emulationPatchSchema, pageOrigin } from '../../mcp/browser-tools';
import { shellOpenExternalGuarded } from '../../open-external-guarded';
import { publicProcedure, router } from '../index';

const id = z.string().min(1).max(200);
const chatInput = z.object({ chatId: id });
const pageInput = chatInput.extend({ pageId: id });
const optionalPageInput = chatInput.extend({ pageId: id.optional() });

/** A still the user takes for the composer; superjson cannot carry raw bytes. */
type BrowserCapture = {
  dataUrl: string;
  mime: 'image/jpeg' | 'image/png';
  filename: string;
};

const NO_ISSUES: PageIssues = { console: [], network: [] };
const START_FAILED = (what: string) =>
  `${what} could not start on this page. Wait for it to finish loading, then try again.`;

function sessionFor(chatId: string): Promise<BrowserSession> {
  return getBrowserRegistry().ensureSession(chatId);
}

/** The tab the user acted on: the one named, else the one the panel shows. */
async function userPage(chatId: string, pageId?: string): Promise<BrowserPage> {
  const session = await sessionFor(chatId);
  const wanted = pageId ?? session.activePageId;
  const page = session.pages.find((candidate) => candidate.id === wanted);
  if (!page) throw new TRPCError({ code: 'NOT_FOUND', message: 'That browser tab is closed.' });
  return page;
}

/** Address-bar text as a URL or a web search. People's own navigation is never origin-gated. */
function addressFor(input: string): string {
  try {
    return resolveAddressBarInput(input);
  } catch (error) {
    if (error instanceof BrowserUrlError) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: error.message });
    }
    throw error;
  }
}

/** The user steering a page counts as using it, like clicking in it does. */
function byUser(page: BrowserPage): BrowserPage {
  noteUserInput(page);
  return page;
}

function catchUp(session: BrowserSession, page: BrowserPage): void {
  void page
    .wake()
    .then(() => syncEmulation(page, session.state().emulation))
    .catch((error) => log.info('[browser] emulation not applied', error));
}

async function openUserPage(chatId: string, url: string): Promise<{ pageId: string }> {
  const session = await sessionFor(chatId);
  const page = await session.openForPerson(url);
  catchUp(session, page);
  // A tab still waking up has nothing to take the keyboard yet.
  if (url !== 'about:blank' && page.tier !== 'discarded') page.webContents.focus();
  return { pageId: page.id };
}

/** Brings back the page closed last, its way back included. */
async function reopenPage(chatId: string): Promise<void> {
  const session = await sessionFor(chatId);
  const page = await session.reopenPage();
  if (!page) return;
  void finishPick(chatId, page.id);
  catchUp(session, page);
}

/** Resolves once the page then shown is awake, so it can take the keyboard. */
async function tabKey(chatId: string, key: BrowserTabKey): Promise<void> {
  const session = await sessionFor(chatId);
  const page = await pressTabKey(session, key);
  void finishPick(chatId, page?.id);
  if (!page) return;
  catchUp(session, page);
  await page.wake();
}

async function focusPage(chatId: string): Promise<void> {
  const session = await sessionFor(chatId);
  const page = session.pages.find((candidate) => candidate.id === session.activePageId);
  // Asleep it has nothing to focus; blank, the address field has the keyboard.
  if (!page || page.tier === 'discarded' || page.state().url === 'about:blank') return;
  page.webContents.focus();
}

function captureName(url: string): string {
  const host = toOrigin(url) ? new URL(url).host.replace(/[^a-z0-9.-]/gi, '-') : 'page';
  return `${host}-${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`;
}

/** A composer-sized JPEG of the page, overlay hidden; the lease keeps a hidden page answering. */
async function capturePage(page: BrowserPage, fullPage: boolean): Promise<BrowserCapture> {
  await page.wake();
  const leaseId = `capture:${randomUUID()}`;
  agentLease.acquire(page.webContents, leaseId);
  try {
    const image = await withOverlayHidden(page.webContents, () =>
      page.screenshot({ format: 'png', fullPage, overlay: 'hide' }),
    );
    const jpeg = toComposerCopy(image);
    return {
      dataUrl: `data:image/jpeg;base64,${jpeg.bytes.toString('base64')}`,
      mime: 'image/jpeg',
      filename: captureName(page.state().url),
    };
  } finally {
    agentLease.release(leaseId);
  }
}

function readErrors(page: BrowserPage): PageIssues {
  page.update({ errorCount: 0 });
  if (page.tier === 'discarded') return NO_ISSUES;
  return readBadgeProblems(BrowserCdp.for(page.webContents).log);
}

async function clearSiteData(page: BrowserPage): Promise<void> {
  const origin = pageOrigin(page);
  if (!origin || origin === OPAQUE_ORIGIN)
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'This page has no site data.' });
  await page.wake();
  await page.webContents.session.clearStorageData({ origin });
  page.reload();
}

/** Main opens only the link the page itself asked for, never one the renderer names. */
async function answerExternalLink(chatId: string, pageId: string, open: boolean): Promise<void> {
  const page = await userPage(chatId, pageId);
  const link = page.state().externalLink;
  page.update({ externalLink: null });
  if (!open || !link) return;
  if (/^https?:/i.test(link) && (await openAppLink(chatId, link))) return;
  const opened = await shellOpenExternalGuarded(link);
  if (!opened.success) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: "Frink can't open this kind of link. Copy it from the page and open it yourself.",
    });
  }
}

function showDownload(session: BrowserSession, downloadId: string): void {
  const entry = session.state().downloads?.find((d) => d.id === downloadId && d.status === 'done');
  if (!entry)
    throw new TRPCError({ code: 'NOT_FOUND', message: 'That download is not listed anymore.' });
  shell.showItemInFolder(entry.path);
}

/** Picking and editing are the user's own actions: no site permission or agent lease, and they
 * wait for the agent. */
async function pick(chatId: string, op: 'start' | 'edit' | 'done'): Promise<void> {
  if (op === 'done') return finishPick(chatId);
  const page = await userPage(chatId);
  try {
    await page.wake();
    const target = pickTargetFor(page, await chatSourceFolder(chatId));
    await startPick(chatId, target, op === 'edit' ? 'edit' : 'pick');
  } catch (error) {
    log.info('[browser] pick did not start', error);
    const message = START_FAILED(op === 'edit' ? 'Editing' : 'Picking');
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message });
  }
}

async function openOutside(page: BrowserPage): Promise<void> {
  const opened = await shellOpenExternalGuarded(page.state().url);
  if (!opened.success) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'This page cannot open in your browser.' });
  }
}

/** The user's side of a chat's in-app browser: toolbar, page tabs, device picker and handoff. */
export const browserRouter = router({
  state: publicProcedure
    .input(chatInput)
    .subscription(({ input }) =>
      observable<BrowserState>((emit) =>
        getBrowserRegistry().onState(input.chatId, (state) => emit.next(state)),
      ),
    ),
  /** `input` is what the user typed in the address field. */
  navigate: publicProcedure
    .input(optionalPageInput.extend({ input: z.string().max(4096) }))
    .mutation(async ({ input }) => {
      const url = addressFor(input.input);
      const session = await sessionFor(input.chatId);
      if (!input.pageId && session.activePageId === null) {
        await openUserPage(input.chatId, url);
        return;
      }
      const page = byUser(await userPage(input.chatId, input.pageId));
      const focus = () => page.webContents.focus();
      page
        .navigate(url, focus)
        .catch((error) => log.info('[browser] user navigation ended', error));
    }),
  back: publicProcedure.input(optionalPageInput).mutation(async ({ input }) => {
    byUser(await userPage(input.chatId, input.pageId)).goBack();
  }),
  forward: publicProcedure.input(optionalPageInput).mutation(async ({ input }) => {
    byUser(await userPage(input.chatId, input.pageId)).goForward();
  }),
  reload: publicProcedure.input(optionalPageInput).mutation(async ({ input }) => {
    byUser(await userPage(input.chatId, input.pageId)).reload();
  }),
  stop: publicProcedure.input(optionalPageInput).mutation(async ({ input }) => {
    (await userPage(input.chatId, input.pageId)).stop();
  }),
  openPage: publicProcedure
    .input(chatInput.extend({ url: z.string().max(4096).optional() }))
    .mutation(({ input }) =>
      openUserPage(input.chatId, input.url ? addressFor(input.url) : 'about:blank'),
    ),
  closePage: publicProcedure.input(pageInput).mutation(async ({ input }) => {
    (await sessionFor(input.chatId)).closePage(input.pageId);
  }),
  selectPage: publicProcedure.input(pageInput).mutation(async ({ input }) => {
    const session = await sessionFor(input.chatId);
    session.selectPage(input.pageId);
    void finishPick(input.chatId, input.pageId);
    const page = session.pages.find((candidate) => candidate.id === input.pageId);
    if (page) catchUp(session, page);
  }),
  reopenPage: publicProcedure.input(chatInput).mutation(({ input }) => reopenPage(input.chatId)),
  /** A key pressed in the browser: close, reopen, the tab beside this one, back or forward. */
  tabKey: publicProcedure
    .input(
      chatInput.extend({ key: z.enum(['close', 'reopen', 'next', 'previous', 'back', 'forward']) }),
    )
    .mutation(({ input }) => tabKey(input.chatId, input.key)),
  /** Hands the keyboard to the page the panel shows. */
  focusPage: publicProcedure.input(chatInput).mutation(({ input }) => focusPage(input.chatId)),
  /** take: pause the agent on this page; handBack: let it continue; stop: abort its browser call. */
  control: publicProcedure
    .input(pageInput.extend({ op: z.enum(['take', 'handBack', 'stop']) }))
    .mutation(async ({ input }) => {
      const page = await userPage(input.chatId, input.pageId);
      if (input.op === 'take') takeOver(page);
      else if (input.op === 'handBack') handBack(page);
      else stopAgent(page);
    }),
  emulate: publicProcedure
    .input(chatInput.extend({ patch: emulationPatchSchema }))
    .mutation(async ({ input }) => {
      await emulate(await sessionFor(input.chatId), input.patch);
    }),
  /** The page's unread console and network failures; marks them read. */
  errors: publicProcedure
    .input(pageInput)
    .mutation(async ({ input }) => readErrors(await userPage(input.chatId, input.pageId))),
  capture: publicProcedure
    .input(pageInput.extend({ fullPage: z.boolean() }))
    .mutation(async ({ input }) =>
      capturePage(await userPage(input.chatId, input.pageId), input.fullPage),
    ),
  /** start picking or edit the page; done ends it, and picked parts arrive on pickState. */
  pick: publicProcedure
    .input(chatInput.extend({ op: z.enum(['start', 'edit', 'done']) }))
    .mutation(({ input }) => pick(input.chatId, input.op)),
  /** One change in edit mode; apply returns the hand-off for the chat. */
  edit: publicProcedure
    .input(chatInput.extend({ change: editOpSchema }))
    .mutation(({ input }) => editPage(input.chatId, input.change)),
  pickState: publicProcedure
    .input(chatInput)
    .subscription(({ input }) =>
      observable<BrowserPickEvent>((emit) =>
        onPickState(input.chatId, (event) => emit.next(event)),
      ),
    ),
  /** Clears cookies and storage for the page's current origin only. */
  clearSiteData: publicProcedure
    .input(pageInput)
    .mutation(async ({ input }) => clearSiteData(await userPage(input.chatId, input.pageId))),
  openDevTools: publicProcedure.input(pageInput).mutation(async ({ input }) => {
    const page = await userPage(input.chatId, input.pageId);
    await page.wake();
    page.webContents.openDevTools({ mode: 'detach' });
  }),
  /** Page zoom from the menu, and Cmd/Ctrl +, - and 0 pressed inside the page. */
  zoom: publicProcedure
    .input(pageInput.extend({ step: z.enum(['in', 'out', 'reset']) }))
    .mutation(async ({ input }) =>
      zoomPage(await userPage(input.chatId, input.pageId), input.step),
    ),
  /** Highlights the text on the page and moves to the next match, or the one before. */
  find: publicProcedure
    .input(pageInput.extend({ text: z.string().min(1).max(1000), forward: z.boolean() }))
    .mutation(async ({ input }): Promise<BrowserFindResult | null> => {
      const page = byUser(await userPage(input.chatId, input.pageId));
      return findOnPage(page, input.text, input.forward);
    }),
  /** Ends a search; a page closed meanwhile has nothing left to end. */
  stopFind: publicProcedure
    .input(pageInput.extend({ focus: z.boolean() }))
    .mutation(async ({ input }) => {
      const { pages } = await sessionFor(input.chatId);
      const page = pages.find((candidate) => candidate.id === input.pageId);
      if (page) stopFinding(page, input.focus);
    }),
  /** open: hand the link the page wanted another app for to the OS, or show an app's link to another
   * site in Frink; dismiss: forget it. */
  externalLink: publicProcedure
    .input(pageInput.extend({ op: z.enum(['open', 'dismiss']) }))
    .mutation(async ({ input }) =>
      answerExternalLink(input.chatId, input.pageId, input.op === 'open'),
    ),
  /** Reveals a finished download; the path comes from main's own list. */
  showDownload: publicProcedure
    .input(chatInput.extend({ downloadId: id }))
    .mutation(async ({ input }) => showDownload(await sessionFor(input.chatId), input.downloadId)),
  /** Opens the page's URL in the user's default browser. */
  openExternal: publicProcedure
    .input(pageInput)
    .mutation(async ({ input }) => openOutside(await userPage(input.chatId, input.pageId))),
});
