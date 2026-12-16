import type { PageIssues } from '../../../../shared/types/chat-artifacts';
import { toPageIssues } from '../driver';
import type { PageLog, PageLogItem } from '../driver/page-log';
import type { BrowserDownload } from '../safety';

/** The part of a page's log Live Watch reads; each reader keeps its own cursor. */
export type WatchedLog = Pick<PageLog, 'cursor' | 'drainSince' | 'onAppend'>;

const SUFFIX_LINES = 5;
const SUFFIX_CHARS = 600;
const RING_READ = 200;
/** Per page, so a busy page never pushes out another page's unread downloads. */
const DOWNLOADS_KEPT = 10;
/** Pages with unread downloads; past this the page noted longest ago is forgotten. */
const PAGES_KEPT = 64;

// Dev tooling noise every framework produces; it is never the bug the agent is looking for.
const IGNORED: readonly RegExp[] = [
  /\/favicon\.ico(?:[?#\s]|$)/i,
  /\/@vite\//,
  /webpack-hmr/,
  /__nextjs_original-stack-frame/,
];

const agentCursors = new WeakMap<WatchedLog, number>();
const badgeCursors = new WeakMap<WatchedLog, number>();
const watchedBadges = new WeakSet<WatchedLog>();
/** Unread downloads by chat and page. */
const downloads = new Map<string, BrowserDownload[]>();

function isProblem(item: PageLogItem): boolean {
  return item.kind !== 'warn' && !IGNORED.some((pattern) => pattern.test(item.text));
}

function unreadSince(log: WatchedLog, cursor: number): PageLogItem[] {
  return log.drainSince(cursor, RING_READ).entries.filter(isProblem);
}

/** Collapses entries with the same kind and text, keeping the total count of each. */
function dedupe(items: readonly PageLogItem[]): Array<{ item: PageLogItem; count: number }> {
  const byKey = new Map<string, { item: PageLogItem; count: number }>();
  for (const item of items) {
    const key = `${item.kind}\u0000${item.text}`;
    const seen = byKey.get(key);
    if (seen) seen.count += item.repeat;
    else byKey.set(key, { item, count: item.repeat });
  }
  return [...byKey.values()];
}

function problemLines(items: readonly PageLogItem[]): string[] {
  const grouped = dedupe(items);
  const lines: string[] = [];
  let used = 0;
  for (const { item, count } of grouped) {
    const line = `- ${item.kind === 'error' ? 'error' : 'failed request'}: ${item.text}${count > 1 ? ` (x${count})` : ''}`;
    if (lines.length === SUFFIX_LINES || used + line.length > SUFFIX_CHARS) break;
    lines.push(line);
    used += line.length;
  }
  const more = grouped.length - lines.length;
  if (more > 0) lines.push(`- … ${more} more; call browser_console for the full list`);
  return lines;
}

type AgentProblems = { lines: string[]; entries: PageLogItem[] };

/** New errors and failed requests since the agent's last look, deduped and capped; marks them seen.
 * `entries` are the raw items, for a screenshot card's issues footer. */
export function takeAgentProblems(log: WatchedLog): AgentProblems {
  const entries = unreadSince(log, agentCursors.get(log) ?? 0);
  agentCursors.set(log, log.cursor);
  return { lines: entries.length ? problemLines(entries) : [], entries };
}

/** The agent saw everything up to now some other way, e.g. in an action result. */
export function markAgentSeen(log: WatchedLog): void {
  agentCursors.set(log, log.cursor);
}

/** Keeps the panel's error badge at the number of problems the user has not opened yet. */
export function watchErrorBadge(log: WatchedLog, onCount: (count: number) => void): void {
  if (watchedBadges.has(log)) return;
  watchedBadges.add(log);
  log.onAppend(() => onCount(unreadSince(log, badgeCursors.get(log) ?? 0).length));
}

/** The problems behind the badge, newest last; reading them clears the badge. */
export function readBadgeProblems(log: WatchedLog): PageIssues {
  const issues = toPageIssues(unreadSince(log, badgeCursors.get(log) ?? 0));
  badgeCursors.set(log, log.cursor);
  return issues;
}

function downloadKey(chatId: string, webContentsId: number): string {
  return `${chatId}\u0000${webContentsId}`;
}

/** Remembers a finished download so its page's next browser result can mention it. */
export function noteDownload(chatId: string, download: BrowserDownload): void {
  const key = downloadKey(chatId, download.webContentsId);
  const list = [...(downloads.get(key) ?? []), download].slice(-DOWNLOADS_KEPT);
  downloads.delete(key);
  downloads.set(key, list);
  if (downloads.size > PAGES_KEPT) downloads.delete(downloads.keys().next().value ?? key);
}

/** Downloads `webContentsId`'s page started since the last result for it, as plain lines; clears
 * them. Other pages' downloads, such as the user's own tabs, stay out of the agent's results. */
export function takeDownloadLines(chatId: string, webContentsId: number): string[] {
  const key = downloadKey(chatId, webContentsId);
  const mine = downloads.get(key) ?? [];
  downloads.delete(key);
  return mine.map((d) =>
    d.state === 'completed'
      ? `- downloaded ${JSON.stringify(d.filename)} to ${d.path}`
      : `- download of ${JSON.stringify(d.filename)} ${d.state}`,
  );
}
