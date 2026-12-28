import { describe, expect, it } from 'vitest';
import { BrowserCdp, PageNavigatedError } from './cdp-session';
import { defaultReply, type FakeWire, loadSpikeFixture, replayWire } from './fixtures';
import { hiddenFrameSite } from '../../../../shared/lib/browser/origin';
import { snapshotDelta, snapshotPage } from './role-snapshot';

const fixture = loadSpikeFixture();
const MAIN_FRAME = '794B7658C93F8B58EE1884B0437684A6';
const SAME_PROCESS_FRAME = '5C7E0365B6182039587463DC5367D313';
const OUT_OF_PROCESS_FRAME = '4998438C156743B5DEBAA2C67ABD42ED';

type SpikePage = { cdp: BrowserCdp; fake: FakeWire };

/** The recording has no frame addresses; this serves them, both frames on `frameUrl`. */
function frameTreeReply(frameUrl: string, loaderId = 'doc-1') {
  const recorded = defaultReply(fixture.calls);
  return async (method: string, params: Parameters<typeof recorded>[1], sessionId?: string) => {
    if (method !== 'Page.getFrameTree') return recorded(method, params, sessionId);
    if (sessionId === 'oopif-1')
      return { frameTree: { frame: { id: OUT_OF_PROCESS_FRAME, url: frameUrl, loaderId } } };
    return {
      frameTree: {
        frame: { id: MAIN_FRAME, url: 'http://127.0.0.1:1/' },
        childFrames: [{ frame: { id: SAME_PROCESS_FRAME, url: frameUrl, loaderId } }],
      },
    };
  };
}

/** A driver session over the recorded spike page, with its out-of-process iframe announced. */
function spikePage(frameUrl = 'http://127.0.0.1:2/frame'): SpikePage {
  const fake = replayWire(fixture.calls, frameTreeReply(frameUrl));
  const cdp = new BrowserCdp(fake.wire);
  for (const event of fixture.events) fake.handlers.message(event.method, event.params);
  return { cdp, fake };
}

function lineWith(text: string, needle: string): string {
  return text.split('\n').find((line) => line.includes(needle)) ?? '';
}

describe('snapshotPage on the recorded spike page', () => {
  it('reads both frames, refs click-listener divs, masks secrets and hides the agent overlay', async () => {
    const { cdp } = spikePage();
    const { text, axNodes } = await snapshotPage(cdp);

    expect(lineWith(text, '"Save"')).toMatch(/^ {2}- button "Save" \[ref=e\d+\]$/);
    expect(lineWith(text, '"Disabled"')).toMatch(/\[ref=e\d+\] \[disabled\]$/);
    // A div whose only click handler came from addEventListener still gets a ref.
    expect(lineWith(text, 'Listener div')).toMatch(/^ {2}- clickable "Listener div" \[ref=e\d+\]$/);
    expect(lineWith(text, 'Hover me')).toBe('  - text "Hover me"');
    expect(lineWith(text, 'textbox "Password"')).toMatch(/value="••••"$/);
    expect(lineWith(text, 'textbox "Code"')).toMatch(/value="••••"$/);
    expect(text).not.toMatch(/hunter2|123456|Agent cursor|Clicking Save/);
    // Label text that repeats its control's name is dropped.
    expect(text).not.toContain('- text "Name"');

    const frameRefs = [...text.matchAll(/button "Frame button" \[ref=(e\d+)\]/g)].map((m) => m[1]);
    expect(frameRefs).toHaveLength(2);
    const sessions = frameRefs.map((ref) => cdp.refs.resolve(ref).sessionId);
    expect(sessions).toEqual([undefined, 'oopif-1']);
    expect(cdp.refs.resolve(frameRefs[1]).owner?.backendNodeId).toBeGreaterThan(0);
    expect(axNodes).toBeGreaterThan(100);

    expect((await snapshotPage(cdp)).text).toBe(text);
  });

  it('shows frames of other sites as one line, unless the site has a grant of its own', async () => {
    const { cdp } = spikePage('https://billing.example.net/account');
    const { text } = await snapshotPage(cdp);
    expect(text).not.toContain('Frame button');
    expect(text.split('\n').filter((line) => line.includes('other site'))).toEqual([
      '  - iframe (other site: https://billing.example.net, not shared)',
      '  - iframe (other site: https://billing.example.net, not shared)',
    ]);
    const asked: string[] = [];
    const granted = await snapshotPage(cdp, {
      mayReadFrame: async (origin) => asked.push(origin) > 0,
    });
    expect(granted.text.match(/button "Frame button" \[ref=e\d+\]/g)).toHaveLength(2);
    expect(new Set(asked)).toEqual(new Set(['https://billing.example.net']));

    const top = 'https://app.example.com';
    await expect(hiddenFrameSite('about:srcdoc', top)).resolves.toBeNull();
    await expect(hiddenFrameSite('https://app.example.com/embed', top)).resolves.toBeNull();
    await expect(hiddenFrameSite('http://127.0.0.1:4000/', top)).resolves.toBeNull();
    await expect(hiddenFrameSite('https://sub.app.example.com/', top)).resolves.toBe(
      'https://sub.app.example.com',
    );
    await expect(hiddenFrameSite('blob:https://evil.example/1', top)).resolves.toBe(
      'https://evil.example',
    );
  });

  it.each([
    ['another site', 'https://billing.example.net/account', 'doc-2'],
    ['another document of the same address', 'http://127.0.0.1:2/frame', 'doc-2'],
  ])('hides a frame that navigates to %s while it is read', async (_case, url, loaderId) => {
    const before = frameTreeReply('http://127.0.0.1:2/frame');
    const after = frameTreeReply(url, loaderId);
    const navigated = new Set<string>();
    const fake = replayWire(fixture.calls, async (method, params, sessionId) => {
      // Each iframe navigates just as its own tree is read.
      const frame = sessionId ?? String(params.frameId ?? '');
      if (method === 'Accessibility.getFullAXTree' && frame) navigated.add(frame);
      const reply = navigated.has(sessionId ?? SAME_PROCESS_FRAME) ? after : before;
      return reply(method, params, sessionId);
    });
    const cdp = new BrowserCdp(fake.wire);
    for (const event of fixture.events) fake.handlers.message(event.method, event.params);
    const { text } = await snapshotPage(cdp);
    expect(text).not.toContain('Frame button');
    expect(text.match(/frame not readable: it navigated while it was read/g)).toHaveLength(2);
  });

  it('reads a blob: page bound to the site that made it, and refuses one bound to another', async () => {
    const { cdp, fake } = spikePage('https://shop.example/embed');
    fake.wire.url = () => 'blob:https://shop.example/5f0c';
    const granted = { navGen: 0, origin: 'https://shop.example' };
    expect(() => cdp.assertBound(granted)).not.toThrow();
    // The creator's own frames belong to the page, as on the creator's own documents.
    const { text } = await snapshotPage(cdp);
    expect(text.match(/button "Frame button" \[ref=e\d+\]/g)).toHaveLength(2);
    expect(() => cdp.assertBound({ navGen: 0, origin: 'https://other.example' })).toThrow(
      PageNavigatedError,
    );
  });

  it('narrows to interactive elements or to lines matching a query with their ancestors', async () => {
    const { cdp } = spikePage();
    const interactive = await snapshotPage(cdp, { interactiveOnly: true });
    expect(interactive.text).not.toContain('heading');
    expect(interactive.text).not.toContain('form');
    expect(interactive.text).toContain('button "Save" [ref=e');

    const query = await snapshotPage(cdp, { query: 'frame button' });
    expect(query.text.split('\n')).toEqual([
      '- document "Spike page"',
      '  - iframe',
      '    - document',
      expect.stringMatching(/^ {6}- button "Frame button" \[ref=e\d+\]$/),
      '  - iframe',
      '    - document',
      expect.stringMatching(/^ {6}- button "Frame button" \[ref=e\d+\]$/),
    ]);
  });

  it('gives long text whole when asked, up to a cap, and leaves the next change report alone', async () => {
    const { cdp, fake } = spikePage();
    const message = `Hello there. ${'It is in good shape. '.repeat(10)}I could do 145.`;
    const recorded = fake.wire.sendCommand;
    let said = message;
    fake.wire.sendCommand = async (method, params, sessionId) => {
      const reply = await recorded(method, params, sessionId);
      return JSON.parse(JSON.stringify(reply).replaceAll('Hover me', said));
    };
    const short = await snapshotPage(cdp);
    expect(short.text).toContain('Hello there.');
    expect(short.text).not.toContain('could do 145');
    const find = (fullText: boolean) => snapshotPage(cdp, { query: 'could do 145', fullText });
    expect((await find(false)).text).toMatch('nothing matches');
    expect((await find(true)).text).toContain(`- text "${message}"`);
    expect((await find(true)).text).not.toContain('hunter2');
    expect(await snapshotDelta(cdp)).toEqual({ added: [], removed: 0 });

    said = 'long '.repeat(3_000);
    const capped = await snapshotPage(cdp, { fullText: true });
    expect(Math.max(...capped.text.split('\n').map((each) => each.length))).toBeLessThan(4_100);
  });

  it('says whether a field for a secret is showing', async () => {
    const { cdp, fake } = spikePage();
    expect((await snapshotPage(cdp)).asksSecret).toBe(true);
    const recorded = fake.wire.sendCommand;
    // A field that is there and not shown is in no accessibility tree.
    fake.wire.sendCommand = async (method, params, sessionId) => {
      const reply = await recorded(method, params, sessionId);
      return JSON.parse(JSON.stringify(reply).replaceAll('"textbox"', '"none"'));
    };
    expect((await snapshotPage(cdp)).asksSecret).toBe(false);
  });

  it('scopes to a ref and reports nothing new when the page did not change', async () => {
    const { cdp } = spikePage();
    const full = await snapshotPage(cdp);
    const formRef = /- form \[ref=(e\d+)\]/.exec(full.text)?.[1] ?? '';
    const scoped = await snapshotPage(cdp, { scopeRef: formRef });
    expect(scoped.text.split('\n')[0]).toBe(`- form [ref=${formRef}]`);
    expect(scoped.text).not.toContain('Save');

    expect(await snapshotDelta(cdp)).toEqual({ added: [], removed: 0 });
  });

  it('invalidates refs when the main frame commits a new document, and never reuses them', async () => {
    const { cdp, fake } = spikePage();
    const before = await snapshotPage(cdp);
    const lastBefore = Math.max(
      ...[...before.text.matchAll(/ref=e(\d+)/g)].map((m) => Number(m[1])),
    );

    fake.handlers.message('Page.frameNavigated', { frame: { id: 'child', parentId: 'main' } });
    expect(cdp.navGen).toBe(0);
    fake.handlers.message('Page.frameNavigated', { frame: { id: 'main' } });
    expect(cdp.navGen).toBe(1);
    const saveRef = /button "Save" \[ref=(e\d+)\]/.exec(before.text)?.[1] ?? '';
    expect(() => cdp.refs.resolve(saveRef)).toThrow(
      `Ref ${saveRef} is stale: the page navigated. Call browser_snapshot and use its refs.`,
    );

    // Chromium can hand the new document the same backendNodeIds; the refs still move on.
    const after = await snapshotPage(cdp);
    expect(lineWith(after.text, '"Save"')).toBe(`  - button "Save" [ref=e${lastBefore + 1}]`);
  });
});
