import path from 'node:path';
import { type AgentRuntime, reviewsBrowserActionsInAuto } from '../../../../shared/lib/ai-providers';
import { OPAQUE_ORIGIN, topDocumentOrigin } from '../../../../shared/lib/browser/origin';
import type { Written } from '../../../../shared/lib/browser/written';
import type { BrowserGrantKind, DevServerTarget } from '../../../../shared/types/browser';
import type { ChatArtifact } from '../../../../shared/types/chat-artifacts';
import type { ChatMode } from '../../../../shared/types/chat-mode';
import { botScope } from '../../bot/scope';
import { waitForSite } from '../../bot/site-turns';
import { askToSend, gateFor, isSeen } from '../../bot/sends';
import { getBrowserRegistry } from '../../browser';
import {
  beginAgentAction,
  showAgentPointer,
  STOPPED_BY_USER,
  takeHandBackNote,
  USER_HAS_PAGE,
} from '../../browser/control';
import { listDevServers } from '../../browser/dev-servers';
import {
  type ActTarget,
  agentLease,
  type BrowserActResult,
  mainFrameOrigin,
  type MaySend,
  PAGE_NAVIGATED,
  type PageBinding,
  type ResolvedPoint,
  type SnapshotOptions,
} from '../../browser/driver';
import { syncEmulation } from '../../browser/emulation';
import {
  type BrowserGrantDecision,
  type BrowserToolClass,
  gateBrowserGrant,
  isAutoReviewing,
  mayReadOrigin,
  refuseInPlanMode,
  wrapPageText,
} from '../../browser/safety';
import type { AgentLease, BrowserPage, BrowserRegistry, BrowserSession } from '../../browser/types';
import { takeAgentProblems, takeDownloadLines, type WatchedLog } from '../../browser/watch';
import { publishChatArtifact, saveScreenshotArtifact } from '../../chat-artifacts';
import { subChatArtifactsDir } from '../../chat-artifacts/store';
import { pastedDirFor } from '../../claude/pasted-files';
import { type McpContentBlock, type McpToolResult, toolResult } from '../tool-result';
import { REAL_DRIVER } from './real-driver';
import { trackTurnPage } from './turn';
import type { BrowserActInput, BrowserEvaluateInput } from './schemas';

/** The slice of the MCP server's execution context the browser tools read. */
export type BrowserToolContext = {
  executionId: string;
  chatId: string;
  subChatId: string;
  projectPath?: string;
  mode: ChatMode;
  /** Whether the agent is planning now: a turn that started in another mode can enter Plan. */
  isPlanPhase?: () => boolean;
  runtime?: AgentRuntime;
  isFlowDrivenTurn?: boolean;
  autoReviewTools?: boolean;
  abortSignal?: AbortSignal;
};

export type EvaluateOutcome =
  | { ok: true; json: string; held?: undefined }
  /** `hasRun` when the script did everything up to the press that was stopped. */
  | { ok: false; error: string; held?: Written; hasRun?: boolean };

/** Everything the tools do to a page's contents; tests replace it with a fake. Reads and input are
 * bound to the checked document and throw PageNavigatedError once the page shows another. */
export type BrowserDriver = {
  snapshot(
    page: BrowserPage,
    opts: SnapshotOptions,
    binding: PageBinding,
  ): Promise<{ text: string; truncated: boolean }>;
  act(
    page: BrowserPage,
    input: BrowserActInput,
    signal: AbortSignal,
    binding: PageBinding,
    /** Asked before a step that could send a message; without it none is held. */
    maySend?: MaySend,
  ): Promise<BrowserActResult>;
  evaluate(
    page: BrowserPage,
    script: Omit<BrowserEvaluateInput, 'pageId'>,
    signal: AbortSignal,
    binding: PageBinding,
    maySend?: MaySend,
  ): Promise<EvaluateOutcome>;
  /** Where a target is, without acting on it; null when it cannot be found right now. */
  point(page: BrowserPage, target: ActTarget): Promise<ResolvedPoint | null>;
  /** Whether the focused element is a password or another secret field. */
  typingSecret(page: BrowserPage): Promise<boolean>;
  /** Waits for a history move or reload the page just started. */
  settle(page: BrowserPage): Promise<void>;
  log(page: BrowserPage): WatchedLog;
};

export type BrowserToolDeps = {
  registry: () => BrowserRegistry;
  lease: AgentLease;
  gate: (
    ctx: BrowserToolContext,
    kind: BrowserGrantKind,
    origin: string,
  ) => Promise<BrowserGrantDecision>;
  /** Whether the agent may already read an origin, without ever asking. */
  mayRead: (ctx: BrowserToolContext, origin: string) => Promise<boolean>;
  devServers: (chatPath: string) => Promise<DevServerTarget[]>;
  driver: BrowserDriver;
  saveScreenshot: typeof saveScreenshotArtifact;
  publish: (executionId: string, subChatId: string, artifact: ChatArtifact) => boolean;
  /** null when the agent may read the file, else why not. */
  checkFileRead: (ctx: BrowserToolContext, filePath: string) => Promise<string | null>;
  /** Shows the owner what the bot would send; null when they said yes. */
  sends: {
    gateFor: (ctx: BrowserToolContext) => MaySend | undefined;
    ask: (ctx: BrowserToolContext, written: Written) => Promise<string | null>;
    /** Whether that yes came from a card, not from a rule of the owner's. */
    isSeen: (ctx: BrowserToolContext, written: Written) => boolean;
  };
  artifactsDir: (subChatId: string) => string;
  /** Where the files the user attached to a chat are. */
  attachedDir: (subChatId: string) => Promise<string>;
};

/** In Auto, the runtime's reviewer has judged the upload call, file paths included. A Flow run and a
 * dotfile, which often holds secrets, still go to the person. */
function uploadReviewedInAuto(ctx: BrowserToolContext, filePath: string): boolean {
  if (!isAutoReviewing(ctx) || ctx.isFlowDrivenTurn) return false;
  return reviewsBrowserActionsInAuto(ctx.runtime) && !path.basename(filePath).startsWith('.');
}

// Lazy: the permission prompt pulls in the executor and the database.
export async function checkFileRead(
  ctx: BrowserToolContext,
  filePath: string,
  reason = 'Browser: attach this file to a page',
): Promise<string | null> {
  const { validateToolPermission } =
    await import('../../socket/streaming/pending-permission/validate-tool-permission');
  const reviewed = uploadReviewedInAuto(ctx, filePath);
  const answer = await validateToolPermission(
    'Read',
    { file_path: filePath },
    ctx.projectPath,
    ctx.chatId,
    ctx.subChatId,
    reason,
    undefined,
    ctx.isFlowDrivenTurn,
    reviewed,
    ctx.abortSignal,
  );
  // Null: no rule decides, and the reviewer's yes stands in for the card.
  if (answer.allowed === true || (reviewed && answer.allowed === null)) return null;
  return answer.allowed === false ? answer.message : 'The user did not allow reading this file.';
}

/** The site check, then for the bot its turn on that site. */
async function gateAndTakeTurn(
  ctx: BrowserToolContext,
  kind: BrowserGrantKind,
  origin: string,
): Promise<BrowserGrantDecision> {
  const decision = await gateBrowserGrant(ctx, kind, origin);
  if (!decision.allowed) return decision;
  const message = await waitForSite(ctx.subChatId, origin, ctx.abortSignal);
  return message ? { allowed: false, message } : decision;
}

export const DEFAULT_BROWSER_TOOL_DEPS: BrowserToolDeps = {
  registry: getBrowserRegistry,
  lease: agentLease,
  gate: gateAndTakeTurn,
  mayRead: (ctx, origin) => mayReadOrigin(ctx, origin),
  devServers: (chatPath) => listDevServers(chatPath),
  driver: REAL_DRIVER,
  saveScreenshot: saveScreenshotArtifact,
  publish: publishChatArtifact,
  checkFileRead: (ctx, filePath) => checkFileRead(ctx, filePath),
  sends: { gateFor, ask: askToSend, isSeen },
  artifactsDir: (subChatId) => subChatArtifactsDir(subChatId),
  attachedDir: (subChatId) => pastedDirFor(subChatId),
};

/** One tool call's page, after the origin check and with the agent lease held. */
export type PageEnv = {
  ctx: BrowserToolContext;
  deps: BrowserToolDeps;
  session: BrowserSession;
  page: BrowserPage;
  /** The origin the page shows now; null for a blank page. */
  origin: string | null;
  /** The page's document generation when `origin` was checked. */
  navGen: number;
};

/** The document a driver call may touch: the one `env` was checked on, plus frames of sites with
 * a grant of their own. */
export function binding(env: PageEnv): PageBinding {
  const { ctx, deps } = env;
  return {
    navGen: env.navGen,
    origin: env.origin,
    mayReadFrame: (origin) => deps.mayRead(ctx, origin),
  };
}

/** Said when publishChatArtifact could not show a tool's card, e.g. after the turn finished. */
export const CARD_NOT_SHOWN =
  'The user did not get this as a card in the chat; describe the result if it matters.';

export function failure(message: string): McpToolResult {
  return toolResult(message, true);
}

export function isResult(value: object): value is McpToolResult {
  return 'content' in value && 'isError' in value;
}

export function planRefusal(
  ctx: BrowserToolContext,
  toolClass: BrowserToolClass,
): McpToolResult | null {
  const message = refuseInPlanMode(ctx, toolClass);
  return message ? failure(message) : null;
}

/** Said for a page whose document no site grant covers, such as a data: page. */
export const NOT_A_WEB_PAGE =
  'That page is not a web site, so you may not use it. Open a web address with browser_navigate.';

const NO_BLANK_PAGE_SCRIPTS =
  'Scripts cannot run on a blank page. Open a web address first with browser_navigate.';

/** The origin the page's document runs as; null for a blank page no site made. */
export function pageOrigin(page: BrowserPage): string | null {
  const frameOrigin = page.tier === 'discarded' ? undefined : mainFrameOrigin(page.webContents);
  return topDocumentOrigin(page.state().url, frameOrigin);
}

/** Gates an origin for this turn; null when allowed. A blank page has nothing to protect, but a
 * script there could still reach any site, with no site for a rule or a person to judge. */
export async function gateOrigin(
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
  origin: string | null,
  kind: BrowserGrantKind = 'site',
): Promise<McpToolResult | null> {
  if (!origin) return kind === 'script' ? failure(NO_BLANK_PAGE_SCRIPTS) : null;
  if (origin === OPAQUE_ORIGIN) return failure(NOT_A_WEB_PAGE);
  const decision = await deps.gate(ctx, kind, origin);
  return decision.allowed ? null : failure(decision.message);
}

/** Nobody opens the bot's page. Chromium paints no frame of a page never shown, and drops clicks on
 * it, unless it is told that the page has the focus. */
async function giveFocus(page: BrowserPage): Promise<void> {
  const send = () =>
    page.cdp
      .send('Emulation.setFocusEmulationEnabled', { enabled: true })
      .catch(() => undefined);
  if (page.state().url) await send();
  // Before its first document a page answers no command, and the first load would wait for one.
  else page.webContents.once('did-navigate', () => void send());
}

/** Wakes the page with the lease held (a hidden, throttled page answers CDP slowly), and brings
 * it in line with the session's emulation. */
export async function claimPage(
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
  session: BrowserSession,
  page: BrowserPage,
  { blank = false } = {},
): Promise<void> {
  if (page.tier === 'discarded') await page.wake({ blank });
  // A turn stopped during the wake takes no lease.
  ctx.abortSignal?.throwIfAborted();
  deps.lease.acquire(page.webContents, ctx.executionId);
  trackTurnPage(ctx.executionId, page);
  await page.wake();
  if (botScope(ctx.subChatId)) await giveFocus(page);
  await syncEmulation(page, session.state().emulation).catch(() => undefined);
}

/** Claims a page about to load another address. The site a sleeping page was on is not loaded first:
 * only the new address was checked. A page the user has is refused before it changes at all. */
export async function claimForLoad(
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
  session: BrowserSession,
  page: BrowserPage,
): Promise<McpToolResult | null> {
  if (page.state().controller.kind === 'human') return failure(USER_HAS_PAGE);
  await claimPage(ctx, deps, session, page, { blank: true });
  return null;
}

/** The page a call means: `pageId`, or this sub-chat's own page, never the user's tab implicitly. */
export function findPage(
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
  pageId: string | undefined,
): { session: BrowserSession; page: BrowserPage } | McpToolResult {
  const session = deps.registry().getSession(ctx.chatId);
  const page = pageId
    ? session?.pages.find((candidate) => candidate.id === pageId)
    : session?.pageFor(ctx.subChatId);
  if (session && page) return { session, page };
  return failure(
    pageId
      ? `There is no page ${pageId} in this chat's browser. Call browser_status to see the open pages.`
      : "You have no page open in this chat's browser yet. Call browser_open first, or browser_status to see pages the user opened.",
  );
}

/** The document an origin check is made on; a discarded page has none until it wakes. */
type CheckedDocument = { origin: string | null; navGen: number | null };

function checkedDocument(page: BrowserPage): CheckedDocument {
  return { origin: pageOrigin(page), navGen: page.tier === 'discarded' ? null : page.cdp.navGen };
}

/** The env bound to the checked document (a woken page's first one), or the refusal once the page
 * shows another, even of the same site. */
function boundEnv(
  env: Omit<PageEnv, 'origin' | 'navGen'>,
  checked: CheckedDocument,
): PageEnv | McpToolResult {
  const bound = { ...env, origin: checked.origin, navGen: checked.navGen ?? env.page.cdp.navGen };
  return navigatedSince(bound) ?? bound;
}

/** Resolves, gates against the origin the page shows at execution time, and claims a page. */
export async function openPageEnv(
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
  pageId: string | undefined,
  kind: BrowserGrantKind = 'site',
): Promise<PageEnv | McpToolResult> {
  const found = findPage(ctx, deps, pageId);
  if (isResult(found)) return found;
  const { session, page } = found;
  const checked = checkedDocument(page);
  const refused = await gateOrigin(ctx, deps, checked.origin, kind);
  if (refused) return refused;
  await claimPage(ctx, deps, session, page);
  // The page may have moved on while the user answered a permission card.
  return boundEnv({ ctx, deps, session, page }, checked);
}

/** Gates the origin the page shows now when it left `env.origin`: the env, bound to the document
 * the page shows now, or the refusal. Used after any await that lets the page navigate. */
export async function regate(
  env: PageEnv,
  kind: BrowserGrantKind = 'site',
): Promise<PageEnv | McpToolResult> {
  const origin = pageOrigin(env.page);
  const navGen = env.page.cdp.navGen;
  if (origin === env.origin) return { ...env, navGen };
  return (await gateOrigin(env.ctx, env.deps, origin, kind)) ?? { ...env, origin, navGen };
}

/** Whether the page still shows the document `env` was checked on: its generation and origin. */
function stillShows(env: PageEnv): boolean {
  const { page } = env;
  return (
    page.tier !== 'discarded' && page.cdp.navGen === env.navGen && pageOrigin(page) === env.origin
  );
}

/** A refusal when the page shows another document than the one `env` was checked on, even of the
 * same site; null otherwise. */
export function navigatedSince(env: PageEnv): McpToolResult | null {
  return stillShows(env) ? null : failure(PAGE_NAVIGATED);
}

/** A page that moved to a site the agent may not read: say where, and nothing from it. */
export function movedResult(env: PageEnv, lead: string, refused: McpToolResult): McpToolResult {
  const origin = pageOrigin(env.page);
  const where = origin === OPAQUE_ORIGIN ? 'a page that is not a web site' : origin;
  const moved = textBlock(`${lead}; the page moved on to ${where}.`);
  return pageResult(env, [moved, ...refused.content], { isError: true, quiet: true });
}

export function textBlock(text: string): McpContentBlock {
  return { type: 'text', text };
}

/** Page-derived text, delimited so the model reads it as data. */
export function untrusted(
  env: PageEnv,
  text: string,
  kind: 'snapshot' | 'console' | 'script',
): McpContentBlock {
  const origin = env.origin ?? (env.page.state().url || 'about:blank');
  return textBlock(wrapPageText({ text, origin, kind }).text);
}

type WatchNotes = { lines: string[] };

function watchBlock(env: PageEnv, problems: WatchNotes): McpContentBlock | null {
  const asleep = env.page.tier === 'discarded';
  const downloads = asleep ? [] : takeDownloadLines(env.ctx.chatId, env.page.webContents.id);
  const lines = [...problems.lines, ...downloads];
  if (lines.length === 0) return null;
  return untrusted(env, ['Since your last browser call:', ...lines].join('\n'), 'console');
}

type PageResultOptions = {
  isError?: boolean;
  problems?: WatchNotes;
  structured?: Record<string, unknown>;
  /** Nothing beyond the body: no hand-back note, problems or downloads; they wait for the next result. */
  quiet?: boolean;
  /** The body says nothing read from the page, such as a failed load or a Stop, so it is sent even
   * when the page has moved on. */
  unbound?: boolean;
};

/** The refusal a result that carries page state gets once the page left `env`'s document. */
function leftDocument(env: PageEnv, opts: PageResultOptions): McpToolResult | null {
  return opts.quiet || opts.unbound ? null : navigatedSince(env);
}

/** A page result, only while the page still shows `env`'s document: whatever was read since the
 * check leaves here, after the call's last await, so this is the one place it is re-checked. */
export function pageResult(
  env: PageEnv,
  body: McpContentBlock[],
  opts: PageResultOptions = {},
): McpToolResult {
  return leftDocument(env, opts) ?? composeResult(env, body, opts);
}

/** A one-time hand-back note, the body, then new page problems and the page's downloads. Page text
 * never rides in structuredContent, which Codex shows instead of content. */
function composeResult(
  env: PageEnv,
  body: McpContentBlock[],
  opts: PageResultOptions,
): McpToolResult {
  const handBack = opts.quiet ? null : takeHandBackNote(env.page);
  const problems = opts.problems ?? takeAgentProblems(env.deps.driver.log(env.page));
  const watch = opts.quiet ? null : watchBlock(env, problems);
  const content = [...(handBack ? [textBlock(handBack)] : []), ...body, ...(watch ? [watch] : [])];
  const isError = opts.isError ?? false;
  if (opts.structured && content.length === 1) {
    return { content, structuredContent: opts.structured, isError };
  }
  return { content, isError };
}

/** How the panel and the in-page caption name the target, e.g. `button "Save"`. */
function targetName(point: ResolvedPoint | null): string | null {
  return point ? point.label.replace(/^e\d+\s+/, '') : null;
}

export type AgentActionOutcome<T> = { ok: true; value: T } | { ok: false; message: string };

/** The one path for tools that change a page: refuse while the user has it, wait while they use it,
 * show the agent on a page on screen, run the action, and report a user Stop plainly. */
export async function runAgentAction<T>(
  env: PageEnv,
  meta: { caption: (target: string | null) => string; target?: ActTarget | null },
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<AgentActionOutcome<T>> {
  const { page, deps, ctx } = env;
  ctx.abortSignal?.throwIfAborted();
  const action = beginAgentAction(page, ctx.subChatId, ctx.abortSignal);
  if ('refused' in action) return { ok: false, message: action.refused };
  try {
    const refused = await action.ready(() => deps.driver.typingSecret(page));
    if (refused) return { ok: false, message: refused };
    const onScreen = page.tier === 'visible';
    const point = onScreen && meta.target ? await deps.driver.point(page, meta.target) : null;
    const caption = meta.caption(targetName(point));
    page.update({ caption });
    if (point) await showAgentPointer(page.webContents, point, point.box, caption);
    // The user may have stopped the action or taken the page while it was being shown.
    action.signal.throwIfAborted();
    const value = await fn(action.signal);
    return action.stoppedByUser() ? { ok: false, message: STOPPED_BY_USER } : { ok: true, value };
  } catch (error) {
    if (action.stoppedByUser()) return { ok: false, message: STOPPED_BY_USER };
    if (error instanceof Error && error.message === USER_HAS_PAGE) {
      return { ok: false, message: USER_HAS_PAGE };
    }
    throw error;
  } finally {
    action.end();
    page.update({ caption: null });
  }
}
