import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { NativeImage, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type {
  BrowserController,
  BrowserPageState,
  BrowserState,
  EmulationState,
} from '../../../../shared/types/browser';
import type { ChatArtifact } from '../../../../shared/types/chat-artifacts';
import { takeOver } from '../../browser/control';
import { PAGE_NAVIGATED } from '../../browser/driver';
import { PageLog } from '../../browser/driver/page-log';
import { baselineFor, type CapturedImage, type PixelBox } from '../../browser/proof';
import type {
  AgentLease,
  BrowserCdp,
  BrowserPage,
  BrowserPageStatePatch,
  BrowserRegistry,
  BrowserSession,
  BrowserTier,
} from '../../browser/types';
import type { McpToolResult } from '../tool-result';
import { type BrowserToolContext, type BrowserToolDeps, dispatchBrowserToolCall } from '.';
import { CARD_NOT_SHOWN } from './runtime';
import { beginBrowserTurn, endBrowserTurn } from './turn';

const NATURAL = { width: 200, height: 150 };

/** A flat image with nearest-neighbour resizing; enough for the diff and the encoders. */
class FakeImage implements CapturedImage {
  constructor(
    readonly width: number,
    readonly height: number,
    readonly data: Uint8Array,
  ) {}
  getSize() {
    return { width: this.width, height: this.height };
  }
  resize(size: { width: number; height: number }): FakeImage {
    const data = new Uint8Array(size.width * size.height * 4);
    for (let y = 0; y < size.height; y += 1) {
      for (let x = 0; x < size.width; x += 1) {
        const sx = Math.floor((x * this.width) / size.width);
        const sy = Math.floor((y * this.height) / size.height);
        data.set(
          this.data.subarray((sy * this.width + sx) * 4, (sy * this.width + sx) * 4 + 4),
          (y * size.width + x) * 4,
        );
      }
    }
    return new FakeImage(size.width, size.height, data);
  }
  crop(rect: { width: number; height: number }): FakeImage {
    return this.resize(rect);
  }
  toJPEG(): Buffer {
    return Buffer.from(`jpeg ${this.width}x${this.height}`);
  }
  toPNG(): Buffer {
    return Buffer.from(`png ${this.width}x${this.height}`);
  }
  toBitmap(): Buffer {
    return Buffer.from(this.data);
  }
}

function render(width: number, height: number, blocks: readonly PixelBox[]): FakeImage {
  const data = new Uint8Array(width * height * 4).fill(255);
  for (const block of blocks) {
    for (let y = block.y; y < Math.min(height, block.y + block.h); y += 1) {
      for (let x = block.x; x < Math.min(width, block.x + block.w); x += 1) {
        data.set([0, 0, 0, 255], (y * width + x) * 4);
      }
    }
  }
  return new FakeImage(width, height, data);
}

class FakeContents {
  maskRects: Array<{ x: number; y: number; width: number; height: number }> = [];
  setBackgroundThrottling(): void {}
  isDestroyed(): boolean {
    return false;
  }
  on(): void {}
  async executeJavaScriptInIsolatedWorld(_world: number, scripts: Array<{ code: string }>) {
    return scripts[0]?.code.includes('getBoundingClientRect') ? this.maskRects : null;
  }
}

/** A page whose viewport follows device emulation and whose pixels are the test's blocks. */
class FakePage implements BrowserPage {
  readonly contents = new FakeContents();
  readonly log = new PageLog();
  readonly sent: string[] = [];
  tier: BrowserTier = 'hidden';
  blocks: PixelBox[] = [];
  viewport = { ...NATURAL };
  failCaptureAt = 0;
  captures = 0;
  /** The next capture waits for this before it returns its pixels. */
  holdNextCapture: Promise<void> | null = null;
  controller: BrowserController = { kind: 'none' };
  caption: string | null = null;
  readonly cdp: BrowserCdp = {
    send: async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
      this.sent.push(
        method === 'Emulation.setEmulatedMedia' ? `${method}:${JSON.stringify(params)}` : method,
      );
      if (method === 'Emulation.setDeviceMetricsOverride') {
        this.viewport = { width: Number(params.width), height: Number(params.height) };
      }
      if (method === 'Emulation.clearDeviceMetricsOverride') this.viewport = { ...NATURAL };
      // SAFETY: each reply carries the fields the proof and sheet code read for that method.
      return this.reply(method) as T;
    },
    on: () => () => {},
    navGen: 0,
    pendingDialog: null,
    dialogOf: () => null,
  };

  constructor(
    readonly id: string,
    readonly ownerSubChatId: string | null,
    public url: string,
  ) {}

  private reply(method: string) {
    const { width, height } = this.viewport;
    if (method === 'Page.getLayoutMetrics') {
      return {
        cssLayoutViewport: { clientWidth: width, clientHeight: height, pageX: 0, pageY: 0 },
      };
    }
    if (method === 'DOM.getNodeForLocation') return { backendNodeId: 7 };
    if (method === 'Accessibility.getPartialAXTree') {
      return {
        nodes: [
          { nodeId: '1', role: { value: 'generic' }, backendDOMNodeId: 7, parentId: '2' },
          { nodeId: '2', role: { value: 'button' }, name: { value: 'Save' } },
        ],
      };
    }
    return {};
  }

  get webContents(): WebContents {
    // SAFETY: the visual tools only touch the members FakeContents implements.
    return this.contents as unknown as WebContents;
  }
  async wake(): Promise<void> {}
  state(): BrowserPageState {
    return {
      pageId: this.id,
      url: this.url,
      title: 'Shop',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      crashed: false,
      errorCount: 0,
      ownerSubChatId: this.ownerSubChatId,
      controller: this.controller,
      caption: this.caption,
    };
  }
  async screenshot(): Promise<NativeImage> {
    this.captures += 1;
    if (this.captures === this.failCaptureAt) throw new Error('capture timed out');
    const hold = this.holdNextCapture;
    this.holdNextCapture = null;
    await hold;
    // SAFETY: the visual tools read only the CapturedImage members of a capture.
    return render(this.viewport.width, this.viewport.height, this.blocks) as unknown as NativeImage;
  }
  async navigate(url: string): Promise<void> {
    this.url = url;
  }
  goBack(): void {}
  goForward(): void {}
  reload(): void {}
  stop(): void {}
  update(patch: BrowserPageStatePatch): void {
    if (patch.controller) this.controller = patch.controller;
    if (patch.caption !== undefined) this.caption = patch.caption;
  }
}

class FakeSession implements BrowserSession {
  readonly chatId = 'chat-1';
  readonly activePageId = null;
  readonly list: FakePage[] = [];
  emulation: EmulationState = {};
  get pages(): readonly BrowserPage[] {
    return this.list;
  }
  pageFor(subChatId: string): BrowserPage | null {
    return this.list.find((page) => page.ownerSubChatId === subChatId) ?? null;
  }
  async openPage(): Promise<BrowserPage> {
    throw new Error('not used');
  }
  async openForPerson(): Promise<BrowserPage> {
    throw new Error('not used');
  }
  reopenPage = async () => null;
  closePage(): void {}
  selectPage(): void {}
  present(): void {}
  async freeze(): Promise<string | null> {
    return null;
  }
  setEmulation(next: EmulationState): void {
    this.emulation = next;
  }
  state(): BrowserState {
    return { chatId: this.chatId, pages: [], activePageId: null, emulation: this.emulation };
  }
  onState(): () => void {
    return () => {};
  }
}

const SUB = 'subchat-0001';
const LEASE: AgentLease = { acquire: () => {}, release: () => {}, isHeld: () => false };

function harness() {
  const session = new FakeSession();
  const page = new FakePage('p1', SUB, 'http://localhost:3000/');
  session.list.push(page);
  const registry: BrowserRegistry = {
    ensureSession: async () => session,
    getSession: () => session,
    disposeSession: () => {},
    onState: () => () => {},
    liveCount: 1,
  };
  const published: ChatArtifact[] = [];
  // publishChatArtifact answers false once the turn's card queue has closed.
  const cards = { open: true };
  const root = mkdtempSync(path.join(tmpdir(), 'visual-tools-'));
  const deps: BrowserToolDeps = {
    registry: () => registry,
    lease: LEASE,
    sends: { gateFor: () => undefined, ask: async () => null, isSeen: () => false },
    gate: async () => ({ allowed: true, via: 'loopback' }),
    mayRead: async () => true,
    devServers: async () => [],
    driver: {
      snapshot: async () => ({ text: '', truncated: false }),
      act: async () => {
        throw new Error('not used');
      },
      evaluate: async () => ({ ok: true, json: 'null' }),
      point: async () => null,
    typingSecret: async () => false,
      settle: async () => {},
      log: () => page.log,
    },
    saveScreenshot: async () => {
      throw new Error('not used');
    },
    publish: (_executionId, _subChatId, artifact) => published.push(artifact) > 0 && cards.open,
    checkFileRead: async () => null,
    artifactsDir: (subChatId) => path.join(root, subChatId),
    attachedDir: async (subChatId) => path.join(root, subChatId),
  };
  const ctx: BrowserToolContext = {
    executionId: 'x1',
    chatId: 'chat-1',
    subChatId: SUB,
    mode: 'agent',
  };
  const call = async (name: string, args: Record<string, unknown>): Promise<McpToolResult> => {
    const result = await dispatchBrowserToolCall(name, args, ctx, deps);
    if (!result) throw new Error(`${name} is not a browser tool`);
    endBrowserTurn('x1', LEASE);
    return result;
  };
  const startTurn = (executionId: string, first = true) =>
    beginBrowserTurn(
      { executionId, chatId: 'chat-1', subChatId: SUB, first },
      () => registry,
      LEASE,
    );
  return { session, page, published, cards, call, startTurn, root, deps };
}

function text(result: McpToolResult): string {
  return result.content.map((block) => block.text ?? `[${block.type}]`).join('\n');
}

describe('browser_proof', () => {
  it('compares against a baseline and publishes one card with the change boxed and named', async () => {
    const h = harness();
    await h.call('browser_proof', { step: 'baseline' });
    h.page.blocks = [{ x: 20, y: 10, w: 12, h: 6 }];
    const result = await h.call('browser_proof', { step: 'compare' });
    expect(result.isError).toBe(false);
    expect(h.published).toHaveLength(1);
    const [card] = h.published;
    if (card?.kind !== 'proof') throw new Error('expected a proof card');
    expect(card.regions).toEqual([{ x: 16, y: 8, w: 16, h: 8 }]);
    expect(card.changedPct).toBeGreaterThan(0);
    expect(existsSync(card.before.path) && existsSync(card.after.path)).toBe(true);
    expect(text(result)).toMatch(
      /changed since the baseline \(from your baseline call\), in 1 region/,
    );
    expect(text(result)).toMatch(/<page-content[^]*"near":"button \\"Save\\""[^]*<\/page-content/);
    expect(result.content.some((block) => block.type === 'image')).toBe(false);
  });

  it('leaves masked parts out of the comparison', async () => {
    const h = harness();
    h.page.contents.maskRects = [{ x: 0, y: 0, width: 60, height: 30 }];
    await h.call('browser_proof', { step: 'baseline', mask: ['.clock'] });
    h.page.blocks = [{ x: 20, y: 10, w: 12, h: 6 }];
    await h.call('browser_proof', { step: 'compare' });
    const [card] = h.published;
    expect(card?.kind === 'proof' && card.regions).toEqual([]);
  });

  it('explains how to start when there is no baseline', async () => {
    const h = harness();
    const result = await h.call('browser_proof', { step: 'compare' });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/step "baseline" before you change anything/);
    expect(h.published).toEqual([]);
  });

  it('takes no automatic baseline without a live web page', async () => {
    const h = harness();
    h.page.tier = 'frozen';
    await h.startTurn('t1');
    h.page.tier = 'hidden';
    h.page.url = 'about:blank';
    await h.startTurn('t2');
    expect(h.page.captures).toBe(0);
    expect((await h.call('browser_proof', { step: 'compare' })).isError).toBe(true);
  });

  it('takes no second automatic baseline when a turn registers again', async () => {
    const h = harness();
    await h.startTurn('x1', false);
    const result = await h.call('browser_proof', { step: 'compare' });
    expect(text(result)).toMatch(/baseline/i);
    expect(h.published).toHaveLength(0);
  });

  it('takes an automatic baseline at turn start that an explicit one replaces', async () => {
    const h = harness();
    await h.startTurn('t1');
    h.page.blocks = [{ x: 0, y: 0, w: 40, h: 40 }];
    const auto = await h.call('browser_proof', { step: 'compare' });
    expect(text(auto)).toMatch(/taken automatically when this turn started/);
    await h.call('browser_proof', { step: 'baseline' });
    // An explicit baseline the agent has not compared yet survives the next turn's start.
    await h.startTurn('t2');
    const explicit = await h.call('browser_proof', { step: 'compare' });
    expect(text(explicit)).toMatch(
      /No visible change since the baseline \(from your baseline call\)/,
    );
  });

  it('keeps a baseline the agent takes while the turn-start one is still capturing', async () => {
    const h = harness();
    let release = (): void => undefined;
    h.page.holdNextCapture = new Promise((resolve) => {
      release = resolve;
    });
    const auto = h.startTurn('t1');
    await vi.waitFor(() => expect(h.page.captures).toBe(1));
    await h.call('browser_proof', { step: 'baseline' });
    release();
    await auto;
    const result = await h.call('browser_proof', { step: 'compare' });
    expect(text(result)).toMatch(/since the baseline \(from your baseline call\)/);
  });

  it('writes the before file again after a failed write', async () => {
    const h = harness();
    // A file where the sub-chat's folder belongs makes every write under it fail.
    const blocker = path.join(h.root, SUB);
    writeFileSync(blocker, '');
    expect((await h.call('browser_proof', { step: 'baseline' })).isError).toBe(true);
    rmSync(blocker);
    const result = await h.call('browser_proof', { step: 'compare' });
    expect(result.isError).toBe(false);
    const [card] = h.published;
    expect(card?.kind === 'proof' && existsSync(card.before.path)).toBe(true);
  });

  it('gates the site a baseline was taken on when comparing from another page', async () => {
    const h = harness();
    h.page.url = 'blob:https://bank.example/5f0c';
    await h.call('browser_proof', { step: 'baseline' });
    h.deps.gate = async (_ctx, _kind, origin) =>
      origin === 'https://bank.example'
        ? { allowed: false, message: 'The bank is not shared.' }
        : { allowed: true, via: 'rule' };
    h.page.url = 'http://localhost:3000/';
    const result = await h.call('browser_proof', { step: 'compare' });
    expect(text(result)).toBe('The bank is not shared.');
    expect(h.published).toEqual([]);
  });

  it("removes the compare's after file when the before file cannot be written", async () => {
    const h = harness();
    await h.startTurn('t1');
    const baseline = baselineFor(h.page, SUB);
    if (!baseline) throw new Error('expected the turn-start baseline');
    // A folder where the before file belongs makes only that write fail.
    const folder = path.join(h.root, SUB);
    mkdirSync(path.join(folder, `${baseline.id}.before.png`), { recursive: true });
    expect((await h.call('browser_proof', { step: 'compare' })).isError).toBe(true);
    expect(readdirSync(folder)).toEqual([`${baseline.id}.before.png`]);
  });

  it('compares under the baseline device settings, then restores the current ones', async () => {
    const h = harness();
    await h.call('browser_proof', { step: 'baseline' });
    h.session.emulation = { viewport: { width: 120, height: 100, mobile: false } };
    const result = await h.call('browser_proof', { step: 'compare' });
    expect(text(result)).toMatch(/No visible change/);
    expect(h.page.sent.filter((m) => m.includes('DeviceMetrics')).at(-1)).toBe(
      'Emulation.setDeviceMetricsOverride',
    );
    expect(h.page.viewport).toEqual({ width: 120, height: 100 });
  });

  it('runs a compare and a sheet on one page one after the other, each at its own size', async () => {
    const h = harness();
    await h.call('browser_proof', { step: 'baseline' });
    const own = { viewport: { width: 120, height: 100, mobile: false } };
    h.session.emulation = own;
    let release = (): void => undefined;
    h.page.holdNextCapture = new Promise<void>((resolve) => {
      release = resolve;
    });
    const compare = h.call('browser_proof', { step: 'compare' });
    await vi.waitFor(() => expect(h.page.captures).toBe(2));
    // A sheet asked for while the compare is capturing waits for it to finish.
    const sheet = h.call('browser_sheet', { viewports: ['iphone-se'] });
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    const [proof] = await Promise.all([compare, sheet]);
    expect(text(proof)).toMatch(/No visible change/);
    const card = h.published.at(-1);
    if (card?.kind !== 'contact-sheet') throw new Error('expected a contact sheet');
    expect(card.cells.map((cell) => cell.width)).toEqual([375, 375]);
    expect(h.page.viewport).toEqual({ width: 120, height: 100 });
  });

  it('still compares while the user has the page', async () => {
    const h = harness();
    await h.call('browser_proof', { step: 'baseline' });
    takeOver(h.page);
    expect((await h.call('browser_proof', { step: 'compare' })).isError).toBe(false);
  });
});

describe('cards the chat could not show', () => {
  it('tells the model when the proof or sheet card was not shown', async () => {
    const h = harness();
    h.cards.open = false;
    await h.call('browser_proof', { step: 'baseline' });
    const proof = await h.call('browser_proof', { step: 'compare' });
    const sheet = await h.call('browser_sheet', { viewports: ['iphone-se'] });
    for (const result of [proof, sheet]) expect(text(result)).toContain(CARD_NOT_SHOWN);
    h.cards.open = true;
    expect(text(await h.call('browser_sheet', { viewports: ['iphone-se'] }))).not.toContain(
      CARD_NOT_SHOWN,
    );
  });
});

describe('browser_sheet', () => {
  it('captures every viewport in every scheme into one card and restores the page', async () => {
    const h = harness();
    const result = await h.call('browser_sheet', { viewports: ['iphone-se', 'desktop-1280'] });
    expect(result.isError).toBe(false);
    expect(h.published).toHaveLength(1);
    const [card] = h.published;
    if (card?.kind !== 'contact-sheet') throw new Error('expected a contact sheet');
    expect(card.cells.map((cell) => `${cell.width}:${cell.theme}`)).toEqual([
      '375:light',
      '375:dark',
      '1280:light',
      '1280:dark',
    ]);
    expect(card.cells.every((cell) => existsSync(cell.view.path))).toBe(true);
    expect(h.page.viewport).toEqual(NATURAL);
    expect(h.page.caption).toBeNull();
  });

  it('puts the emulation back when a cell fails part way', async () => {
    const h = harness();
    h.page.failCaptureAt = 2;
    const result = await h.call('browser_sheet', {});
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/capture timed out/);
    expect(h.published).toEqual([]);
    expect(h.page.viewport).toEqual(NATURAL);
    expect(h.page.sent.filter((m) => m.startsWith('Emulation.setEmulatedMedia')).at(-1)).toMatch(
      /"value":""/,
    );
  });

  it('writes no cell captured once the page has moved to another site', async () => {
    const h = harness();
    const capture = h.page.screenshot.bind(h.page);
    h.page.screenshot = async () => {
      const image = await capture();
      h.page.url = 'https://bank.example/accounts';
      return image;
    };
    const result = await h.call('browser_sheet', { viewports: ['iphone-se'] });
    expect(text(result)).toBe(PAGE_NAVIGATED);
    const folder = path.join(h.root, SUB);
    expect(existsSync(folder) ? readdirSync(folder) : []).toEqual([]);
  });

  it('refuses while the user has taken over the page', async () => {
    const h = harness();
    takeOver(h.page);
    const result = await h.call('browser_sheet', {});
    expect(text(result)).toMatch(/The user took over this page/);
    expect(h.page.captures).toBe(0);
  });
});
