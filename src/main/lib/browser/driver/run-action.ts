import type { WebContents } from 'electron';
import type { BrowserActOutput } from '../../../../shared/types/browser';
import type { Written } from '../../../../shared/lib/browser/written';
import type { BrowserActInput } from '../../mcp/browser-tools/schemas';
import {
  type ActTarget,
  type ResolvedNode,
  resolveNode,
  resolvePoint,
  targetLabel,
  waitFrame,
} from './actionability';
import {
  BrowserCdp,
  CdpTimeoutError,
  DialogOpenError,
  type PageBinding,
  PageNavigatedError,
} from './cdp-session';
import {
  clickAt,
  comboLabel,
  type Dispatch,
  dragTo,
  fieldState,
  focusNode,
  hoverAt,
  type MouseState,
  pressKey,
  releaseMouse,
  selectOptions,
  typeText,
  uploadFiles,
  wheelAt,
  type Write,
} from './input';
import { type MaySend, noteTyped, writtenBefore } from './written';
import { formatDelta, formatLog } from './output';
import { isTooLargeForDelta, snapshotDelta, snapshotPage } from './role-snapshot';
import {
  pollUntil,
  type RequestWatch,
  type Settled,
  settle,
  waitForCondition,
  watchRequests,
} from './settle';

/** The page fields the driver needs; `webContents` keys its single CDP session. */
export type DriverPage = { id: string; webContents: WebContents };

export type BrowserActResult = BrowserActOutput & {
  /** The summary line, then the snapshot delta (or a fresh snapshot after a navigation), any open
   * dialog and new page errors. Page-derived: wrap it as untrusted before it reaches a model. */
  text: string;
  /** The document generation `text` was read on; the caller gates that document's origin. */
  navGen: number;
  /** The message this step would have sent; nothing was pressed. */
  held?: Written;
};

export type RunActionOptions = {
  signal?: AbortSignal;
  platform?: NodeJS.Platform;
  /** The checked document: no input is sent once the page shows another. */
  binding?: PageBinding;
  /** Asked before a step that could send a message written on the page; without it nothing is held. */
  maySend?: MaySend;
};

const DEFAULT_TIMEOUT_MS = 5_000;
const TYPED_PREVIEW_MAX = 60;
const CHANGE_WAIT_MS = 1_000;
const CHANGE_POLL_MS = 200;
const NOTHING_CHANGED = 'Nothing on the page has changed yet.';
const STILL_LOADING = 'Something the page asked for is still loading.';
const TOO_LARGE = 'The page is too large to say what changed. Take a snapshot to see.';

/** A dispatch cut short: a dialog opened, or the call was aborted. The input may have landed. */
class Interrupted extends Error {
  constructor(readonly reason: 'dialog' | 'aborted') {
    super(reason);
  }
}

type Interrupts = { promise: Promise<never>; dispose: () => void };

function watchInterrupts(cdp: BrowserCdp, signal?: AbortSignal): Interrupts {
  let reject: (error: Interrupted) => void = () => {};
  const promise = new Promise<never>((_, fail) => {
    reject = fail;
  });
  promise.catch(() => undefined);
  const off = cdp.on((method) => {
    if (method === 'Page.javascriptDialogOpening') reject(new Interrupted('dialog'));
  });
  const onAbort = () => reject(new Interrupted('aborted'));
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();
  return {
    promise,
    dispose: () => {
      off();
      signal?.removeEventListener('abort', onAbort);
    },
  };
}

/** Checks right before each send, with no await in between, so nothing reaches another document. */
function pageWriter(cdp: BrowserCdp, opts: RunActionOptions): Write {
  return async (method, params, sessionId) => {
    if (opts.signal?.aborted) throw new Interrupted('aborted');
    cdp.assertBound(opts.binding);
    return cdp.send(method, params, sessionId);
  };
}

function dispatcher(write: Write, interrupts: Interrupts): Dispatch {
  return async (method, params) => {
    await Promise.race([write(method, params), interrupts.promise]);
  };
}

type ActContext = {
  cdp: BrowserCdp;
  binding?: PageBinding;
  write: Write;
  dispatch: Dispatch;
  mouse: MouseState;
  signal?: AbortSignal;
  maySend?: MaySend;
  platform: NodeJS.Platform;
  timeoutMs: number;
};

function pageTarget(input: BrowserActInput): ActTarget {
  if (input.action === 'dialog') return {};
  const xy = 'x' in input ? { x: input.x, y: input.y } : {};
  return { ref: input.ref, selector: input.selector, ...xy };
}

function hasTarget(target: ActTarget): boolean {
  return Boolean(target.ref || target.selector || target.x !== undefined);
}

async function viewportCentre(cdp: BrowserCdp): Promise<{ x: number; y: number; height: number }> {
  const { cssLayoutViewport: v } = await cdp.send<{
    cssLayoutViewport: { clientWidth: number; clientHeight: number };
  }>('Page.getLayoutMetrics');
  return { x: v.clientWidth / 2, y: v.clientHeight / 2, height: v.clientHeight };
}

async function scrollPosition(cdp: BrowserCdp): Promise<string> {
  const { result } = await cdp.send<{ result: { value?: number[] } }>('Runtime.evaluate', {
    expression:
      '[Math.round(scrollY), Math.max(0, document.documentElement.scrollHeight - innerHeight)]',
    returnByValue: true,
  });
  const [y, max] = result.value ?? [];
  return y === undefined ? '' : ` (page at ${y} of ${max} px)`;
}

type ActInputs = { [A in BrowserActInput['action']]: Extract<BrowserActInput, { action: A }> };
type ActHandlers = {
  [A in keyof ActInputs]: (ctx: ActContext, input: ActInputs[A]) => Promise<string>;
};

type PointOptions = { timeoutMs: number; signal?: AbortSignal };

function pointOptions(ctx: ActContext): PointOptions {
  return { timeoutMs: ctx.timeoutMs, signal: ctx.signal };
}

async function requireNode(ctx: ActContext, input: BrowserActInput): Promise<ResolvedNode> {
  const node = await resolveNode(ctx.cdp, pageTarget(input));
  if (!node) throw new Error(`${input.action} needs ref or selector.`);
  return node;
}

function clickVerb(double: boolean, button: string): string {
  if (double) return 'double-clicked';
  return button === 'left' ? 'clicked' : `${button}-clicked`;
}

async function performClick(
  ctx: ActContext,
  input: ActInputs['click'] | ActInputs['dblclick'],
): Promise<string> {
  const point = await resolvePoint(ctx.cdp, pageTarget(input), pointOptions(ctx));
  const double = input.action === 'dblclick';
  const button = input.action === 'click' ? (input.button ?? 'left') : 'left';
  await clickAt(ctx.dispatch, point, button, double ? 2 : 1, ctx.mouse);
  return `✓ ${clickVerb(double, button)} ${point.label}`;
}

async function performHover(ctx: ActContext, input: ActInputs['hover']): Promise<string> {
  const point = await resolvePoint(ctx.cdp, pageTarget(input), pointOptions(ctx));
  await hoverAt(ctx.dispatch, point);
  return `✓ hovered ${point.label}`;
}

function typedPreview(text: string): string {
  const chars = [...text];
  return chars.length > TYPED_PREVIEW_MAX ? `${chars.slice(0, TYPED_PREVIEW_MAX).join('')}…` : text;
}

async function performType(ctx: ActContext, input: ActInputs['type']): Promise<string> {
  const node = await resolveNode(ctx.cdp, pageTarget(input));
  if (node) await focusNode(ctx.write, node);
  const state = await fieldState(ctx.cdp, node);
  const label = node?.label ?? 'the focused element';
  if (state !== 'ok' && state !== 'secret') throw new Error(`${label} ${state}`);
  noteTyped(ctx.cdp, node);
  await typeText(ctx.dispatch, input.text, Boolean(input.clear));
  // Secrets are never echoed back, not even into the model's context.
  if (state === 'secret') return `✓ typed ${[...input.text].length} characters into ${label}`;
  return `✓ typed ${JSON.stringify(typedPreview(input.text))} into ${label}`;
}

async function performPress(ctx: ActContext, input: ActInputs['press']): Promise<string> {
  const node = await resolveNode(ctx.cdp, pageTarget(input));
  if (node) await focusNode(ctx.write, node);
  const modifiers = input.modifiers ?? [];
  await pressKey(ctx.dispatch, input.key, modifiers, ctx.platform);
  return `✓ pressed ${comboLabel(input.key, modifiers)}${node ? ` in ${node.label}` : ''}`;
}

async function performSelect(ctx: ActContext, input: ActInputs['select']): Promise<string> {
  const node = await requireNode(ctx, input);
  const selected = await selectOptions(ctx.cdp, ctx.write, node, input.values);
  return `✓ selected ${selected.map((s) => JSON.stringify(s)).join(', ')} in ${node.label}`;
}

type ScrollDeltas = { deltaX: number; deltaY: number };

/** Without deltas, scrolls down most of a screen. */
function scrollDeltas(input: ActInputs['scroll'], viewportHeight: number): ScrollDeltas {
  if (input.deltaX === undefined && input.deltaY === undefined) {
    return { deltaX: 0, deltaY: Math.round(viewportHeight * 0.8) };
  }
  return { deltaX: input.deltaX ?? 0, deltaY: input.deltaY ?? 0 };
}

async function performScroll(ctx: ActContext, input: ActInputs['scroll']): Promise<string> {
  const target = pageTarget(input);
  const centre = await viewportCentre(ctx.cdp);
  const point = hasTarget(target)
    ? await resolvePoint(ctx.cdp, target, { ...pointOptions(ctx), hitTest: false })
    : null;
  const { deltaX, deltaY } = scrollDeltas(input, centre.height);
  await wheelAt(ctx.dispatch, point?.x ?? centre.x, point?.y ?? centre.y, deltaX, deltaY);
  if (point) return `✓ scrolled by (${deltaX}, ${deltaY}) px in ${point.label}`;
  await waitFrame(ctx.cdp);
  return `✓ scrolled by (${deltaX}, ${deltaY}) px${await scrollPosition(ctx.cdp)}`;
}

async function performDrag(ctx: ActContext, input: ActInputs['drag']): Promise<string> {
  const from = await resolvePoint(ctx.cdp, pageTarget(input), pointOptions(ctx));
  const to = await resolvePoint(ctx.cdp, input.to, { ...pointOptions(ctx), hitTest: false });
  const kind = await dragTo(ctx.cdp, ctx.dispatch, from, to, ctx.mouse);
  const note = kind === 'pointer' ? ' (no HTML drag started; moved the pointer)' : '';
  return `✓ dragged ${from.label} onto ${to.label}${note}`;
}

async function performUpload(ctx: ActContext, input: ActInputs['upload']): Promise<string> {
  const node = await requireNode(ctx, input);
  await uploadFiles(ctx.write, node, input.paths);
  const names = input.paths.map((p) => p.split(/[\\/]/).pop() ?? p);
  return `✓ attached ${names.join(', ')} to ${node.label}`;
}

async function performDialog(ctx: ActContext, input: ActInputs['dialog']): Promise<string> {
  const dialog = ctx.cdp.pendingDialog;
  if (!dialog) throw new Error('No dialog is open.');
  await ctx.cdp.handleDialog(input.accept, input.promptText);
  const verb = input.accept ? 'accepted' : 'dismissed';
  return `✓ ${verb} the ${dialog.type} dialog ${JSON.stringify(dialog.message)}`;
}

function waitSubject(input: ActInputs['wait_for']): string {
  if (input.text !== undefined) return JSON.stringify(input.text);
  if (input.urlIncludes !== undefined)
    return `the URL containing ${JSON.stringify(input.urlIncludes)}`;
  return targetLabel(pageTarget(input));
}

async function performWaitFor(ctx: ActContext, input: ActInputs['wait_for']): Promise<string> {
  const subject = waitSubject(input);
  const condition = {
    ...pageTarget(input),
    text: input.text,
    gone: input.gone,
    urlIncludes: input.urlIncludes,
    origin: ctx.binding ? ctx.binding.origin : ctx.cdp.topOrigin,
  };
  if (await waitForCondition(ctx.cdp, condition, ctx.timeoutMs, ctx.signal)) {
    return `✓ ${subject} ${input.gone ? 'went away' : 'appeared'}`;
  }
  const verb = input.gone ? 'to go away' : 'to appear';
  throw new Error(`waited ${ctx.timeoutMs / 1000} s for ${subject} ${verb}; it did not happen`);
}

const ACTIONS: ActHandlers = {
  click: performClick,
  dblclick: performClick,
  hover: performHover,
  type: performType,
  press: performPress,
  select: performSelect,
  scroll: performScroll,
  drag: performDrag,
  upload: performUpload,
  dialog: performDialog,
  wait_for: performWaitFor,
};

function perform<A extends keyof ActInputs>(
  ctx: ActContext,
  action: A,
  input: ActInputs[A],
): Promise<string> {
  return ACTIONS[action](ctx, input);
}

type StepResult = { ok: boolean; summary: string; held?: Written };

function failure(input: BrowserActInput, error: Error): StepResult {
  if (error instanceof Interrupted && error.reason === 'dialog') {
    return { ok: true, summary: `✓ the ${input.action} opened a dialog` };
  }
  if (error instanceof Interrupted)
    return { ok: false, summary: `✗ stopped before the ${input.action} finished` };
  if (error instanceof CdpTimeoutError) {
    const advice = 'It may still have happened; check with browser_snapshot before retrying.';
    return { ok: false, summary: `✗ ${input.action} timed out: ${error.message} ${advice}` };
  }
  return { ok: false, summary: `✗ ${error.message}` };
}

/** The message this step would send without a yes; null when it may go on. */
async function heldBefore(ctx: ActContext, input: BrowserActInput): Promise<Written | null> {
  if (!ctx.maySend) return null;
  const written = await writtenBefore(ctx.cdp, input, ctx.binding?.mayReadFrame);
  if (!written || (written.isUnsure && 'sends' in input && input.sends === false)) return null;
  return ctx.maySend(written) ? null : written;
}

async function step(ctx: ActContext, input: BrowserActInput): Promise<StepResult> {
  try {
    if (ctx.signal?.aborted) throw new Interrupted('aborted');
    const dialog = ctx.cdp.pendingDialog;
    if (dialog && input.action !== 'dialog') throw new DialogOpenError(dialog);
    const held = await heldBefore(ctx, input);
    if (held) return { ok: false, summary: `✗ the ${input.action} would send a message`, held };
    return { ok: true, summary: await perform(ctx, input.action, input) };
  } catch (error) {
    if (error instanceof PageNavigatedError) throw error;
    return stepFailure(ctx, input, error instanceof Error ? error : new Error(String(error)));
  }
}

/** Whatever a stopped call failed on, the stop is the reason. */
function stepFailure(ctx: ActContext, input: BrowserActInput, error: Error): StepResult {
  const stopped = ctx.signal?.aborted && !(error instanceof Interrupted);
  return failure(input, stopped ? new Interrupted('aborted') : error);
}

function dialogLine(cdp: BrowserCdp): string | null {
  const dialog = cdp.pendingDialog;
  if (!dialog) return null;
  return `Dialog open: ${dialog.type} ${JSON.stringify(dialog.message)}. Answer it with action "dialog" before anything else.`;
}

/** Input that is meant to change something on the page. */
const CHANGES_PAGE: ReadonlySet<BrowserActInput['action']> = new Set([
  'click',
  'dblclick',
  'type',
  'press',
  'select',
  'drag',
  'upload',
]);

/** What changed. A page that answers over an open connection shows nothing on its way, so while
 * nothing has changed yet it gets a moment more. */
async function changesReport(
  cdp: BrowserCdp,
  isExpected: boolean,
  { signal, binding }: RunActionOptions,
): Promise<string | null> {
  const base = cdp.lastSnapshot;
  if (isTooLargeForDelta(base)) return isExpected ? TOO_LARGE : null;
  const { navGen } = cdp;
  let changes: string | null = null;
  const isAnswered = async () => {
    const delta = await snapshotDelta(cdp, binding?.mayReadFrame, base);
    changes = delta && formatDelta(delta.added, delta.removed);
    return !delta || Boolean(changes) || cdp.navGen !== navGen || Boolean(cdp.pendingDialog);
  };
  const waitMs = isExpected ? CHANGE_WAIT_MS : 0;
  if (await pollUntil(isAnswered, waitMs, CHANGE_POLL_MS, signal)) return changes;
  return isExpected && !signal?.aborted ? NOTHING_CHANGED : null;
}

async function pageReport(
  cdp: BrowserCdp,
  settled: Settled,
  requests: RequestWatch | null,
  opts: RunActionOptions,
): Promise<string | null> {
  if (cdp.pendingDialog) return null;
  if (settled.navigated) {
    const { text } = await snapshotPage(cdp, { mayReadFrame: opts.binding?.mayReadFrame });
    return `Navigated to ${settled.url}\n${text}`;
  }
  const changes = await changesReport(cdp, requests !== null, opts);
  return [changes, requests?.isLoading() && STILL_LOADING].filter(Boolean).join('\n') || null;
}

type AfterStep = { settled: Settled; report: string | null; navGen: number };

async function afterStep(
  cdp: BrowserCdp,
  startGen: number,
  /** Set when the action was meant to change the page. */
  requests: RequestWatch | null,
  opts: RunActionOptions,
): Promise<AfterStep> {
  if (opts.signal?.aborted) {
    const settled = { navigated: cdp.navGen !== startGen, url: cdp.url };
    return { settled, report: null, navGen: cdp.navGen };
  }
  const settled = await settle(cdp, startGen, requests, opts.signal);
  const navGen = cdp.navGen;
  const report = await pageReport(cdp, settled, requests, opts).catch(
    (e) => `(could not read the page: ${e instanceof Error ? e.message : String(e)})`,
  );
  return { settled, report, navGen };
}

/** One browser_act step on a driver session; `runBrowserAction` runs it in the page's queue. */
export async function runActionOn(
  cdp: BrowserCdp,
  pageId: string,
  input: BrowserActInput,
  opts: RunActionOptions = {},
): Promise<BrowserActResult> {
  await cdp.ready();
  cdp.assertBound(opts.binding);
  const startGen = cdp.navGen;
  const logCursor = cdp.log.cursor;
  const interrupts = watchInterrupts(cdp, opts.signal);
  const write = pageWriter(cdp, opts);
  const ctx: ActContext = {
    cdp,
    binding: opts.binding,
    write,
    dispatch: dispatcher(write, interrupts),
    mouse: { down: null },
    signal: opts.signal,
    maySend: opts.maySend,
    platform: opts.platform ?? process.platform,
    timeoutMs: ('timeoutMs' in input ? input.timeoutMs : undefined) ?? DEFAULT_TIMEOUT_MS,
  };
  const requests = CHANGES_PAGE.has(input.action) ? watchRequests(cdp) : null;
  try {
    const result = await step(ctx, input).finally(() => {
      interrupts.dispose();
      // A button pressed on a document the page has left is not released onto the new one.
      if (cdp.isBound(opts.binding)) releaseMouse(cdp, ctx.mouse);
    });
    const after = await afterStep(cdp, startGen, result.ok ? requests : null, opts);
    const { settled, report, navGen } = after;
    const sections = [
      result.summary,
      report,
      dialogLine(cdp),
      formatLog(cdp.log.drainSince(logCursor)),
    ];
    return { pageId, ...result, ...settled, navGen, text: sections.filter(Boolean).join('\n') };
  } finally {
    requests?.stop();
  }
}

/**
 * Runs one browser_act step: resolve and check the target, dispatch trusted input once (never
 * retried), settle, then report. The caller holds the agent lease and has woken the page.
 */
export function runBrowserAction(
  page: DriverPage,
  input: BrowserActInput,
  opts: RunActionOptions = {},
): Promise<BrowserActResult> {
  const cdp = BrowserCdp.for(page.webContents);
  return cdp.exclusive(() => runActionOn(cdp, page.id, input, opts), opts.signal);
}
