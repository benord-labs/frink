import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CdpParams } from '../types';
import { BrowserCdp } from './cdp-session';
import { replayWire } from './fixtures';
import { snapshotPage } from './role-snapshot';
import { runActionOn } from './run-action';

type Shop = {
  cdp: BrowserCdp;
  /** What the page says now. */
  say(text: string): void;
  emit(method: string, params: CdpParams): void;
  /** Clicks the button and returns the reply with how long it took. */
  click(): Promise<{ text: string; ms: number }>;
};

function axNode(id: number, role: string, name: string, childIds: string[] = []): CdpParams {
  const parentId = id === 1 ? {} : { parentId: '1' };
  const values = {
    role: { type: 'role', value: role },
    name: { type: 'computedString', value: name },
  };
  return {
    nodeId: String(id),
    backendDOMNodeId: id,
    ignored: false,
    childIds,
    ...parentId,
    ...values,
  };
}

/** A page with one button and one line of text among `size` others; `onClick` is its script. */
function shop(onClick: (page: Shop) => void, size = 0): Shop {
  let said = 'No orders';
  const tree = () => {
    const others = Array.from({ length: size }, (_, i) => axNode(i + 4, 'button', `Item ${i}`));
    const shown = [axNode(2, 'button', 'Order'), axNode(3, 'heading', said), ...others];
    const ids = shown.map((node) => String(node.nodeId));
    return { nodes: [axNode(1, 'RootWebArea', 'Shop', ids), ...shown] };
  };
  const replies = new Map<string, CdpParams>([
    ['Page.getFrameTree', { frameTree: { frame: { id: 'main' } } }],
    ['DOM.getContentQuads', { quads: [[10, 10, 30, 10, 30, 30, 10, 30]] }],
    ['DOM.resolveNode', { object: { objectId: 'node-1' } }],
    ['Runtime.callFunctionOn', { result: { value: 'ok' } }],
    ['Runtime.evaluate', { result: { value: 1 } }],
    ['DOMSnapshot.captureSnapshot', { documents: [], strings: [] }],
  ]);
  const fake = replayWire([], async (method, params) => {
    if (method === 'Accessibility.getFullAXTree') return tree();
    if (params.type === 'mouseReleased') onClick(page);
    return replies.get(method) ?? {};
  });
  const cdp = new BrowserCdp(fake.wire);
  const page: Shop = {
    cdp,
    say: (text) => {
      said = text;
    },
    emit: (method, params) => fake.handlers.message(method, params),
    click: async () => {
      const from = Date.now();
      let ms = 0;
      const done = runActionOn(cdp, 'p1', { action: 'click', x: 20, y: 20 }).finally(() => {
        ms = Date.now() - from;
      });
      await vi.advanceTimersByTimeAsync(20_000);
      return { text: (await done).text, ms };
    },
  };
  return page;
}

/** Attaching waits on a timer too. */
async function look(cdp: BrowserCdp): Promise<void> {
  const seen = snapshotPage(cdp);
  await vi.advanceTimersByTimeAsync(10);
  await seen;
}

function fetches(page: Shop, answer: string | null, afterMs: number, type = 'Fetch'): void {
  page.emit('Network.requestWillBeSent', { requestId: 'r1', type, request: { url: '/orders' } });
  if (answer === null) return;
  setTimeout(() => {
    page.say(answer);
    page.emit('Network.loadingFinished', { requestId: 'r1' });
  }, afterMs);
}

describe("what a click's reply says of the page", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds what the click fetched, not the loading line before it', async () => {
    const page = shop((self) => {
      self.say('Loading');
      fetches(self, 'Order 7 is ready', 900);
    });
    await look(page.cdp);
    const { text } = await page.click();
    expect(text).toContain('Order 7 is ready');
    expect(text).not.toContain('Loading');
  });

  it('holds what came over an open connection a moment later', async () => {
    const page = shop((self) => setTimeout(() => self.say('Order 7 is ready'), 700));
    await look(page.cdp);
    expect((await page.click()).text).toContain('Order 7 is ready');
  });

  it('holds the change on a page of thousands of parts', async () => {
    const page = shop((self) => self.say('Order 7 is ready'), 3_000);
    await look(page.cdp);
    expect((await page.click()).text).toContain('Order 7 is ready');
  });

  it('holds a change in the part of a long text that is cut off', async () => {
    const start = 'All orders of this week, with what each of them is waiting for. '.repeat(3);
    const page = shop((self) => self.say(`${start}Order 7 is ready`));
    page.say(`${start}No orders`);
    await look(page.cdp);
    const { text } = await page.click();
    expect(text).toContain('Order 7 is ready');
    expect(text).not.toContain('Nothing on the page has changed yet.');
  });

  it('says that a page is too large to compare', async () => {
    const page = shop((self) => self.say('Order 7 is ready'), 7_000);
    await look(page.cdp);
    expect((await page.click()).text).toContain('too large to say what changed');
  });

  it('says so when nothing changed, about a second later', async () => {
    const page = shop(() => {});
    await look(page.cdp);
    const { text, ms } = await page.click();
    expect(text).toContain('Nothing on the page has changed yet.');
    expect(text).not.toContain('still loading');
    expect(ms).toBeLessThan(1_600);
  });

  it('says so when what the click asked for is still loading', async () => {
    const page = shop((self) => fetches(self, 'Order 7 is ready', 9_000));
    await look(page.cdp);
    const { text } = await page.click();
    expect(text).toContain('Nothing on the page has changed yet.');
    expect(text).toContain('still loading');
  });

  it('gives up on a request that never ends, and does not wait for a picture', async () => {
    const endless = shop((self) => {
      self.say('Order 7 is ready');
      fetches(self, null, 0);
    });
    await look(endless.cdp);
    const { text, ms } = await endless.click();
    expect(text).toContain('Order 7 is ready');
    expect(ms).toBeLessThan(3_500);

    const picture = shop((self) => {
      self.say('Order 7 is ready');
      fetches(self, null, 0, 'Image');
    });
    await look(picture.cdp);
    expect((await picture.click()).ms).toBeLessThan(500);
  });

  it('waits for the page a fetch then opens', async () => {
    const page = shop((self) => {
      fetches(self, 'Moving on', 400);
      setTimeout(() => {
        self.emit('Page.frameNavigated', { frame: { id: 'main' } });
        self.say('Order 7 is ready');
      }, 420);
    });
    await look(page.cdp);
    const { text } = await page.click();
    expect(text).toContain('Navigated to');
    expect(text).toContain('Order 7 is ready');
  });
});
