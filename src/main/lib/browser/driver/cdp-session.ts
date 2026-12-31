import type { WebContents } from 'electron';
import { z } from 'zod';
import {
  isSharedFrameOrigin,
  toOrigin,
  topDocumentOrigin,
} from '../../../../shared/lib/browser/origin';
import type { BrowserDialogInfo } from '../../../../shared/types/browser';
import type { BrowserCdpListener, BrowserCdp as BrowserCdpContract, CdpParams } from '../types';
import { type CdpWire, wireFor } from './cdp-wire';
import {
  logEventOrigin,
  PAGE_LOG_EVENTS,
  PageLog,
  type PageLogEvent,
  REQUEST_FOLLOW_UPS,
} from './page-log';
import { RefTable } from './ref-table';

/** What a gated call may touch: the document the origin check passed on (its generation and
 * origin), and which other sites' frames have a grant of their own. */
export type PageBinding = {
  navGen: number;
  origin: string | null;
  mayReadFrame: (origin: string) => Promise<boolean>;
};

export const PAGE_NAVIGATED = 'The page navigated while this was running; take a new snapshot.';

export class PageNavigatedError extends Error {
  constructor() {
    super(PAGE_NAVIGATED);
    this.name = 'PageNavigatedError';
  }
}

/** The last full compact snapshot, for action deltas; `whole` has its long text uncut. */
type SnapshotMemo = {
  lines: ReadonlySet<string>;
  whole: ReadonlySet<string>;
  axNodes: number;
};

export class DialogOpenError extends Error {
  constructor(readonly dialog: BrowserDialogInfo) {
    super(
      `A ${dialog.type} dialog is open: ${JSON.stringify(dialog.message)}. Answer it with browser_act action "dialog" first.`,
    );
    this.name = 'DialogOpenError';
  }
}

/** A command the protocol rejected; its message is Chromium's own text, never page content. */
export class CdpProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CdpProtocolError';
  }
}

// Chromium's reply to a script addressed to a document that has gone.
const CONTEXT_GONE =
  /uniqueContextId not found|Execution context was destroyed|Cannot find context/i;

export class CdpTimeoutError extends Error {
  constructor(method: string, ms: number) {
    super(`The page did not answer ${method} within ${Math.round(ms / 1000)} s.`);
    this.name = 'CdpTimeoutError';
  }
}

const PAGE_CLOSED = 'The page was closed.';
const DEFAULT_TIMEOUT_MS = 10_000;
const ATTACH_TIMEOUT_MS = 5_000;
const DIALOG_TYPES = new Set<string>(['alert', 'confirm', 'prompt', 'beforeunload']);

type FrameEvent = { frame: { id: string; parentId?: string } };
type DriverEvent =
  | { method: 'Target.attachedToTarget'; params: { sessionId: string; targetInfo: TargetInfo } }
  | { method: 'Target.detachedFromTarget'; params: { sessionId: string } }
  | { method: 'Page.frameNavigated'; params: FrameEvent }
  | { method: 'Page.frameStartedLoading'; params: { frameId: string } }
  | { method: 'Page.frameStoppedLoading'; params: { frameId: string } }
  | {
      method: 'Page.javascriptDialogOpening';
      params: { type: string; message: string; defaultPrompt?: string };
    }
  | { method: 'Page.javascriptDialogClosed'; params: CdpParams }
  | { method: 'Runtime.executionContextCreated'; params: { context: ExecutionContext } }
  | { method: 'Runtime.executionContextDestroyed'; params: { executionContextId: number } }
  | { method: 'Runtime.executionContextsCleared'; params: CdpParams };
type DialogOrContextEvent = Extract<
  DriverEvent,
  { method: `Page.javascriptDialog${string}` | `Runtime.${string}` }
>;
type TargetInfo = { targetId: string; type: string };
type ExecutionContext = {
  id: number;
  origin: string;
  uniqueId?: string;
  auxData?: { frameId?: string; isDefault?: boolean };
};
type DialogAnswer = { accept: boolean; promptText?: string };

const DRIVER_EVENTS: ReadonlySet<string> = new Set<DriverEvent['method']>([
  'Target.attachedToTarget',
  'Target.detachedFromTarget',
  'Page.frameNavigated',
  'Page.frameStartedLoading',
  'Page.frameStoppedLoading',
  'Page.javascriptDialogOpening',
  'Page.javascriptDialogClosed',
  'Runtime.executionContextCreated',
  'Runtime.executionContextDestroyed',
  'Runtime.executionContextsCleared',
]);

const STILL_LOADING = z.object({ result: z.object({ value: z.literal(true) }) });

function contextKey(sessionId: string | undefined, contextId: number): string {
  return `${sessionId ?? 'main'}:${contextId}`;
}

function dialogInfo(params: {
  type: string;
  message: string;
  defaultPrompt?: string;
}): BrowserDialogInfo | null {
  if (!DIALOG_TYPES.has(params.type)) return null;
  // SAFETY: DIALOG_TYPES holds exactly the members of BrowserDialogInfo['type'].
  const type = params.type as BrowserDialogInfo['type'];
  const info: BrowserDialogInfo = { type, message: params.message };
  if (params.defaultPrompt) info.defaultPrompt = params.defaultPrompt;
  return info;
}

function withTimeout<T>(promise: Promise<T>, ms: number, method: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new CdpTimeoutError(method, ms)), ms);
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

const sessions = new WeakMap<WebContents, BrowserCdp>();

/** The only debugger attachment of a page, with its refs, log and last snapshot. Attaches on
 * first use once a document has committed, and re-attaches after a detach. */
export class BrowserCdp implements BrowserCdpContract {
  static for(wc: WebContents): BrowserCdp {
    let cdp = sessions.get(wc);
    if (!cdp) {
      cdp = new BrowserCdp(wireFor(wc));
      sessions.set(wc, cdp);
    }
    return cdp;
  }

  readonly refs = new RefTable();
  readonly log = new PageLog();
  /** Out-of-process iframes: frame (target) id → flat CDP session id. */
  readonly frameSessions = new Map<string, string>();
  lastSnapshot: SnapshotMemo | null = null;
  private generation = 0;
  private mainLoading = false;
  private dialog: BrowserDialogInfo | null = null;
  /** The flat session that reported `dialog` (a cross-site iframe's); undefined for the top page. */
  private dialogSession: string | undefined;
  /** The document that opened `dialog`: its generation and origin then. */
  private dialogDocument: Pick<PageBinding, 'navGen' | 'origin'> | null = null;
  private mainFrameId: string | null = null;
  /** Bumped by every detach: an attach counts only for the epoch it started in. */
  private epoch = 0;
  private attachedEpoch = -1;
  private attaching: { epoch: number; done: Promise<void> } | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<BrowserCdpListener>();
  /** Execution context (per session) → the context, with the origin of the document it runs in. */
  private readonly contexts = new Map<string, ExecutionContext>();

  constructor(private readonly wire: CdpWire) {
    wire.onMessage((method, params, sessionId) => this.handleEvent(method, params, sessionId));
    wire.onDetach(() => this.handleDetach());
  }

  get navGen(): number {
    return this.generation;
  }

  get pendingDialog(): BrowserDialogInfo | null {
    return this.dialog;
  }

  /** The open dialog, only while the page still shows `bound`'s document and that document opened it. */
  dialogOf(bound: Pick<PageBinding, 'navGen' | 'origin'>): BrowserDialogInfo | null {
    const opener = this.dialogDocument;
    const own = opener?.navGen === bound.navGen && opener.origin === bound.origin;
    return own && this.isBound(bound) ? this.dialog : null;
  }

  /** True while the main frame is loading a document. */
  get loading(): boolean {
    return this.mainLoading;
  }

  get url(): string {
    return this.wire.url();
  }

  /** The origin the top document runs as, by the same rule the tools gate on. */
  get topOrigin(): string | null {
    return topDocumentOrigin(this.wire.url(), this.wire.frameOrigin());
  }

  /** Whether the page still shows the document `bound` was checked on; no binding is always bound. */
  isBound(bound: Pick<PageBinding, 'navGen' | 'origin'> | undefined): boolean {
    return !bound || (this.generation === bound.navGen && this.topOrigin === bound.origin);
  }

  /** Throws PageNavigatedError unless the page still shows the document `bound` was checked on. */
  assertBound(bound: Pick<PageBinding, 'navGen' | 'origin'> | undefined): void {
    if (!this.isBound(bound)) throw new PageNavigatedError();
  }

  /** The main frame's current script context, when its document runs as `origin`. Chromium refuses
   * a script sent to it once that document is gone, so the script can never run in another. */
  contextFor(origin: string | null): string {
    for (const [key, context] of this.contexts) {
      const { frameId, isDefault } = context.auxData ?? {};
      if (!key.startsWith('main:') || !isDefault || frameId !== this.mainFrameId) continue;
      if (context.uniqueId && toOrigin(context.origin) === origin) return context.uniqueId;
    }
    throw new PageNavigatedError();
  }

  /** The script context of the document `bound` was checked on. */
  boundContext(bound: Pick<PageBinding, 'navGen' | 'origin'>): string {
    this.assertBound(bound);
    return this.contextFor(bound.origin);
  }

  /** Runtime.evaluate in one document's context; refused as navigated once that document is gone. */
  evaluateIn<T>(uniqueContextId: string, params: CdpParams, timeoutMs?: number): Promise<T> {
    return this.send<T>(
      'Runtime.evaluate',
      { ...params, uniqueContextId },
      undefined,
      timeoutMs,
    ).catch((error: Error) => {
      const gone = error instanceof CdpProtocolError && CONTEXT_GONE.test(error.message);
      throw gone ? new PageNavigatedError() : error;
    });
  }

  async send<T>(
    method: string,
    params: CdpParams = {},
    sessionId?: string,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  ): Promise<T> {
    // Checked once attached: the attach itself can report a dialog the page has open.
    await this.ready();
    if (this.dialog && method !== 'Page.handleJavaScriptDialog') {
      throw new DialogOpenError(this.dialog);
    }
    return this.sendUnchecked(method, params, sessionId, timeoutMs);
  }

  /** `send` without the open-dialog refusal; for releasing input that a dialog interrupted. */
  async sendUnchecked<T>(
    method: string,
    params: CdpParams = {},
    sessionId?: string,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  ): Promise<T> {
    await this.ready();
    const reply = this.wire.sendCommand(method, params, sessionId).catch((error: Error) => {
      throw new CdpProtocolError(error.message);
    });
    // SAFETY: CDP replies follow the protocol schema of `method`; callers name that shape as T.
    return (await withTimeout(reply, timeoutMs, method)) as T;
  }

  on(fn: BrowserCdpListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Attaches if needed; the page log only records from here on. Resolves only once an attach
   * finished in the current epoch, so a detach at any point leads to a new attach. */
  async ready(): Promise<void> {
    while (this.attachedEpoch !== this.epoch) {
      if (this.wire.isDestroyed()) throw new Error(PAGE_CLOSED);
      await this.attachInEpoch();
    }
  }

  /** One attach per epoch, each started after the previous one settled; a failed one is retried. */
  private attachInEpoch(): Promise<void> {
    const { epoch } = this;
    if (this.attaching?.epoch !== epoch) {
      const previous = this.attaching?.done.catch(() => undefined);
      const done = Promise.resolve(previous).then(() => this.attach(epoch));
      this.attaching = { epoch, done };
      done.catch(() => {
        if (this.attaching?.done === done) this.attaching = null;
      });
    }
    return this.attaching.done;
  }

  /** Runs `fn` after every earlier exclusive call on this page has finished. */
  exclusive<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const run = this.tail.then(() => {
      signal?.throwIfAborted();
      return fn();
    });
    this.tail = run.catch(() => undefined);
    return run;
  }

  async handleDialog(accept: boolean, promptText?: string): Promise<void> {
    const answer: DialogAnswer = { accept };
    if (promptText !== undefined) answer.promptText = promptText;
    const answered = this.dialog;
    await this.send('Page.handleJavaScriptDialog', answer, this.dialogSession);
    // A dialog the page opened right after this one stays pending.
    if (this.dialog === answered) this.dialog = null;
  }

  private async attach(epoch: number): Promise<void> {
    await this.wire.waitForCommit(DEFAULT_TIMEOUT_MS);
    // Closing a page detaches its debugger in a loop that runs until nothing re-attaches in that
    // same task, so attach in a later task, and only to a page that is still open.
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (this.wire.isDestroyed()) throw new Error(PAGE_CLOSED);
    if (!this.wire.isAttached()) this.wire.attach();
    const send = (method: string, params: CdpParams = {}) =>
      withTimeout(this.wire.sendCommand(method, params), ATTACH_TIMEOUT_MS, method);
    await Promise.all([
      send('Target.setAutoAttach', {
        autoAttach: true,
        waitForDebuggerOnStart: false,
        flatten: true,
      }),
      send('Page.enable'),
      send('Runtime.enable'),
      // No response bodies are read, so none are buffered.
      send('Network.enable', { maxResourceBufferSize: 0 }),
      send('Log.enable'),
    ]);
    // SAFETY: Page.getFrameTree replies with the protocol's FrameTree.
    const tree = (await send('Page.getFrameTree')) as { frameTree: { frame: { id: string } } };
    // Attaching mid-load misses that load's frameStartedLoading. readyState turns "complete"
    // before frameStoppedLoading is sent on this same channel, so a load still running is seen.
    const reply = await send('Runtime.evaluate', {
      expression: 'document.readyState !== "complete"',
      returnByValue: true,
    }).catch(() => null);
    // A detach meanwhile started a new epoch; that epoch's own attach records the page.
    if (epoch !== this.epoch) return;
    this.mainFrameId = tree.frameTree.frame.id;
    this.mainLoading ||= STILL_LOADING.safeParse(reply).success;
    this.attachedEpoch = epoch;
  }

  private enableChild(sessionId: string): void {
    for (const [method, params] of [
      ['Runtime.enable', {}],
      ['Network.enable', { maxResourceBufferSize: 0 }],
      ['Log.enable', {}],
      ['Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }],
    ] as const) {
      this.wire.sendCommand(method, params, sessionId).catch(() => undefined);
    }
  }

  private newDocument(): void {
    this.generation += 1;
    this.refs.clear();
    this.lastSnapshot = null;
  }

  private handleDetach(): void {
    this.epoch += 1;
    this.mainLoading = false;
    this.dialog = null;
    this.frameSessions.clear();
    this.contexts.clear();
    this.newDocument();
    if (!this.wire.isDestroyed()) this.ready().catch(() => undefined);
  }

  /** Console and requests of the top page's origin or a local page, never other sites' frames.
   * Unattributed events count on the main session, except log entries, which must name a url. */
  private isSharedEvent(method: string, params: CdpParams, sessionId?: string): boolean {
    if (REQUEST_FOLLOW_UPS.has(method)) return true;
    const contextOrigin = (id: number) => this.contexts.get(contextKey(sessionId, id))?.origin;
    const origin = logEventOrigin(params, contextOrigin);
    if (!origin) return !sessionId && method !== 'Log.entryAdded';
    return isSharedFrameOrigin(origin, this.topOrigin);
  }

  private handleEvent(method: string, params: CdpParams, sessionId?: string): void {
    if (PAGE_LOG_EVENTS.has(method)) {
      // SAFETY: PAGE_LOG_EVENTS lists exactly the methods of PageLogEvent, whose params are CDP's.
      const event = { method, params } as PageLogEvent;
      if (this.isSharedEvent(method, params, sessionId)) this.log.ingest(event, sessionId);
    } else if (DRIVER_EVENTS.has(method)) {
      // SAFETY: DRIVER_EVENTS lists exactly the methods of DriverEvent, whose params are CDP's.
      this.handleDriverEvent({ method, params } as DriverEvent, sessionId);
    }
    for (const listener of this.listeners) listener(method, params, sessionId);
  }

  private handleDriverEvent(event: DriverEvent, sessionId?: string): void {
    switch (event.method) {
      case 'Target.attachedToTarget':
        return this.onTargetAttached(event.params);
      case 'Target.detachedFromTarget':
        return this.onTargetDetached(event.params.sessionId);
      case 'Page.frameNavigated':
        return this.onFrameNavigated(event.params.frame, sessionId);
      case 'Page.frameStartedLoading':
        return this.onLoading(event.params.frameId, sessionId, true);
      case 'Page.frameStoppedLoading':
        return this.onLoading(event.params.frameId, sessionId, false);
      default:
        return this.onDialogOrContext(event, sessionId);
    }
  }

  private onDialogOrContext(event: DialogOrContextEvent, sessionId?: string): void {
    switch (event.method) {
      case 'Page.javascriptDialogOpening':
        return this.onDialogOpening(event.params, sessionId);
      case 'Page.javascriptDialogClosed':
        if (sessionId === this.dialogSession) this.dialog = null;
        return;
      case 'Runtime.executionContextCreated': {
        const { context } = event.params;
        this.contexts.set(contextKey(sessionId, context.id), context);
        return;
      }
      case 'Runtime.executionContextDestroyed':
        this.contexts.delete(contextKey(sessionId, event.params.executionContextId));
        return;
      case 'Runtime.executionContextsCleared':
        return this.forgetContexts(sessionId ?? 'main');
    }
  }

  private onDialogOpening(params: Parameters<typeof dialogInfo>[0], sessionId?: string): void {
    const info = dialogInfo(params);
    if (!info) return;
    this.dialog = info;
    this.dialogSession = sessionId;
    this.dialogDocument = { navGen: this.generation, origin: this.topOrigin };
  }

  private forgetContexts(session: string): void {
    for (const key of this.contexts.keys()) {
      if (key.startsWith(`${session}:`)) this.contexts.delete(key);
    }
  }

  private onTargetAttached({
    sessionId,
    targetInfo,
  }: {
    sessionId: string;
    targetInfo: TargetInfo;
  }): void {
    if (targetInfo.type !== 'iframe') return;
    this.frameSessions.set(targetInfo.targetId, sessionId);
    this.enableChild(sessionId);
  }

  private onTargetDetached(sessionId: string): void {
    for (const [frameId, sid] of this.frameSessions) {
      if (sid === sessionId) this.frameSessions.delete(frameId);
    }
    this.refs.dropSession(sessionId);
    this.forgetContexts(sessionId);
    // An iframe that goes away takes its dialog with it; nothing is left to answer.
    if (this.dialog && this.dialogSession === sessionId) this.dialog = null;
  }

  private onFrameNavigated(frame: FrameEvent['frame'], sessionId?: string): void {
    if (sessionId || frame.parentId) return;
    this.mainFrameId = frame.id;
    this.newDocument();
  }

  private onLoading(frameId: string, sessionId: string | undefined, loading: boolean): void {
    if (!sessionId && frameId === this.mainFrameId) this.mainLoading = loading;
  }
}
