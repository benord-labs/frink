import type { WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserActInput } from '../../mcp/browser-tools/schemas';
import type { CdpParams, CdpValue } from '../types';
import { mayHoldTyping } from '../control';
import { stub } from '../test-stub';
import { BrowserCdp, type PageBinding, PageNavigatedError } from './cdp-session';
import { type FakeWire, replayWire } from './fixtures';
import { runActionOn, runBrowserAction } from './run-action';
import { waitForCondition } from './settle';

type MouseReply = (type: string, fake: FakeWire) => Promise<CdpParams>;

/** The document the fake page shows first: generation 0 of the replay wire's address. */
const FIRST_DOCUMENT: PageBinding = {
  navGen: 0,
  origin: 'http://127.0.0.1:1',
  mayReadFrame: async () => false,
};

function navigateTwice(fake: FakeWire): void {
  for (let i = 0; i < 2; i += 1)
    fake.handlers.message('Page.frameNavigated', { frame: { id: 'main' } });
}
type ButtonPage = { cdp: BrowserCdp; fake: FakeWire; ref: string };
/** Answers a call before the defaults do; undefined leaves it to them. */
type Override = (method: string, params: CdpParams) => CdpParams | undefined;

const quiet: MouseReply = async () => ({});

/** A page with one visible, enabled button; `onMouse` decides how mouse events answer, and
 * `called` is what every in-page function returns (the hit test, field state or select). */
function buttonPage(
  onMouse: MouseReply,
  called: CdpValue = 'ok',
  override: Override = () => undefined,
): ButtonPage {
  const replies = new Map<string, CdpParams>([
    ['Page.getFrameTree', { frameTree: { frame: { id: 'main' } } }],
    ['DOM.getContentQuads', { quads: [[10, 10, 30, 10, 30, 30, 10, 30]] }],
    ['DOM.resolveNode', { object: { objectId: 'node-1' } }],
    ['Runtime.callFunctionOn', { result: { value: called } }],
    ['Runtime.evaluate', { result: { value: 1 } }],
  ]);
  const fake: FakeWire = replayWire([], async (method, params) =>
    method === 'Input.dispatchMouseEvent'
      ? onMouse(String(params.type), fake)
      : (override(method, params) ?? replies.get(method) ?? {}),
  );
  const cdp = new BrowserCdp(fake.wire);
  const ref = cdp.refs.assign({ backendNodeId: 5, role: 'button', name: 'Delete' });
  return { cdp, fake, ref };
}

/** A button page whose document is a blob: the first document's site made. */
function blobPage(): ButtonPage {
  const page = buttonPage(quiet);
  page.fake.wire.url = () => 'blob:http://127.0.0.1:1/5f0c';
  return page;
}

function mouseEvents(fake: FakeWire): number {
  return fake.sent.filter((call) => call.method === 'Input.dispatchMouseEvent').length;
}

function sent(fake: FakeWire, method: string): number {
  return fake.sent.filter((call) => call.method === method).length;
}

/** Answers page-script evaluations whose source contains `marker`. */
function evaluating(marker: string, value: CdpValue): Override {
  return (method, params) =>
    method === 'Runtime.evaluate' && String(params.expression).includes(marker)
      ? { result: { value } }
      : undefined;
}

describe('runActionOn', () => {
  it('returns as soon as a click opens a dialog, without a second mouse release', async () => {
    const { cdp, fake, ref } = buttonPage(async (type, wire) => {
      if (type !== 'mouseReleased') return {};
      wire.handlers.message('Page.javascriptDialogOpening', {
        type: 'confirm',
        message: 'Delete?',
      });
      return new Promise(() => {});
    });

    const result = await runActionOn(cdp, 'p1', { action: 'click', ref });

    expect(result.ok).toBe(true);
    expect(result.summary).toBe('✓ the click opened a dialog');
    expect(result.text).toContain('Dialog open: confirm "Delete?"');
    // moved, pressed, released: the dialog does not make the driver release again.
    expect(mouseEvents(fake)).toBe(3);
  });

  it('still releases the button when the call is aborted mid-click', async () => {
    const abort = new AbortController();
    const { cdp, fake, ref } = buttonPage(async (type) => {
      if (type !== 'mousePressed') return {};
      abort.abort();
      return new Promise(() => {});
    });

    const result = await runActionOn(cdp, 'p1', { action: 'click', ref }, { signal: abort.signal });

    expect(result).toMatchObject({ ok: false, summary: '✗ stopped before the click finished' });
    await vi.waitFor(() => expect(mouseEvents(fake)).toBe(3));
  });

  it('refuses a stale ref or a disabled target without dispatching any input', async () => {
    const disabled = buttonPage(async () => ({}), 'is disabled');
    const refused = await runActionOn(disabled.cdp, 'p1', {
      action: 'click',
      ref: disabled.ref,
      timeoutMs: 0,
    });
    expect(refused.summary).toBe(`✗ ${disabled.ref} button "Delete" is disabled`);

    const stale = buttonPage(async () => ({}));
    stale.fake.handlers.message('Page.frameNavigated', { frame: { id: 'main' } });
    const result = await runActionOn(stale.cdp, 'p1', { action: 'dblclick', ref: stale.ref });
    expect(result.summary).toBe(
      `✗ Ref ${stale.ref} is stale: the page navigated. Call browser_snapshot and use its refs.`,
    );
    expect(mouseEvents(disabled.fake) + mouseEvents(stale.fake)).toBe(0);
  });

  it('sends no input to a document other than the checked one, even on the same site', async () => {
    // Uploads and selects reach the page without input events, so the call checks first.
    const before = buttonPage(async () => ({}));
    navigateTwice(before.fake);
    const upload: BrowserActInput = { action: 'upload', selector: 'input', paths: ['/tmp/a.png'] };
    await expect(
      runActionOn(before.cdp, 'p1', upload, { binding: FIRST_DOCUMENT }),
    ).rejects.toBeInstanceOf(PageNavigatedError);
    expect(before.fake.sent.map((call) => call.method)).not.toContain('DOM.setFileInputFiles');

    // The page moves on while the target is found, after the call's own first check.
    const during = buttonPage(async () => ({}));
    const reply = during.fake.wire.sendCommand;
    during.fake.wire.sendCommand = async (method, params, sessionId) => {
      if (method === 'DOM.getContentQuads') navigateTwice(during.fake);
      return reply(method, params, sessionId);
    };
    await expect(
      runActionOn(
        during.cdp,
        'p1',
        { action: 'click', ref: during.ref },
        { binding: FIRST_DOCUMENT },
      ),
    ).rejects.toBeInstanceOf(PageNavigatedError);
    expect(mouseEvents(before.fake) + mouseEvents(during.fake)).toBe(0);
  });

  it('acts on a blob: page bound to the site that made it, and on no other site', async () => {
    const granted = blobPage();
    const click: BrowserActInput = { action: 'click', ref: granted.ref };
    const done = await runActionOn(granted.cdp, 'p1', click, { binding: FIRST_DOCUMENT });
    expect(done.ok).toBe(true);
    expect(mouseEvents(granted.fake)).toBe(3);

    const other = blobPage();
    const elsewhere = { ...FIRST_DOCUMENT, origin: 'https://other.example' };
    await expect(
      runActionOn(other.cdp, 'p1', { action: 'click', ref: other.ref }, { binding: elsewhere }),
    ).rejects.toBeInstanceOf(PageNavigatedError);
    expect(mouseEvents(other.fake)).toBe(0);
  });

  it('checks the document again before every later input and every write after an await', async () => {
    // The first click of a double click opens another page: its second click never lands there.
    const dbl = buttonPage(async (type, fake) => {
      if (type === 'mouseReleased') navigateTwice(fake);
      return {};
    });
    await expect(
      runActionOn(dbl.cdp, 'p1', { action: 'dblclick', ref: dbl.ref }, { binding: FIRST_DOCUMENT }),
    ).rejects.toBeInstanceOf(PageNavigatedError);
    expect(mouseEvents(dbl.fake)).toBe(3);

    // The page moves on while the element is looked up; the select and upload writes are refused.
    const lookups: Array<[string, (ref: string) => BrowserActInput]> = [
      ['DOM.resolveNode', (ref) => ({ action: 'select', ref, values: ['lg'] })],
      ['DOM.describeNode', () => ({ action: 'upload', selector: 'input', paths: [__filename] })],
    ];
    for (const [lookup, input] of lookups) {
      const page = buttonPage(quiet, { selected: ['Large'] }, (method) => {
        if (method === 'DOM.querySelector') return { nodeId: 7 };
        if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
        if (method === lookup) navigateTwice(page.fake);
        return method === 'DOM.describeNode' ? { node: { backendNodeId: 5 } } : undefined;
      });
      await expect(
        runActionOn(page.cdp, 'p1', input(page.ref), { binding: FIRST_DOCUMENT }),
      ).rejects.toBeInstanceOf(PageNavigatedError);
      const writes = page.fake.sent.filter((call) =>
        ['Runtime.callFunctionOn', 'DOM.setFileInputFiles'].includes(call.method),
      );
      expect(writes).toEqual([]);
    }
  });

  it('sends nothing when the call is stopped while the page is still being attached', async () => {
    const abort = new AbortController();
    const page = buttonPage(quiet, 'ok', (method) => {
      if (method === 'Page.enable') abort.abort();
      return undefined;
    });
    const result = await runActionOn(
      page.cdp,
      'p1',
      { action: 'click', ref: page.ref },
      { signal: abort.signal },
    );
    expect(result).toMatchObject({ ok: false, summary: '✗ stopped before the click finished' });
    expect(mouseEvents(page.fake)).toBe(0);
  });
});

describe('target checks', () => {
  it("retries a covered element whatever its name says, and reads staleness from Chromium's reply", async () => {
    let hits = 0;
    const covered = buttonPage(quiet, 'ok', (method) =>
      method === 'Runtime.callFunctionOn' && hits++ === 0
        ? { result: { value: 'is covered by <div>' } }
        : undefined,
    );
    const named = covered.cdp.refs.assign({
      backendNodeId: 6,
      role: 'button',
      name: 'Page not found',
    });
    const clicked = await runActionOn(covered.cdp, 'p1', { action: 'click', ref: named });
    expect(clicked.summary).toBe(`✓ clicked ${named} button "Page not found"`);

    const gone = buttonPage(quiet, 'ok', (method) => {
      if (method === 'DOM.scrollIntoViewIfNeeded')
        throw new Error('Node with given id does not belong to the document');
      return undefined;
    });
    const stale = await runActionOn(gone.cdp, 'p1', { action: 'click', ref: gone.ref });
    expect(stale.summary).toMatch(new RegExp(`^✗ Ref ${gone.ref} is stale`));
  });

  it('retries a selector whose document was replaced mid-lookup; only a rejected query is invalid', async () => {
    let queries = 0;
    const page = buttonPage(quiet, 'ok', (method) => {
      if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (method === 'DOM.querySelector' && queries++ === 0)
        throw new Error('Could not find node with given id');
      if (method === 'DOM.querySelector') return { nodeId: 7 };
      return method === 'DOM.describeNode' ? { node: { backendNodeId: 5 } } : undefined;
    });
    const clicked = await runActionOn(page.cdp, 'p1', { action: 'click', selector: '#save' });
    expect(clicked.summary).toBe('✓ clicked "#save"');

    const invalid = buttonPage(quiet, 'ok', (method) => {
      if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (method === 'DOM.querySelector') throw new Error('DOM Error while querying');
      return undefined;
    });
    const refused = await runActionOn(invalid.cdp, 'p1', { action: 'click', selector: '##' });
    expect(refused.summary).toBe('✗ "##" is not a valid CSS selector');

    const navigating = buttonPage(quiet, 'ok', (method) => {
      if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (method === 'DOM.querySelector') throw new Error('Inspected target navigated or closed');
      return undefined;
    });
    const raced = await runActionOn(navigating.cdp, 'p1', { action: 'click', selector: '#save' });
    expect(raced.summary).not.toMatch(/not a valid CSS selector/);
  });
});

describe('typing', () => {
  it('echoes typed text, counts a secret instead of echoing it, and refuses a read-only field', async () => {
    const field = buttonPage(quiet);
    const typed = await runActionOn(field.cdp, 'p1', { action: 'type', text: 'hello' });
    expect(typed.summary).toBe('✓ typed "hello" into the focused element');

    const secret = buttonPage(quiet, 'secret');
    const hidden = await runActionOn(secret.cdp, 'p1', {
      action: 'type',
      ref: secret.ref,
      text: 'hunter2',
      clear: true,
    });
    expect(hidden.summary).toBe(`✓ typed 7 characters into ${secret.ref} button "Delete"`);
    expect(hidden.text).not.toContain('hunter2');
    expect(sent(secret.fake, 'Input.dispatchKeyEvent')).toBe(2);

    const locked = buttonPage(quiet, 'is read-only');
    const refused = await runActionOn(locked.cdp, 'p1', {
      action: 'type',
      ref: locked.ref,
      text: 'x',
    });
    expect(refused.summary).toBe(`✗ ${locked.ref} button "Delete" is read-only`);
    expect(sent(locked.fake, 'Input.insertText')).toBe(0);
  });
});

describe('scrolling', () => {
  const viewport: Override = (method) =>
    method === 'Page.getLayoutMetrics'
      ? { cssLayoutViewport: { clientWidth: 800, clientHeight: 500 } }
      : undefined;

  it('scrolls the page most of a screen by default and says where it ended up', async () => {
    const position = evaluating('scrollY', [400, 1500]);
    const page = buttonPage(
      quiet,
      'ok',
      (method, params) => viewport(method, params) ?? position(method, params),
    );
    const result = await runActionOn(page.cdp, 'p1', { action: 'scroll' });
    expect(result.summary).toBe('✓ scrolled by (0, 400) px (page at 400 of 1500 px)');
  });

  it('scrolls inside a target by the deltas given, defaulting the other axis to 0', async () => {
    const page = buttonPage(quiet, 'ok', viewport);
    const result = await runActionOn(page.cdp, 'p1', {
      action: 'scroll',
      ref: page.ref,
      deltaX: 50,
    });
    expect(result.summary).toBe(`✓ scrolled by (50, 0) px in ${page.ref} button "Delete"`);
  });
});

describe('selecting', () => {
  it('reports the options it picked, or why the element refused', async () => {
    const select = buttonPage(quiet, { selected: ['Large'] });
    const picked = await runActionOn(select.cdp, 'p1', {
      action: 'select',
      ref: select.ref,
      values: ['lg'],
    });
    expect(picked.summary).toBe(`✓ selected "Large" in ${select.ref} button "Delete"`);

    const plain = buttonPage(quiet, { error: 'is not a native <select>' });
    const refused = await runActionOn(plain.cdp, 'p1', {
      action: 'select',
      ref: plain.ref,
      values: ['lg'],
    });
    expect(refused.summary).toBe(`✗ ${plain.ref} button "Delete" is not a native <select>`);
  });
});

describe('dragging', () => {
  it('replays an intercepted HTML drag as drag events, and says when none started', async () => {
    const html = buttonPage(async (type, wire) => {
      if (type === 'mousePressed') {
        wire.handlers.message('Input.dragIntercepted', {
          data: { items: [], dragOperationsMask: 1 },
        });
      }
      return {};
    });
    const dropped = await runActionOn(html.cdp, 'p1', {
      action: 'drag',
      ref: html.ref,
      to: { x: 200, y: 120 },
    });
    expect(dropped.summary).toBe(`✓ dragged ${html.ref} button "Delete" onto (200, 120)`);
    expect(sent(html.fake, 'Input.dispatchDragEvent')).toBe(3);

    const pointer = buttonPage(quiet);
    const moved = await runActionOn(pointer.cdp, 'p1', {
      action: 'drag',
      ref: pointer.ref,
      to: { x: 200, y: 120 },
    });
    expect(moved.summary).toMatch(/onto \(200, 120\) \(no HTML drag started; moved the pointer\)$/);
    expect(sent(pointer.fake, 'Input.dispatchDragEvent')).toBe(0);
  });
});

describe('waiting', () => {
  it('waits for text to appear on the page', async () => {
    const page = buttonPage(quiet, 'ok', evaluating('innerText', true));
    const result = await runActionOn(page.cdp, 'p1', { action: 'wait_for', text: 'Saved' });
    expect(result.summary).toBe('✓ "Saved" appeared');
  });

  it('counts a target with no box, or one whose ref went stale, as gone', async () => {
    const hidden = buttonPage(quiet, 'ok', (method) =>
      method === 'DOM.getContentQuads' ? { quads: [] } : undefined,
    );
    const gone = await runActionOn(hidden.cdp, 'p1', {
      action: 'wait_for',
      ref: hidden.ref,
      gone: true,
    });
    expect(gone.summary).toBe(`✓ ${hidden.ref} went away`);

    const stale = buttonPage(quiet);
    stale.fake.handlers.message('Page.frameNavigated', { frame: { id: 'main' } });
    const left = await runActionOn(stale.cdp, 'p1', {
      action: 'wait_for',
      ref: stale.ref,
      gone: true,
    });
    expect(left.summary).toBe(`✓ ${stale.ref} went away`);
  });

  it('fails with what it waited for once the timeout passes', async () => {
    const page = buttonPage(quiet);
    const result = await runActionOn(page.cdp, 'p1', {
      action: 'wait_for',
      urlIncludes: '/done',
      timeoutMs: 0,
    });
    expect(result).toMatchObject({
      ok: false,
      summary: '✗ waited 0 s for the URL containing "/done" to appear; it did not happen',
    });
  });

  // Each kind of condition, with gone and without, on a page where all three are there.
  it.each([
    [{ urlIncludes: '127.0.0.1' }, true],
    [{ urlIncludes: '/elsewhere' }, false],
    [{ text: 'Saved' }, true],
    [{ text: 'Missing' }, false],
    [{ selector: '#save' }, true],
    [{ selector: '#hidden' }, false],
  ])('waits for %o to be there (%s) or, with gone, to be gone', async (condition, there) => {
    const override: Override = (method, params) => {
      if (method === 'Runtime.evaluate' && String(params.expression).includes('innerText')) {
        return { result: { value: String(params.expression).includes('Saved') } };
      }
      if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (method === 'DOM.querySelector') return { nodeId: params.selector === '#save' ? 7 : 0 };
      if (method === 'DOM.describeNode') return { node: { backendNodeId: 5 } };
      return undefined;
    };
    for (const gone of [false, true]) {
      const page = buttonPage(quiet, 'ok', override);
      const input: BrowserActInput = { action: 'wait_for', ...condition, gone, timeoutMs: 0 };
      const result = await runActionOn(page.cdp, 'p1', input, { binding: FIRST_DOCUMENT });
      expect(result.ok, `gone ${gone}`).toBe(there !== gone);
    }
  });

  it("reads nothing of another site's page the wait moved on to", async () => {
    const page = buttonPage(quiet, 'ok', evaluating('innerText', true));
    await page.cdp.ready();
    page.fake.wire.url = () => 'https://other.example/';
    const condition = { text: 'Saved', origin: FIRST_DOCUMENT.origin };
    expect(await waitForCondition(page.cdp, condition, 0)).toBe(false);
    expect(sent(page.fake, 'Runtime.evaluate')).toBe(1);
  });

  it('looks up the selector of a text-and-selector wait only in the document the text was in', async () => {
    const found = evaluating('innerText', true);
    const page = buttonPage(quiet, 'ok', (method, params) => {
      if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (method === 'DOM.querySelector') return { nodeId: 7 };
      if (method === 'DOM.describeNode') return { node: { backendNodeId: 5 } };
      const text = found(method, params);
      // The text is found, then the page commits another site's document before the selector.
      if (text) {
        page.fake.wire.url = () => 'https://other.example/';
        page.fake.handlers.message('Page.frameNavigated', { frame: { id: 'main' } });
      }
      return text;
    });
    await page.cdp.ready();
    const condition = { text: 'Saved', selector: '#save', origin: FIRST_DOCUMENT.origin };
    expect(await waitForCondition(page.cdp, condition, 0)).toBe(false);
    expect(sent(page.fake, 'DOM.getDocument')).toBe(0);
  });
});

describe('runBrowserAction', () => {
  it.each([
    { action: 'type', text: 'Ada' },
    { action: 'press', key: 'a' },
    { action: 'press', key: '🙂' },
  ] as const)('marks a page the agent wrote in with $action, not one it used', async (writing) => {
    const { cdp, ref } = buttonPage(quiet);
    vi.spyOn(BrowserCdp, 'for').mockReturnValue(cdp);
    const webContents = stub<WebContents>({});
    await runBrowserAction({ id: 'p1', webContents }, { action: 'click', ref });
    await runBrowserAction({ id: 'p1', webContents }, { action: 'press', ref, key: 'Enter' });
    await runBrowserAction(
      { id: 'p1', webContents },
      { action: 'press', ref, key: 'c', modifiers: ['ControlOrMeta'] },
    );
    expect(mayHoldTyping(webContents)).toBe(false);
    await runBrowserAction({ id: 'p1', webContents }, { ...writing, ref });
    expect(mayHoldTyping(webContents)).toBe(true);
    vi.restoreAllMocks();
  });
});
