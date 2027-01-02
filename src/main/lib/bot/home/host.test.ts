import type { NativeImage } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserController, BrowserPageState } from '../../../../shared/types/browser';
import { getBrowserRegistry } from '../../browser';
import * as driver from '../../browser/driver';
import * as handOver from '../../browser/hand-over';
import { stub } from '../../browser/test-stub';
import type { BrowserPage, BrowserSession } from '../../browser/types';
import { homeHost } from './host';

const CHAT = { chatId: 'chat', subChatId: 'tab' };

afterEach(() => vi.restoreAllMocks());

function showPage(state: Partial<BrowserPageState>, image: Partial<NativeImage>) {
  const page = stub<BrowserPage>({
    tier: 'hidden',
    state: () => stub<BrowserPageState>(state),
    screenshot: async () => stub<NativeImage>(image),
  });
  const session = stub<BrowserSession>({ pageFor: () => page });
  vi.spyOn(getBrowserRegistry(), 'getSession').mockReturnValue(session);
}

describe('a look at the page the bot is on', () => {
  it('is a small picture', async () => {
    const small = stub<NativeImage>({ toJPEG: () => Buffer.from('small') });
    const resize = vi.fn(() => small);
    showPage({ url: 'https://shop.example/' }, { isEmpty: () => false, resize });
    expect(await homeHost.look(CHAT)).toBe('data:image/jpeg;base64,c21hbGw=');
    expect(resize).toHaveBeenCalledWith({ width: 480 });
  });

  it('is nothing without a page, or while the page shows nothing', async () => {
    vi.spyOn(getBrowserRegistry(), 'getSession').mockReturnValue(null);
    expect(await homeHost.look(CHAT)).toBeNull();
    expect(homeHost.isBrowsing(CHAT)).toBe(false);
    showPage({ url: '' }, {});
    expect(await homeHost.look(CHAT)).toBeNull();
    showPage({ url: 'https://shop.example/' }, { isEmpty: () => true });
    expect(await homeHost.look(CHAT)).toBeNull();
  });

  it('is nothing while the owner types what no agent may see', async () => {
    const small = stub<NativeImage>({ toJPEG: () => Buffer.from('small') });
    showPage({ url: 'https://shop.example/' }, { isEmpty: () => false, resize: () => small });
    const isOwnersTurn = vi.spyOn(handOver, 'isOwnersTurn').mockReturnValue(true);
    expect(await homeHost.look(CHAT)).toBeNull();
    expect(homeHost.page(CHAT)).toBeNull();
    isOwnersTurn.mockReturnValue(false);
    expect(await homeHost.look(CHAT)).not.toBeNull();
    expect(homeHost.page(CHAT)).not.toBeNull();
  });

  it('is nothing when it became their turn while the picture or the check of the page ran', async () => {
    const small = stub<NativeImage>({ toJPEG: () => Buffer.from('small') });
    showPage({ url: 'https://shop.example/' }, { isEmpty: () => false, resize: () => small });
    const isOwnersTurn = vi.spyOn(handOver, 'isOwnersTurn').mockReturnValueOnce(false);
    isOwnersTurn.mockReturnValue(true);
    expect(await homeHost.look(CHAT)).toBeNull();
    vi.spyOn(driver.BrowserCdp, 'for').mockReturnValue(stub({}));
    vi.spyOn(driver, 'snapshotPage').mockResolvedValue({
      ...{ text: '', truncated: false, mode: 'compact', axNodes: 0 },
      asksSecret: false,
    });
    isOwnersTurn.mockReturnValueOnce(false);
    expect(await homeHost.page(CHAT)?.asksSecret()).toBe(true);
  });

  it.each<[BrowserController, boolean]>([
    [{ kind: 'agent', subChatId: 'tab' }, true],
    [{ kind: 'human' }, false],
    [{ kind: 'none' }, false],
  ])('is on for the reply while %j has the page: %s', (controller, isOn) => {
    showPage({ url: 'https://shop.example/', controller }, {});
    expect(homeHost.isBrowsing(CHAT)).toBe(isOn);
  });
});
