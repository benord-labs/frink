import { EventEmitter } from 'node:events';
import type { Debugger, WebContents } from 'electron';
import { describe, expect, it } from 'vitest';
import { PAGE_NAVIGATED, type PageBinding, PageNavigatedError } from '../../browser/driver';
import { stub } from '../../browser/test-stub';
import type { BrowserPage, CdpParams } from '../../browser/types';
import { REAL_DRIVER } from './real-driver';

/** What Runtime.evaluate answers for each expression, as Chromium shapes it. */
const REPLIES = new Map<string, CdpParams>([
  ['({ count: 3 })', { result: { type: 'object', value: { count: 3 } } }],
  ['void 0', { result: { type: 'undefined' } }],
  ['0 / 0', { result: { type: 'number', unserializableValue: 'NaN' } }],
  ['Symbol("x")', { result: { type: 'symbol', description: 'Symbol(x)' } }],
  [
    'boom()',
    {
      result: { type: 'object' },
      exceptionDetails: {
        text: 'Uncaught',
        exception: { description: 'ReferenceError: boom is not defined' },
      },
    },
  ],
  ['throw 1', { result: { type: 'number' }, exceptionDetails: { text: 'Uncaught 1' } }],
]);

/** A live page whose debugger answers only what attaching and evaluating need. */
function pageAnswering(): BrowserPage {
  return pageWith(new PageDebugger(null));
}

/** The document the page shows from the start: generation 0 of localhost:3000. */
const LOCALHOST: PageBinding = {
  navGen: 0,
  origin: 'http://localhost:3000',
  mayReadFrame: async () => false,
};

describe('REAL_DRIVER.evaluate', () => {
  it('returns each value as JSON text, the way the page sees it', async () => {
    const page = pageAnswering();
    const evaluate = (expression: string) =>
      REAL_DRIVER.evaluate(page, expression, new AbortController().signal, LOCALHOST);
    await expect(evaluate('({ count: 3 })')).resolves.toEqual({ ok: true, json: '{"count":3}' });
    await expect(evaluate('void 0')).resolves.toEqual({ ok: true, json: 'undefined' });
    await expect(evaluate('0 / 0')).resolves.toEqual({ ok: true, json: 'NaN' });
    await expect(evaluate('Symbol("x")')).resolves.toEqual({ ok: true, json: 'Symbol(x)' });
  });

  it('reports a thrown error by its description, else by the exception text', async () => {
    const page = pageAnswering();
    const evaluate = (expression: string) =>
      REAL_DRIVER.evaluate(page, expression, new AbortController().signal, LOCALHOST);
    await expect(evaluate('boom()')).resolves.toEqual({
      ok: false,
      error: 'ReferenceError: boom is not defined',
    });
    await expect(evaluate('throw 1')).resolves.toEqual({ ok: false, error: 'Uncaught 1' });
  });
});

const ORIGIN = 'http://localhost:3000';

/** Chromium's script contexts: one per document, refused once it is gone. With `during`, two new
 * documents (A→B→A) commit as that command or evaluated expression arrives. */
class PageDebugger extends EventEmitter {
  /** Each expression the page ran, with the document it ran in. */
  readonly ran: string[] = [];
  private document = 0;

  constructor(private during: string | null) {
    super();
  }
  attach(): void {}
  isAttached(): boolean {
    return true;
  }
  private context(): CdpParams {
    const auxData = { frameId: 'main', isDefault: true };
    return { context: { id: 1, origin: ORIGIN, uniqueId: `doc-${this.document}`, auxData } };
  }
  private navigate(): void {
    this.document += 1;
    this.emit('message', {}, 'Runtime.executionContextsCleared', {}, '');
    this.emit('message', {}, 'Page.frameNavigated', { frame: { id: 'main' } }, '');
    this.emit('message', {}, 'Runtime.executionContextCreated', this.context(), '');
  }
  async sendCommand(method: string, params: CdpParams = {}): Promise<CdpParams> {
    if (method === 'Runtime.enable')
      this.emit('message', {}, 'Runtime.executionContextCreated', this.context(), '');
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main' } } };
    const step = method === 'Runtime.evaluate' ? String(params.expression) : method;
    if (step === this.during) {
      this.during = null;
      this.navigate();
      this.navigate();
    }
    if (method === 'Accessibility.getFullAXTree') {
      return { nodes: [{ nodeId: '1', role: { value: 'RootWebArea' }, name: { value: 'B' } }] };
    }
    if (method === 'DOMSnapshot.captureSnapshot') return { documents: [], strings: [] };
    if (method !== 'Runtime.evaluate') return {};
    // With no context named, Chromium runs it in whatever document the page shows now.
    const current = `doc-${this.document}`;
    if ((params.uniqueContextId ?? current) !== current) {
      throw new Error('uniqueContextId not found');
    }
    this.ran.push(`${params.expression} in ${current}`);
    return REPLIES.get(String(params.expression)) ?? {};
  }
}

function pageWith(dbg: PageDebugger): BrowserPage {
  const webContents = stub<WebContents>({
    // SAFETY: the driver's CDP session uses only attach, isAttached, sendCommand and on().
    debugger: dbg as unknown as Debugger,
    getURL: () => `${ORIGIN}/`,
    isDestroyed: () => false,
  });
  return stub<BrowserPage>({ id: 'p1', webContents });
}

describe('REAL_DRIVER reads bound to the checked document', () => {
  it('runs a script only in the checked document, even when the page moves before it runs', async () => {
    const dbg = new PageDebugger('x');
    const evaluated = REAL_DRIVER.evaluate(
      pageWith(dbg),
      'x',
      new AbortController().signal,
      LOCALHOST,
    );
    await expect(evaluated).rejects.toBeInstanceOf(PageNavigatedError);
    expect(dbg.ran.filter((run) => run.startsWith('x '))).toEqual([]);
  });

  it('returns nothing read after the page left it, even for the same site again', async () => {
    const page = pageWith(new PageDebugger('Accessibility.getFullAXTree'));
    await expect(REAL_DRIVER.snapshot(page, {}, LOCALHOST)).rejects.toThrow(PAGE_NAVIGATED);
  });
});
