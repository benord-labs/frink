import { describe, expect, it } from 'vitest';
import { PageLog, toPageIssues } from './page-log';

function consoleError(log: PageLog, text: string): void {
  log.ingest({
    method: 'Runtime.consoleAPICalled',
    params: { type: 'error', args: [{ value: text }] },
  });
}

describe('PageLog', () => {
  it('keeps one entry per real problem: network duplicates and Electron noise are skipped, repeats collapse', () => {
    const log = new PageLog();
    log.ingest({
      method: 'Network.requestWillBeSent',
      params: { requestId: 'r1', request: { method: 'POST', url: 'http://localhost/api' } },
    });
    log.ingest({
      method: 'Network.responseReceived',
      params: { requestId: 'r1', response: { status: 500, url: 'http://localhost/api' } },
    });
    log.ingest({
      method: 'Log.entryAdded',
      params: {
        entry: { level: 'error', source: 'network', text: 'Failed to load resource: 500' },
      },
    });
    log.ingest({
      method: 'Runtime.consoleAPICalled',
      params: {
        type: 'warning',
        args: [
          { value: '%cElectron Security Warning (Insecure CSP)' },
          { value: 'font-weight: bold;' },
        ],
      },
    });
    log.ingest({
      method: 'Runtime.consoleAPICalled',
      params: {
        type: 'warning',
        args: [{ value: '%cDeprecated' }, { value: 'color: red' }, { value: 3 }],
      },
    });
    for (let i = 0; i < 3; i += 1) consoleError(log, 'boom');

    const { entries, omitted } = log.drainSince(0);
    expect(omitted).toBe(0);
    expect(entries.map((e) => [e.kind, e.text, e.repeat])).toEqual([
      ['request-failed', '500 POST http://localhost/api', 1],
      ['warn', 'Deprecated 3', 1],
      ['error', 'boom', 3],
    ]);
    expect(toPageIssues(entries)).toEqual({
      console: [
        { level: 'warning', text: 'Deprecated 3' },
        { level: 'error', text: 'boom' },
      ],
      network: [{ method: 'POST', url: 'http://localhost/api', status: 500 }],
    });
  });

  it('drains per reader cursor and counts what the 200-entry ring or the limit left out', () => {
    const log = new PageLog();
    for (let i = 0; i < 240; i += 1) consoleError(log, `e${i}`);
    const agentCursor = log.cursor;
    for (let i = 240; i < 250; i += 1) consoleError(log, `e${i}`);

    const fromStart = log.drainSince(0);
    expect(fromStart.entries).toHaveLength(40);
    expect(fromStart.entries[0].text).toBe('e210');
    // 50 fell out of the ring, 160 more were beyond the 40-entry limit.
    expect(fromStart.omitted).toBe(210);
    expect(fromStart.cursor).toBe(250);

    const agent = log.drainSince(agentCursor);
    expect(agent.entries.map((e) => e.text)).toEqual(
      Array.from({ length: 10 }, (_, i) => `e${240 + i}`),
    );
    expect(agent.omitted).toBe(0);
    expect(log.drainSince(agent.cursor).entries).toEqual([]);
  });

  it('reports a failed request without its query, but not one the page cancelled', () => {
    const log = new PageLog();
    for (const id of ['a', 'b']) {
      log.ingest({
        method: 'Network.requestWillBeSent',
        params: { requestId: id, request: { method: 'GET', url: `http://x/${id}?code=s3cret#t` } },
      });
    }
    log.ingest({
      method: 'Network.loadingFailed',
      params: { requestId: 'a', errorText: 'net::ERR_FAILED' },
    });
    log.ingest({
      method: 'Network.loadingFailed',
      params: { requestId: 'b', errorText: 'net::ERR_ABORTED', canceled: true },
    });
    expect(log.drainSince(0).entries.map((e) => e.request)).toEqual([
      { method: 'GET', url: 'http://x/a', error: 'net::ERR_FAILED' },
    ]);
  });
});
