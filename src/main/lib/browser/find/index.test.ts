import { EventEmitter } from 'node:events';
import type { FindInPageOptions, Result, WebContents } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stub } from '../test-stub';
import type { BrowserCdp, BrowserPage, BrowserTier } from '../types';
import { findOnPage, stopFinding } from './index';

type Listener = Parameters<EventEmitter['on']>[1];

class FakeContents extends EventEmitter {
  readonly searches: Array<[string, FindInPageOptions | undefined]> = [];
  readonly stopFindInPage = vi.fn();
  readonly focus = vi.fn();

  readonly webContents: WebContents = stub<WebContents>({
    on: (event: string, listener: Listener) => {
      this.on(event, listener);
      return this.webContents;
    },
    off: (event: string, listener: Listener) => {
      this.off(event, listener);
      return this.webContents;
    },
    findInPage: (text, options) => this.searches.push([text, options]),
    stopFindInPage: this.stopFindInPage,
    focus: this.focus,
  });

  found(result: Partial<Result>): void {
    this.emit('found-in-page', {}, { finalUpdate: true, ...result });
  }
}

function fakePage(tier: BrowserTier = 'visible') {
  const contents = new FakeContents();
  const cdp = { navGen: 1 };
  const page = stub<BrowserPage>({
    tier,
    wake: async () => undefined,
    cdp: stub<BrowserCdp>(cdp),
    get webContents() {
      if (tier === 'discarded') throw new Error('asleep');
      return contents.webContents;
    },
  });
  /** Searches, then answers as the page would. */
  const search = async (text: string, forward = true) => {
    const answer = findOnPage(page, text, forward);
    await Promise.resolve();
    contents.found({
      requestId: contents.searches.length,
      activeMatchOrdinal: 2,
      matches: 5,
    });
    return answer;
  };
  return { page, contents, cdp, search };
}

describe('findOnPage', () => {
  afterEach(() => void vi.useRealTimers());

  it('begins a search for new words or a new document, and goes on from the match otherwise', async () => {
    const { contents, cdp, search } = fakePage();
    expect(await search('price')).toEqual({ current: 2, total: 5 });
    await search('price');
    await search('price', false);
    await search('prices');
    cdp.navGen = 2;
    await search('prices');
    expect(contents.searches).toEqual([
      ['price', { forward: true, findNext: true }],
      ['price', { forward: true, findNext: false }],
      ['price', { forward: false, findNext: false }],
      ['prices', { forward: true, findNext: true }],
      ['prices', { forward: true, findNext: true }],
    ]);
  });

  it('waits for the full count, and gives up once a later search has answered', async () => {
    vi.useFakeTimers();
    const { contents, page } = fakePage();
    const early = findOnPage(page, 'a', true);
    const late = findOnPage(page, 'ab', true);
    await Promise.resolve();
    contents.found({ requestId: 2, activeMatchOrdinal: 1, matches: 1, finalUpdate: false });
    contents.found({ requestId: 2, activeMatchOrdinal: 1, matches: 4 });
    expect(await early).toBeNull();
    expect(await late).toEqual({ current: 1, total: 4 });
    expect(contents.listenerCount('found-in-page')).toBe(0);
  });

  it('stops waiting for a page that never answers', async () => {
    vi.useFakeTimers();
    const { contents, page } = fakePage();
    const answer = findOnPage(page, 'price', true);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(contents.listenerCount('found-in-page')).toBe(0);
    expect(await answer).toBeNull();
  });
});

describe('stopFinding', () => {
  it('clears the highlights of a search, and leaves a page without one alone', async () => {
    const { contents, page, search } = fakePage();
    stopFinding(page, false);
    expect(contents.stopFindInPage).not.toHaveBeenCalled();
    await search('price');
    stopFinding(page, true);
    expect(contents.stopFindInPage).toHaveBeenCalledExactlyOnceWith('clearSelection');
    expect(contents.focus).toHaveBeenCalledOnce();
  });

  it('calls off a search whose page is still waking, and not the one after it', async () => {
    const { contents, page, search } = fakePage();
    const waking = findOnPage(page, 'price', true);
    stopFinding(page, true);
    expect(await waking).toBeNull();
    expect(contents.searches).toEqual([]);
    expect(await search('price')).toEqual({ current: 2, total: 5 });
  });

  it('does not wake a sleeping page', () => {
    expect(() => stopFinding(fakePage('discarded').page, true)).not.toThrow();
  });
});
