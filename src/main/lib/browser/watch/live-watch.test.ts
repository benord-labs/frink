import { describe, expect, it } from 'vitest';
import { PageLog } from '../driver/page-log';
import type { BrowserDownload } from '../safety';
import {
  markAgentSeen,
  noteDownload,
  readBadgeProblems,
  takeAgentProblems,
  takeDownloadLines,
  watchErrorBadge,
} from './live-watch';

function logWith(...texts: string[]): PageLog {
  const log = new PageLog();
  for (const text of texts) log.push({ kind: 'error', text });
  return log;
}

describe('Live Watch for the agent', () => {
  it('reports each new problem once, merging repeats and skipping dev-tool noise', () => {
    const log = logWith('TypeError: a', 'ReferenceError: b', 'TypeError: a');
    log.push({ kind: 'request-failed', text: '500 POST http://localhost:3000/api/save' });
    log.push({ kind: 'request-failed', text: '404 GET http://localhost:3000/favicon.ico' });
    log.push({ kind: 'warn', text: 'deprecated prop' });
    log.push({ kind: 'error', text: '[vite] failed: http://localhost:3000/@vite/client' });

    expect(takeAgentProblems(log).lines).toEqual([
      '- error: TypeError: a (x2)',
      '- error: ReferenceError: b',
      '- failed request: 500 POST http://localhost:3000/api/save',
    ]);
    expect(takeAgentProblems(log).lines).toEqual([]);
  });

  it('keeps at most five lines and points to browser_console for the rest', () => {
    const log = logWith(...Array.from({ length: 8 }, (_, i) => `Error number ${i}`));
    const { lines } = takeAgentProblems(log);
    expect(lines).toHaveLength(6);
    expect(lines.at(-1)).toBe('- … 3 more; call browser_console for the full list');
  });

  it('does not repeat what an action result already listed', () => {
    const log = logWith('TypeError: during the click');
    markAgentSeen(log);
    expect(takeAgentProblems(log).lines).toEqual([]);
  });
});

describe('the panel error badge', () => {
  it('counts unread problems apart from the agent, and clears when read', () => {
    const log = new PageLog();
    const counts: number[] = [];
    watchErrorBadge(log, (count) => counts.push(count));
    log.push({ kind: 'error', text: 'one' });
    takeAgentProblems(log);
    const request = { method: 'GET', url: '/x', status: 500 };
    log.push({ kind: 'request-failed', text: '500 GET /x', request });
    expect(counts).toEqual([1, 2]);
    expect(readBadgeProblems(log)).toEqual({
      console: [{ level: 'error', text: 'one' }],
      network: [request],
    });
    log.push({ kind: 'error', text: 'three' });
    expect(counts.at(-1)).toBe(1);
  });
});

describe('downloads', () => {
  it('are mentioned once, only in results for the page that started them', () => {
    const done = {
      webContentsId: 1,
      url: 'https://a.b/r.pdf',
      filename: 'r.pdf',
      path: '/d/r.pdf',
    };
    noteDownload('c1', { ...done, state: 'completed' });
    noteDownload('c1', { ...done, state: 'cancelled' });
    noteDownload('c1', {
      ...done,
      webContentsId: 2,
      filename: 'statement.pdf',
      state: 'completed',
    });
    expect(takeDownloadLines('c2', 1)).toEqual([]);
    expect(takeDownloadLines('c1', 1)).toEqual([
      '- downloaded "r.pdf" to /d/r.pdf',
      '- download of "r.pdf" cancelled',
    ]);
    expect(takeDownloadLines('c1', 1)).toEqual([]);
    expect(takeDownloadLines('c1', 2)).toHaveLength(1);
  });

  it("keep a page's download however many the user's own page has since", () => {
    const base: Pick<BrowserDownload, 'url' | 'path' | 'state'> = {
      url: 'https://a.b/x',
      path: '/d/x',
      state: 'completed',
    };
    noteDownload('c3', { ...base, webContentsId: 7, filename: 'agent.csv' });
    for (let i = 0; i < 12; i += 1) {
      noteDownload('c3', { ...base, webContentsId: 8, filename: `user-${i}.pdf` });
    }
    expect(takeDownloadLines('c3', 7)).toEqual(['- downloaded "agent.csv" to /d/x']);
    expect(takeDownloadLines('c3', 8)).toHaveLength(10);
  });
});
