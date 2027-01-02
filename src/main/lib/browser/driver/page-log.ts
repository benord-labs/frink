import { z } from 'zod';
import { documentOrigin, toOrigin } from '../../../../shared/lib/browser/origin';
import type { PageIssues } from '../../../../shared/types/chat-artifacts';
import { scrub } from '../logins/scrub';
import type { CdpParams, CdpValue } from '../types';

type PageLogKind = 'error' | 'warn' | 'request-failed';

type PageLogRequest = { method: string; url: string; status?: number; error?: string };

export type PageLogEntry = {
  seq: number;
  kind: PageLogKind;
  /** At most 300 characters. */
  text: string;
  /** `url:line` of the console call, when the page reported one. */
  source?: string;
  request?: PageLogRequest;
};

/** A drained entry; `repeat` counts identical entries that arrived back to back. */
export type PageLogItem = PageLogEntry & { repeat: number };

export type PageLogDrain = { entries: PageLogItem[]; omitted: number; cursor: number };

type RemoteValue = { type?: string; value?: CdpValue; description?: string };
type CallFrame = { url: string; lineNumber: number };

/** The CDP events the log reads; cdp-session forwards exactly these. */
export type PageLogEvent =
  | {
      method: 'Runtime.consoleAPICalled';
      params: { type: string; args: RemoteValue[]; stackTrace?: { callFrames: CallFrame[] } };
    }
  | {
      method: 'Runtime.exceptionThrown';
      params: { exceptionDetails: { text: string; url?: string; exception?: RemoteValue } };
    }
  | {
      method: 'Log.entryAdded';
      params: { entry: { level: string; source: string; text: string; url?: string } };
    }
  | {
      method: 'Network.requestWillBeSent';
      params: { requestId: string; request: { method: string; url: string } };
    }
  | {
      method: 'Network.responseReceived';
      params: { requestId: string; response: { status: number; url: string } };
    }
  | {
      method: 'Network.loadingFailed';
      params: { requestId: string; errorText: string; canceled?: boolean; blockedReason?: string };
    }
  | { method: 'Network.loadingFinished'; params: { requestId: string } };

export const PAGE_LOG_EVENTS: ReadonlySet<string> = new Set<PageLogEvent['method']>([
  'Runtime.consoleAPICalled',
  'Runtime.exceptionThrown',
  'Log.entryAdded',
  'Network.requestWillBeSent',
  'Network.responseReceived',
  'Network.loadingFailed',
  'Network.loadingFinished',
]);

// The log keeps only requests it saw start, so a request's later events need no source.
export const REQUEST_FOLLOW_UPS: ReadonlySet<string> = new Set([
  'Network.responseReceived',
  'Network.loadingFailed',
  'Network.loadingFinished',
]);

/** Where a log event says it came from: a script's context, a request's document, or the url a
 * log entry names. */
const EVENT_SOURCE = z.object({
  executionContextId: z.number().optional(),
  exceptionDetails: z.object({ executionContextId: z.number().optional() }).optional(),
  documentURL: z.string().optional(),
  entry: z.object({ url: z.string().optional() }).optional(),
});

/** The origin a log event came from, by its script context (`contextOrigin`) or its url. */
export function logEventOrigin(
  params: CdpParams,
  contextOrigin: (contextId: number) => string | undefined,
): string | null | undefined {
  const source = EVENT_SOURCE.safeParse(params);
  const data = source.success ? source.data : {};
  const contextId = data.executionContextId ?? data.exceptionDetails?.executionContextId;
  if (contextId !== undefined) return toOrigin(contextOrigin(contextId) ?? '');
  const url = data.documentURL ?? data.entry?.url;
  return url && documentOrigin(url);
}

const REMOTE_STRING = z.string();
const CAPACITY = 200;
const TEXT_MAX = 300;
const OPEN_REQUESTS_MAX = 500;
const ISSUES_MAX = 20;

/** Query strings and fragments can carry one-time codes and signatures; they stay out of the log. */
function withoutQuery(url: string): string {
  const cut = url.search(/[?#]/);
  return cut < 0 ? url : url.slice(0, cut);
}

function clip(text: string): string {
  return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text;
}

function remoteText(arg: RemoteValue): string {
  const text = REMOTE_STRING.safeParse(arg.value);
  if (text.success) return text.data;
  if (arg.value !== undefined) return JSON.stringify(arg.value) ?? String(arg.value);
  return arg.description ?? arg.type ?? '';
}

// Electron prints this into every page of an unpackaged app; it is not the page's own warning.
const ELECTRON_WARNING = 'Electron Security Warning';

/** Console arguments as text, with `%c` styling and its CSS arguments dropped. */
function consoleText(args: RemoteValue[]): string {
  const [first, ...rest] = args;
  if (!first) return '';
  const format = remoteText(first);
  const styles = format.split('%c').length - 1;
  const text = [format.replaceAll('%c', ''), ...rest.slice(styles).map(remoteText)].join(' ');
  return text.trim();
}

function requestKey(sessionId: string | undefined, requestId: string): string {
  return `${sessionId ?? 'main'}:${requestId}`;
}

function consoleSource(frames: CallFrame[] | undefined): string | undefined {
  const top = frames?.[0];
  return top?.url ? `${top.url}:${top.lineNumber + 1}` : undefined;
}

type NewEntry = Omit<PageLogEntry, 'seq'>;
type EventParams<M extends PageLogEvent['method']> = Extract<PageLogEvent, { method: M }>['params'];

function consoleEntry(params: EventParams<'Runtime.consoleAPICalled'>): NewEntry | null {
  const kind =
    params.type === 'warning' ? 'warn' : ['error', 'assert'].includes(params.type) ? 'error' : null;
  const text = consoleText(params.args);
  if (!kind || text.startsWith(ELECTRON_WARNING)) return null;
  return { kind, text, source: consoleSource(params.stackTrace?.callFrames) };
}

function exceptionEntry(params: EventParams<'Runtime.exceptionThrown'>): NewEntry {
  const details = params.exceptionDetails;
  return { kind: 'error', text: details.exception?.description ?? details.text };
}

/** Network errors arrive again as Network events, with the method and status. */
function logEntry(params: EventParams<'Log.entryAdded'>): NewEntry | null {
  const { entry } = params;
  if (entry.level !== 'error' || entry.source === 'network') return null;
  return { kind: 'error', text: entry.text, source: entry.url };
}

/**
 * The last 200 console errors and warnings, uncaught exceptions and failed requests of one page.
 * Each reader keeps its own cursor (`seq` of the last entry it saw) and drains from it.
 */
export class PageLog {
  private entries: PageLogEntry[] = [];
  private seq = 0;
  private readonly requests = new Map<string, { method: string; url: string }>();
  private readonly listeners = new Set<() => void>();

  /** The seq of the newest entry; pass it to `drainSince` later to read only what came after. */
  get cursor(): number {
    return this.seq;
  }

  /** The session keys requests; which frames' events reach the log is the CDP session's call. */
  ingest(event: PageLogEvent, sessionId?: string): void {
    switch (event.method) {
      case 'Runtime.consoleAPICalled':
        return this.pushIf(consoleEntry(event.params));
      case 'Runtime.exceptionThrown':
        return this.pushIf(exceptionEntry(event.params));
      case 'Log.entryAdded':
        return this.pushIf(logEntry(event.params));
      case 'Network.requestWillBeSent':
        return this.track(requestKey(sessionId, event.params.requestId), event.params.request);
      case 'Network.responseReceived':
        return this.pushIf(
          this.responseEntry(requestKey(sessionId, event.params.requestId), event.params),
        );
      case 'Network.loadingFailed':
        return this.pushIf(
          this.failureEntry(requestKey(sessionId, event.params.requestId), event.params),
        );
      case 'Network.loadingFinished':
        this.requests.delete(requestKey(sessionId, event.params.requestId));
    }
  }

  private track(key: string, request: { method: string; url: string }): void {
    if (this.requests.size >= OPEN_REQUESTS_MAX) {
      const oldest = this.requests.keys().next().value;
      if (oldest !== undefined) this.requests.delete(oldest);
    }
    this.requests.set(key, { method: request.method, url: withoutQuery(request.url) });
  }

  private responseEntry(
    key: string,
    params: EventParams<'Network.responseReceived'>,
  ): NewEntry | null {
    const { status } = params.response;
    const request = this.requests.get(key);
    // A request the log never saw start belongs to a frame it does not cover.
    if (status < 400 || !request) return null;
    const url = withoutQuery(params.response.url);
    const { method } = request;
    return {
      kind: 'request-failed',
      text: `${status} ${method} ${url}`,
      request: { method, url, status },
    };
  }

  private failureEntry(key: string, params: EventParams<'Network.loadingFailed'>): NewEntry | null {
    const request = this.requests.get(key);
    this.requests.delete(key);
    if (params.canceled || !request) return null;
    const error = params.blockedReason
      ? `${params.errorText} (${params.blockedReason})`
      : params.errorText;
    return {
      kind: 'request-failed',
      text: `${error} ${request.method} ${request.url}`,
      request: { ...request, error },
    };
  }

  private pushIf(entry: NewEntry | null): void {
    if (entry) this.push(entry);
  }

  push(entry: NewEntry): void {
    this.seq += 1;
    this.entries.push({ ...entry, text: clip(scrub(entry.text)), seq: this.seq });
    if (this.entries.length > CAPACITY) this.entries.shift();
    for (const listener of this.listeners) listener();
  }

  /** Drops what was logged while no agent may see the page. */
  forget(): void {
    this.entries = [];
  }

  /** Entries newer than `cursor`, newest `max` kept; repeats collapse into one item. */
  drainSince(cursor: number, max = 40): PageLogDrain {
    const oldestSeq = this.entries[0]?.seq ?? this.seq + 1;
    let omitted = Math.max(0, oldestSeq - cursor - 1);
    const items: PageLogItem[] = [];
    for (const entry of this.entries) {
      if (entry.seq <= cursor) continue;
      const last = items.at(-1);
      if (last && last.kind === entry.kind && last.text === entry.text) {
        last.repeat += 1;
        last.seq = entry.seq;
      } else {
        items.push({ ...entry, repeat: 1 });
      }
    }
    if (items.length > max) omitted += items.splice(0, items.length - max).length;
    return { entries: items, omitted, cursor: this.seq };
  }

  /** Called after every new entry, e.g. to refresh an error badge. */
  onAppend(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

type ConsoleIssue = PageIssues['console'][number];

function consoleIssue(item: PageLogEntry): ConsoleIssue {
  const issue: ConsoleIssue = {
    level: item.kind === 'warn' ? 'warning' : 'error',
    text: item.text,
  };
  if (item.source) issue.source = item.source;
  return issue;
}

/** The chat-card shape of log items: newest 20 console lines and 20 failed requests. */
export function toPageIssues(items: readonly PageLogEntry[]): PageIssues {
  const console: PageIssues['console'] = [];
  const network: PageIssues['network'] = [];
  for (const item of items) {
    if (item.request) network.push(item.request);
    else console.push(consoleIssue(item));
  }
  return { console: console.slice(-ISSUES_MAX), network: network.slice(-ISSUES_MAX) };
}
