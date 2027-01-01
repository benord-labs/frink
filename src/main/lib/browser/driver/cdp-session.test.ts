import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { BrowserCdp, CdpTimeoutError, DialogOpenError, PageNavigatedError } from './cdp-session';
import { type FakeWire, type RecordedCall, replayWire, TOP_CONTEXT } from './fixtures';

const FRAME_TREE: RecordedCall = {
  method: 'Page.getFrameTree',
  params: {},
  result: { frameTree: { frame: { id: 'main' } } },
};

describe('BrowserCdp', () => {
  it('refuses commands while a dialog is open, except the one that answers it', async () => {
    const fake = replayWire([FRAME_TREE]);
    const cdp = new BrowserCdp(fake.wire);
    fake.handlers.message('Page.javascriptDialogOpening', { type: 'confirm', message: 'Leave?' });

    await expect(cdp.send('Runtime.evaluate', { expression: '1' })).rejects.toBeInstanceOf(
      DialogOpenError,
    );
    await cdp.handleDialog(true);
    expect(fake.sent.at(-1)?.method).toBe('Page.handleJavaScriptDialog');
    expect(cdp.pendingDialog).toBeNull();
    await expect(cdp.send('Runtime.evaluate', { expression: '1' })).resolves.toEqual({});
  });

  it('keeps no word of a dialog that was answered', async () => {
    const fake = replayWire([FRAME_TREE]);
    const cdp = new BrowserCdp(fake.wire);
    const message = 'sam / made-up-7 not found';
    fake.handlers.message('Page.javascriptDialogOpening', { type: 'alert', message });
    const held = () => inspect(cdp, { depth: null, maxStringLength: null });
    expect(held()).toContain('made-up-7');
    await cdp.handleDialog(true);
    expect(held()).not.toContain('made-up-7');
  });

  it('refuses a command when attaching for it reports a dialog the page has open', async () => {
    const fake: FakeWire = replayWire([], async (method) => {
      if (method === 'Page.enable')
        fake.handlers.message('Page.javascriptDialogOpening', { type: 'alert', message: 'Hi' });
      return method === 'Page.getFrameTree' ? FRAME_TREE.result : {};
    });
    const cdp = new BrowserCdp(fake.wire);
    await expect(cdp.send('Accessibility.getFullAXTree')).rejects.toBeInstanceOf(DialogOpenError);
    expect(fake.sent.map((call) => call.method)).not.toContain('Accessibility.getFullAXTree');
  });

  it('keeps a dialog the page opens while the previous one is being answered', async () => {
    const fake = replayWire([], async (method) => {
      if (method !== 'Page.handleJavaScriptDialog') return FRAME_TREE.result;
      fake.handlers.message('Page.javascriptDialogClosed', { result: true });
      fake.handlers.message('Page.javascriptDialogOpening', { type: 'alert', message: 'two' });
      return {};
    });
    const cdp = new BrowserCdp(fake.wire);
    fake.handlers.message('Page.javascriptDialogOpening', { type: 'alert', message: 'one' });
    await cdp.handleDialog(true);
    expect(cdp.pendingDialog).toEqual({ type: 'alert', message: 'two' });
  });

  it("answers a cross-site iframe's dialog on that iframe's session, and drops it with the iframe", async () => {
    const fake = replayWire([FRAME_TREE]);
    const cdp = new BrowserCdp(fake.wire);
    fake.handlers.message(
      'Page.javascriptDialogOpening',
      { type: 'alert', message: 'Hi' },
      'oopif',
    );
    // The top page closing some other dialog leaves the iframe's open.
    fake.handlers.message('Page.javascriptDialogClosed', { result: true });
    expect(cdp.pendingDialog).toEqual({ type: 'alert', message: 'Hi' });

    await cdp.handleDialog(true);
    expect(fake.sent.at(-1)).toEqual({ method: 'Page.handleJavaScriptDialog', sessionId: 'oopif' });
    expect(cdp.pendingDialog).toBeNull();

    fake.handlers.message(
      'Page.javascriptDialogOpening',
      { type: 'alert', message: 'Again' },
      'oopif',
    );
    fake.handlers.message('Target.detachedFromTarget', { sessionId: 'oopif' });
    expect(cdp.pendingDialog).toBeNull();
  });

  it("gives a dialog only to the document that opened it, never to another site's", () => {
    const fake = replayWire([FRAME_TREE]);
    const cdp = new BrowserCdp(fake.wire);
    const first = { navGen: 0, origin: 'http://127.0.0.1:1' };
    fake.handlers.message('Page.javascriptDialogOpening', { type: 'alert', message: 'Saved' });
    expect(cdp.dialogOf(first)).toEqual({ type: 'alert', message: 'Saved' });
    expect(cdp.dialogOf({ ...first, origin: 'https://other.example' })).toBeNull();

    // The page moves to another site, which opens its own dialog: the first document gets none.
    fake.handlers.message('Page.javascriptDialogClosed', { result: true });
    fake.wire.url = () => 'https://other.example/';
    fake.handlers.message('Page.frameNavigated', { frame: { id: 'main' } });
    fake.handlers.message('Page.javascriptDialogOpening', { type: 'alert', message: 'Balance' });
    expect(cdp.dialogOf(first)).toBeNull();
    expect(cdp.dialogOf({ navGen: 1, origin: 'https://other.example' })).toEqual({
      type: 'alert',
      message: 'Balance',
    });
  });

  it('knows the page is still loading when it attaches partway through the first load', async () => {
    const fake = replayWire([
      FRAME_TREE,
      {
        method: 'Runtime.evaluate',
        params: { expression: 'document.readyState !== "complete"', returnByValue: true },
        result: { result: { type: 'boolean', value: true } },
      },
    ]);
    const cdp = new BrowserCdp(fake.wire);
    await cdp.ready();
    expect(cdp.loading).toBe(true);
    fake.handlers.message('Page.frameStoppedLoading', { frameId: 'main' });
    expect(cdp.loading).toBe(false);
  });

  it('enables iframe sessions as they attach, and re-attaches after a detach', async () => {
    const fake = replayWire([FRAME_TREE]);
    const cdp = new BrowserCdp(fake.wire);
    await cdp.ready();
    fake.handlers.message('Target.attachedToTarget', {
      sessionId: 'frame-1',
      targetInfo: { targetId: 'F1', type: 'iframe' },
    });
    expect(cdp.frameSessions.get('F1')).toBe('frame-1');
    expect(fake.sent.filter((call) => call.sessionId === 'frame-1').map((c) => c.method)).toEqual([
      'Runtime.enable',
      'Network.enable',
      'Log.enable',
      'Target.setAutoAttach',
    ]);

    fake.handlers.detach('target closed');
    expect(cdp.frameSessions.size).toBe(0);
    expect(cdp.navGen).toBe(1);
    await cdp.ready();
    expect(fake.attachCount()).toBe(2);
  });

  it('never re-attaches while its page is being closed, so the close finishes', async () => {
    const fake = replayWire([FRAME_TREE]);
    const cdp = new BrowserCdp(fake.wire);
    await cdp.ready();
    // Chromium closes a page by detaching its debugger until none is left, all in one task.
    for (let pass = 0; pass < 20 && fake.wire.isAttached(); pass++) {
      fake.handlers.detach('target closed');
      for (let tick = 0; tick < 50; tick++) await Promise.resolve();
    }
    fake.destroyed = true;
    await new Promise((resolve) => setImmediate(resolve));
    expect(fake.attachCount()).toBe(1);
    await expect(cdp.send('DOM.getDocument')).rejects.toThrow('The page was closed.');
  });

  it("logs only the top page's origin and local frames; other sites' frames stay out", () => {
    // The replay wire's top page is http://127.0.0.1:1/. Events as Electron 44 reports them.
    const fake = replayWire([]);
    const cdp = new BrowserCdp(fake.wire);
    const send = fake.handlers.message;
    const context = (id: number, origin: string, sessionId?: string) =>
      send('Runtime.executionContextCreated', { context: { id, origin } }, sessionId);
    const consoleError = (contextId: number, text: string, sessionId?: string) =>
      send(
        'Runtime.consoleAPICalled',
        { type: 'error', executionContextId: contextId, args: [{ value: text }] },
        sessionId,
      );
    context(1, 'http://127.0.0.1:1');
    context(2, 'https://widget.example.net');
    context(1, 'http://localhost:4000', 'loopback-frame');
    context(1, 'https://ads.example.org', 'other-site-frame');
    consoleError(1, 'top page');
    consoleError(2, 'same-process frame of another site');
    consoleError(1, 'local frame', 'loopback-frame');
    consoleError(1, 'other site', 'other-site-frame');
    consoleError(9, 'unknown context of a frame', 'other-site-frame');
    send('Network.requestWillBeSent', {
      requestId: 'r1',
      documentURL: 'https://widget.example.net/embed',
      request: { method: 'GET', url: 'https://widget.example.net/api?token=x' },
    });
    send('Network.responseReceived', {
      requestId: 'r1',
      response: { status: 500, url: 'https://widget.example.net/api' },
    });
    expect(cdp.log.drainSince(0).entries.map((entry) => entry.text)).toEqual([
      'top page',
      'local frame',
    ]);
  });

  it("follows only the top frame's loads and navigations, and forgets a frame's contexts", async () => {
    const fake = replayWire([FRAME_TREE]);
    const cdp = new BrowserCdp(fake.wire);
    await cdp.ready();
    const send = fake.handlers.message;
    send('Page.frameStartedLoading', { frameId: 'child' });
    send('Page.frameStartedLoading', { frameId: 'main' }, 'frame-1');
    expect(cdp.loading).toBe(false);
    send('Page.frameStartedLoading', { frameId: 'main' });
    expect(cdp.loading).toBe(true);
    send('Page.frameStoppedLoading', { frameId: 'main' });
    expect(cdp.loading).toBe(false);

    const generation = cdp.navGen;
    send('Page.frameNavigated', { frame: { id: 'child', parentId: 'main' } });
    send('Page.frameNavigated', { frame: { id: 'main' } }, 'frame-1');
    expect(cdp.navGen).toBe(generation);
    send('Page.frameNavigated', { frame: { id: 'main' } });
    expect(cdp.navGen).toBe(generation + 1);

    send('Target.attachedToTarget', {
      sessionId: 'frame-1',
      targetInfo: { targetId: 'F1', type: 'iframe' },
    });
    const consoleError = (contextId: number, text: string) =>
      send(
        'Runtime.consoleAPICalled',
        { type: 'error', executionContextId: contextId, args: [{ value: text }] },
        'frame-1',
      );
    send(
      'Runtime.executionContextCreated',
      { context: { id: 1, origin: 'http://localhost:4000' } },
      'frame-1',
    );
    send(
      'Runtime.executionContextCreated',
      { context: { id: 2, origin: 'http://localhost:4000' } },
      'frame-1',
    );
    consoleError(1, 'before');
    send('Runtime.executionContextDestroyed', { executionContextId: 1 }, 'frame-1');
    consoleError(1, 'destroyed context');
    send('Runtime.executionContextsCleared', {}, 'frame-1');
    consoleError(2, 'cleared context');
    expect(cdp.log.drainSince(0).entries.map((entry) => entry.text)).toEqual(['before']);

    send('Target.detachedFromTarget', { sessionId: 'frame-1' });
    expect(cdp.frameSessions.size).toBe(0);
  });

  it('lets commands through again once the page closes its dialog itself', async () => {
    const fake = replayWire([FRAME_TREE]);
    const cdp = new BrowserCdp(fake.wire);
    fake.handlers.message('Page.javascriptDialogOpening', { type: 'alert', message: 'Hi' });
    expect(cdp.pendingDialog).not.toBeNull();
    fake.handlers.message('Page.javascriptDialogClosed', { result: true });
    expect(cdp.pendingDialog).toBeNull();
    await expect(cdp.send('Runtime.evaluate', { expression: '1' })).resolves.toEqual({});
  });

  it('gives up on a command the page never answers', async () => {
    const fake = replayWire([], async (method) =>
      method === 'Page.navigate' ? new Promise(() => {}) : FRAME_TREE.result,
    );
    const cdp = new BrowserCdp(fake.wire);
    await expect(cdp.send('Page.navigate', { url: 'x' }, undefined, 20)).rejects.toBeInstanceOf(
      CdpTimeoutError,
    );
  });

  // Each step of an attach that awaits the page; a detach may land during any of them.
  it.each(['Page.enable', 'Page.getFrameTree', 'Runtime.evaluate'])(
    'attaches again when the debugger detaches during %s, so the next command reaches the page',
    async (step) => {
      let detached = false;
      const fake: FakeWire = replayWire([], async (method) => {
        if (method === step && !detached) {
          detached = true;
          fake.handlers.detach('target closed');
        }
        return method === 'Page.getFrameTree' ? FRAME_TREE.result : {};
      });
      const cdp = new BrowserCdp(fake.wire);
      await cdp.ready();
      expect(fake.wire.isAttached()).toBe(true);
      expect(fake.attachCount()).toBe(2);
      await cdp.send('DOM.getDocument');
      expect(fake.attachCount()).toBe(2);
    },
  );

  it('addresses a document by its own script context, and reports that context gone', async () => {
    const fake = replayWire([], async (method, params) => {
      if (method === 'Page.getFrameTree') return FRAME_TREE.result;
      if (method !== 'Runtime.evaluate' || params.uniqueContextId === TOP_CONTEXT.uniqueId)
        return {};
      throw new Error('uniqueContextId not found');
    });
    const cdp = new BrowserCdp(fake.wire);
    await cdp.ready();
    const top = { navGen: 0, origin: TOP_CONTEXT.origin };
    expect(cdp.boundContext(top)).toBe(TOP_CONTEXT.uniqueId);
    expect(() => cdp.contextFor('https://other.example')).toThrow(PageNavigatedError);
    await expect(cdp.evaluateIn('gone-document', { expression: '1' })).rejects.toBeInstanceOf(
      PageNavigatedError,
    );
    // A new document: the old context is cleared and only the new one's is used.
    fake.handlers.message('Runtime.executionContextsCleared', {});
    fake.handlers.message('Page.frameNavigated', { frame: { id: 'main' } });
    expect(() => cdp.boundContext({ navGen: 1, origin: TOP_CONTEXT.origin })).toThrow(
      PageNavigatedError,
    );
    const next = { ...TOP_CONTEXT, id: 2, uniqueId: 'next-document' };
    fake.handlers.message('Runtime.executionContextCreated', { context: next });
    expect(cdp.boundContext({ navGen: 1, origin: TOP_CONTEXT.origin })).toBe('next-document');
  });

  it('keeps a log entry only when its own url is the top page or a local page', () => {
    // Log.entryAdded carries no script context: any frame in the page's process can add one.
    const fake = replayWire([]);
    const cdp = new BrowserCdp(fake.wire);
    const entry = (text: string, url?: string) =>
      fake.handlers.message('Log.entryAdded', {
        entry: { level: 'error', source: 'security', text, ...(url && { url }) },
      });
    entry('top page', 'http://127.0.0.1:1/app.js');
    entry('local frame', 'http://localhost:4000/');
    entry('other site', 'https://ads.example.org/frame');
    entry('no url');
    expect(cdp.log.drainSince(0).entries.map((item) => item.text)).toEqual([
      'top page',
      'local frame',
    ]);
  });
});
