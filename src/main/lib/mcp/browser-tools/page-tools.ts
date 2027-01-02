import {
  isLoopbackHost,
  normalizeAgentUrl,
  OPAQUE_ORIGIN,
  toOrigin,
  urlScheme,
} from '../../../../shared/lib/browser/origin';
import type {
  BrowserDialogInfo,
  BrowserGrantVia,
  BrowserPageState,
  BrowserPageSummary,
  BrowserPagesOutput,
  BrowserStatusOutput,
} from '../../../../shared/types/browser';
import { noteSiteRead } from '../../bot/site-turns';
import { chooseDevServer } from '../../browser/dev-servers';
import { turnsSoFar } from '../../browser/hand-over';
import { cleanPageText, wrapPageText } from '../../browser/safety';
import type { BrowserPage, BrowserSession } from '../../browser/types';
import { artifactToolResult, type McpContentBlock, type McpToolResult } from '../tool-result';
import { markAgentSeen } from '../../browser/watch';
import {
  type AgentActionOutcome,
  binding,
  type BrowserToolContext,
  type BrowserToolDeps,
  claimForLoad,
  failure,
  findPage,
  gateOrigin,
  isResult,
  movedResult,
  openPageEnv,
  type PageEnv,
  pageOrigin,
  pageResult,
  regate,
  runAgentAction,
  textBlock,
  untrusted,
} from './runtime';
import type { BrowserNavigateInput, BrowserOpenInput, BrowserPagesInput } from './schemas';

const LOAD_TIMEOUT_MS = 15_000;
const TITLE_MAX = 120;
const PAGE_LINE_MAX = 2_500;

type WaitUntil = NonNullable<BrowserNavigateInput['waitUntil']>;

type ListedPage = { state: BrowserPageState; text: McpContentBlock | null };

/** Every page shows only its origin. A page sets its own title and address, so for a site the
 * agent may read they follow as untrusted page text; for any other site, nothing more. */
async function listedPage(
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
  page: BrowserPage,
): Promise<ListedPage> {
  const state = page.state();
  const origin = pageOrigin(page);
  const opaque = origin === OPAQUE_ORIGIN;
  const listed = {
    ...state,
    url: opaque ? urlScheme(state.url) : (origin ?? state.url),
    title: '',
  };
  const readable = await readableOrigin(ctx, deps, origin);
  if (!readable || (listed.url === state.url && !state.title)) return { state: listed, text: null };
  const title = JSON.stringify(cleanPageText(state.title, TITLE_MAX));
  const wrapped = wrapPageText({
    text: `${state.pageId}: ${title} at ${state.url}`,
    origin: origin ?? state.url,
    kind: 'title',
    maxChars: PAGE_LINE_MAX,
  });
  return { state: listed, text: textBlock(wrapped.text) };
}

/** A pages listing: the JSON payload, then the readable pages' titles and addresses. Page text
 * never rides in structuredContent, which Codex shows instead of content. */
async function listingResult<T extends { pages: BrowserPageState[] }>(
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
  session: BrowserSession | null,
  payload: (pages: BrowserPageState[]) => T,
): Promise<McpToolResult> {
  const pages = session?.pages ?? [];
  const listed = await Promise.all(pages.map((page) => listedPage(ctx, deps, page)));
  const result = artifactToolResult(payload(listed.map((page) => page.state)));
  const texts = listed.flatMap((page) => (page.text ? [page.text] : []));
  return texts.length ? { content: [...result.content, ...texts], isError: false } : result;
}

/** The title stays inside the wrapped snapshot, whose first line names the document. */
function summary(page: BrowserPage, via?: BrowserGrantVia): BrowserPageSummary {
  const { pageId, url, loading } = page.state();
  return { pageId, url, loading, ...(via && { via }) };
}

function hostOf(url: string): string {
  return toOrigin(url) ? new URL(url).host : 'a blank page';
}

function timeout(ms: number): Promise<'timeout'> {
  return new Promise((resolve) => setTimeout(() => resolve('timeout'), ms).unref?.());
}

/** The DOMContentLoaded of a document committed after this call; the one being replaced may fire
 * its own first. */
function domContentLoaded(page: BrowserPage): Promise<void> {
  const replaced = page.cdp.navGen;
  return new Promise((resolve) => {
    const off = page.cdp.on((method) => {
      if (method !== 'Page.domContentEventFired' || page.cdp.navGen === replaced) return;
      off();
      resolve();
    });
  });
}

/** A load cut short: a client-side redirect moved the page on, or nothing came back to show. */
const LOAD_ABORTED = 'ERR_ABORTED';

function loadError(error: unknown, url: string): string | null {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  if (code === 'ERR_ABORTED') return LOAD_ABORTED;
  const local = toOrigin(url) && isLoopbackHost(new URL(url).hostname);
  const hint = local ? ' Is the dev server running?' : '';
  return `${hostOf(url)} did not load (${code || 'unknown error'}).${hint}`;
}

const POLL_MS = 50;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Electron can settle a load while the blank page it replaced is still showing, so wait for the
 * page itself: off the blank page and, for 'load', done loading. */
async function untilShowing(page: BrowserPage, url: string, idle: boolean, deadline: number) {
  while (Date.now() < deadline) {
    const now = page.state();
    if ((url === 'about:blank' || now.url !== 'about:blank') && !(idle && now.loading)) return;
    await delay(POLL_MS);
  }
}

/** `loading` settles when the load ends (null, or why it failed); `started` once it is issued. */
type PageLoad = { loading: Promise<string | null>; started: Promise<null> };

function startLoad(page: BrowserPage, url: string): PageLoad {
  let issued: (value: null) => void = () => {};
  const started = new Promise<null>((resolve) => {
    issued = resolve;
  });
  const loading = page
    .navigate(url, () => issued(null))
    .then(
      () => null,
      (error: unknown) => loadError(error, url),
    );
  return { loading, started };
}

/** What a load waits for: only its start for 'none', the new document's DOMContentLoaded, or the
 * whole load. */
function untilReady(
  page: BrowserPage,
  load: PageLoad,
  waitUntil: WaitUntil,
): Promise<string | null | void> {
  if (waitUntil === 'none') return Promise.race([load.loading, load.started]);
  if (waitUntil === 'load') return load.loading;
  return Promise.race([load.loading, domContentLoaded(page)]);
}

/** Loads `url` and waits as asked; returns why it failed, or null (also when still loading). */
async function waitForLoad(
  page: BrowserPage,
  url: string,
  waitUntil: WaitUntil,
): Promise<string | null> {
  const deadline = Date.now() + LOAD_TIMEOUT_MS;
  const before = { url: page.state().url, navGen: page.cdp.navGen };
  const movedOn = () => page.state().url !== before.url || page.cdp.navGen !== before.navGen;
  const ready = untilReady(page, startLoad(page, url), waitUntil);
  const raced = await Promise.race([ready, timeout(LOAD_TIMEOUT_MS)]);
  const outcome = raced === LOAD_ABORTED && movedOn() ? null : raced;
  if (outcome === LOAD_ABORTED) {
    return `${hostOf(url)} sent nothing to show (an empty response or a download), so the page did not change.`;
  }
  if (typeof outcome === 'string' && outcome !== 'timeout') return outcome;
  if (waitUntil !== 'none') await untilShowing(page, url, waitUntil === 'load', deadline);
  return null;
}

/** Rejects once the action is stopped, and stops the load, so a Stop never waits out the timeout.
 * A page the user took meanwhile finishes loading for them. */
function stopLoadOnAbort(page: BrowserPage, signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    const stop = () => {
      if (page.state().controller.kind === 'human') return;
      page.stop();
      reject(signal.reason);
    };
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
  });
}

function loadPage(
  page: BrowserPage,
  url: string,
  waitUntil: WaitUntil,
  signal: AbortSignal,
): Promise<string | null> {
  return Promise.race([waitForLoad(page, url, waitUntil), stopLoadOnAbort(page, signal)]);
}

/** After a load: gate the origin it landed on (a redirect may have moved it), then snapshot. */
async function landedResult(
  env: PageEnv,
  verb: string,
  via: BrowserGrantVia | undefined,
): Promise<McpToolResult> {
  // Nothing from a site the agent may not read: no title, no snapshot, no page errors.
  const landed = await regate(env);
  if (isResult(landed)) return movedResult(env, verb, landed);
  const snapshot = await env.deps.driver.snapshot(env.page, {}, binding(landed));
  noteSiteRead(env.ctx.subChatId, landed.origin);
  const head = textBlock(`${verb} ${JSON.stringify(summary(env.page, via))}`);
  return pageResult(landed, [head, untrusted(landed, snapshot.text, 'snapshot')]);
}

/** A load the agent did not wait for: where it goes and that it is loading, and nothing of the
 * page, which may still show the document it is leaving. */
function loadingResult(env: PageEnv, url: string, via: BrowserGrantVia | undefined): McpToolResult {
  const started: BrowserPageSummary = {
    pageId: env.page.id,
    url,
    loading: true,
    ...(via && { via }),
  };
  const text = `Opening ${JSON.stringify(started)}. Call browser_snapshot once it has loaded.`;
  return pageResult(env, [textBlock(text)], { quiet: true });
}

type OpenTarget = { url: string; origin: string | null } | McpToolResult;

async function openTarget(
  input: BrowserOpenInput,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<OpenTarget> {
  if (input.url) {
    const url = normalizeAgentUrl(input.url).href;
    return { url, origin: toOrigin(url) };
  }
  const servers = ctx.projectPath ? await deps.devServers(ctx.projectPath) : [];
  const choice = chooseDevServer(servers, input.devServer);
  return choice.ok ? { url: choice.url, origin: toOrigin(choice.url) } : failure(choice.message);
}

/** This sub-chat's own page, or a new one when it has none or asks for one. */
async function pageToOpen(
  session: BrowserSession,
  ctx: BrowserToolContext,
  input: Pick<BrowserOpenInput, 'newPage' | 'show'>,
): Promise<BrowserPage> {
  const own = input.newPage ? null : session.pageFor(ctx.subChatId);
  if (own) return own;
  const activate = Boolean(input.show) || session.activePageId === null;
  return session.openPage({
    url: 'about:blank',
    ownerSubChatId: ctx.subChatId,
    activate,
    signal: ctx.abortSignal,
  });
}

type MoveOutcome = AgentActionOutcome<string | null>;

/** Ends a load or history move: a plain failure, or what `landed` reports of where it went. */
function finishMove(
  env: PageEnv,
  run: MoveOutcome,
  landed: () => Promise<McpToolResult> | McpToolResult,
): Promise<McpToolResult> | McpToolResult {
  const failed = { isError: true, problems: { lines: [] }, unbound: true };
  if (!run.ok) return pageResult(env, [textBlock(run.message)], failed);
  if (run.value) return pageResult(env, [textBlock(run.value)], failed);
  return landed();
}

async function goTo(
  env: PageEnv,
  url: string,
  waitUntil: WaitUntil,
  via?: BrowserGrantVia,
): Promise<McpToolResult> {
  // Problems already logged belong to the page being left, which the agent may not be allowed to read.
  markAgentSeen(env.deps.driver.log(env.page));
  const run = await runAgentAction(env, { caption: () => `Opening ${hostOf(url)}` }, (signal) =>
    loadPage(env.page, url, waitUntil, signal),
  );
  const landed =
    waitUntil === 'none'
      ? () => loadingResult(env, url, via)
      : () => landedResult(env, 'Opened', via);
  return finishMove(env, run, landed);
}

export async function browserOpen(
  input: BrowserOpenInput,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<McpToolResult> {
  const turns = turnsSoFar(ctx.chatId);
  const target = await openTarget(input, ctx, deps);
  if (isResult(target)) return target;
  const decision = target.origin ? await deps.gate(ctx, 'site', target.origin) : null;
  if (decision && !decision.allowed) return failure(decision.message);
  const session = await deps.registry().ensureSession(ctx.chatId);
  const page = await pageToOpen(session, ctx, input);
  const refused = await claimForLoad(ctx, deps, session, page);
  if (refused) return refused;
  // Shown only once awake: showing a sleeping page loads the site it was on.
  if (input.show) session.selectPage(page.id);
  const { navGen } = page.cdp;
  const env: PageEnv = { ctx, deps, session, page, origin: target.origin, navGen, turns };
  return goTo(env, target.url, 'load', decision?.via);
}

async function moveInHistory(
  env: PageEnv,
  action: NonNullable<BrowserNavigateInput['action']>,
): Promise<null> {
  if (action === 'back') env.page.goBack();
  else if (action === 'forward') env.page.goForward();
  else env.page.reload();
  await env.deps.driver.settle(env.page);
  return null;
}

async function navigateHistory(
  input: BrowserNavigateInput,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<McpToolResult> {
  const env = await openPageEnv(ctx, deps, input.pageId);
  if (isResult(env)) return env;
  const action = input.action ?? 'reload';
  const run = await runAgentAction(env, { caption: () => `Going ${action}` }, () =>
    moveInHistory(env, action),
  );
  return finishMove(env, run, () => landedResult(env, `Went ${action}`, undefined));
}

/** The page a URL move means; without one yet, a first page opens as browser_open would. */
async function pageToNavigate(
  input: BrowserNavigateInput,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<{ session: BrowserSession; page: BrowserPage } | McpToolResult> {
  if (input.pageId) return findPage(ctx, deps, input.pageId);
  const session = await deps.registry().ensureSession(ctx.chatId);
  return { session, page: await pageToOpen(session, ctx, {}) };
}

/** A URL move is gated on where it goes; a history move on the page it starts from. */
export async function browserNavigate(
  input: BrowserNavigateInput,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<McpToolResult> {
  if (!input.url) return navigateHistory(input, ctx, deps);
  const turns = turnsSoFar(ctx.chatId);
  const url = normalizeAgentUrl(input.url).href;
  const origin = toOrigin(url);
  const decision = origin ? await deps.gate(ctx, 'site', origin) : null;
  if (decision && !decision.allowed) return failure(decision.message);
  const found = await pageToNavigate(input, ctx, deps);
  if (isResult(found)) return found;
  const refused = await claimForLoad(ctx, deps, found.session, found.page);
  if (refused) return refused;
  const env: PageEnv = { ctx, deps, ...found, origin, navGen: found.page.cdp.navGen, turns };
  return goTo(env, url, input.waitUntil ?? 'load', decision?.via);
}

/** Whether the agent may read a page of `origin` without asking; a blank page has nothing to hide. */
async function readableOrigin(
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
  origin: string | null,
): Promise<boolean> {
  return origin !== OPAQUE_ORIGIN && (!origin || (await deps.mayRead(ctx, origin)));
}

/** The dialog `checked`'s document opened, only while the awake page still shows that document. */
function dialogOf(page: BrowserPage, checked: { navGen: number; origin: string | null }) {
  return page.tier === 'discarded' ? null : page.cdp.dialogOf(checked);
}

/** The dialog the document on this sub-chat's own awake page opened, when the agent may read its site. */
async function readableDialog(
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
  yours: BrowserPage | null,
): Promise<BrowserDialogInfo | null> {
  if (!yours || yours.tier === 'discarded') return null;
  const checked = { navGen: yours.cdp.navGen, origin: pageOrigin(yours) };
  const readable = await readableOrigin(ctx, deps, checked.origin);
  return readable ? dialogOf(yours, checked) : null;
}

export async function browserStatus(
  _input: Record<string, never>,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<McpToolResult> {
  const session = deps.registry().getSession(ctx.chatId);
  const state = session?.state();
  const yours = session?.pageFor(ctx.subChatId) ?? null;
  const dialog = await readableDialog(ctx, deps, yours);
  const devServers = ctx.projectPath ? await deps.devServers(ctx.projectPath) : [];
  return listingResult(ctx, deps, session, (pages): BrowserStatusOutput => ({
    pages,
    activePageId: state?.activePageId ?? null,
    yourPageId: yours?.id ?? null,
    dialog: dialog && { ...dialog, message: cleanPageText(dialog.message, 300) },
    emulation: state?.emulation ?? {},
    devServers,
  }));
}

function pagesResult(
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
  session: BrowserSession,
): Promise<McpToolResult> {
  return listingResult(ctx, deps, session, (pages): BrowserPagesOutput => ({
    pages,
    activePageId: session.activePageId,
  }));
}

/** A page another agent is driving, or the user holds, is not this agent's to close. */
function closeRefusal(page: BrowserPage, ctx: BrowserToolContext): string | null {
  const { controller } = page.state();
  if (controller.kind === 'human') return 'The user is using that page, so it stays open.';
  if (controller.kind === 'agent' && controller.subChatId !== ctx.subChatId) {
    return 'Another agent in this chat is using that page, so it stays open.';
  }
  return null;
}

export async function browserPages(
  input: BrowserPagesInput,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<McpToolResult> {
  if (input.action === 'new') {
    return browserOpen({ url: input.url ?? 'about:blank', newPage: true }, ctx, deps);
  }
  const session = deps.registry().getSession(ctx.chatId);
  if (!session) return artifactToolResult({ pages: [], activePageId: null });
  if (input.action === 'list') return pagesResult(ctx, deps, session);
  const found = findPage(ctx, deps, input.pageId);
  if (isResult(found)) return found;
  if (input.action === 'close') {
    const refused = closeRefusal(found.page, ctx);
    if (refused) return failure(refused);
    session.closePage(found.page.id);
  } else {
    // Showing a sleeping page loads its site again.
    const asleep = found.page.tier === 'discarded';
    const refused = asleep ? await gateOrigin(ctx, deps, pageOrigin(found.page)) : null;
    if (refused) return refused;
    session.selectPage(found.page.id);
  }
  return pagesResult(ctx, deps, session);
}
